//! Local per-device layout memory (P2-B, docs/AI_CONTROL_DEVELOPMENT.md §15.6).
//!
//! Disabled unless `memory.enabled === true` in the AI config. When enabled, notes live in a
//! `memory/` directory next to the config file, keyed by an irreversible hash of the device id
//! (plaintext UDID/serial is never stored, logged, or echoed in health output). Each device file
//! is capped at 128 KiB; secrets, phone numbers, card numbers, emails and identifiers are
//! rejected before anything is written to disk.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::ai_config;

/// Per-device JSON file size cap: 128 KiB.
pub const MAX_MEMORY_BYTES: usize = 128 * 1024;
const MAX_LINES: usize = 32;
const MAX_LINE_LEN: usize = 300;
const MAX_SUMMARY_LEN: usize = 300;
const MAX_PAGE_LEN: usize = 100;

static LOCK: Mutex<()> = Mutex::new(());

/// One saved layout note for a page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MemoryEntry {
    pub page: String,
    pub summary: String,
    pub lines: Vec<String>,
    pub locked: bool,
    pub revision: u32,
    #[serde(rename = "updatedAt")]
    pub updated_at: String,
}

/// How an upsert merges into an existing note.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Op {
    Append,
    Update,
    Replace,
}

#[derive(Debug)]
pub enum MemoryError {
    Disabled,
    NotFound,
    Locked,
    RevisionConflict,
    Sensitive(String),
    TooLarge,
    BadRequest(String),
    Io(String),
}

impl MemoryError {
    /// HTTP status code used by the `/ai/memory` route.
    pub fn status(&self) -> u16 {
        match self {
            MemoryError::Disabled => 403,
            MemoryError::NotFound => 404,
            MemoryError::Locked => 409,
            MemoryError::RevisionConflict => 409,
            MemoryError::Sensitive(_) => 400,
            MemoryError::TooLarge => 413,
            MemoryError::BadRequest(_) => 400,
            MemoryError::Io(_) => 500,
        }
    }

    pub fn message(&self) -> String {
        match self {
            MemoryError::Disabled => "layout memory is disabled".to_string(),
            MemoryError::NotFound => "note not found".to_string(),
            MemoryError::Locked => "note is locked".to_string(),
            MemoryError::RevisionConflict => "revision conflict".to_string(),
            MemoryError::Sensitive(w) => format!("sensitive content rejected: {w}"),
            MemoryError::TooLarge => "note exceeds the 128 KiB per-device limit".to_string(),
            MemoryError::BadRequest(m) => m.clone(),
            MemoryError::Io(e) => format!("storage error: {e}"),
        }
    }
}

impl From<std::io::Error> for MemoryError {
    fn from(e: std::io::Error) -> Self {
        MemoryError::Io(e.to_string())
    }
}

/// Deterministic irreversible hash of a device id: salted iterated FNV-1a, hex encoded.
/// The plaintext device id is never written to the file name or file content.
pub fn device_hash(device_id: &str) -> String {
    const SALT: &[u8] = b"phonebeam-layout-memory-v1";
    let mut state: u64 = 0xcbf29ce484222325;
    let mut buf: Vec<u8> = Vec::with_capacity(SALT.len() + device_id.len());
    buf.extend_from_slice(SALT);
    buf.extend_from_slice(device_id.as_bytes());
    for _ in 0..2048 {
        state = 0xcbf29ce484222325;
        for &b in &buf {
            state ^= b as u64;
            state = state.wrapping_mul(0x100000001b3);
        }
        buf = state.to_be_bytes().to_vec();
    }
    let mut out = String::with_capacity(16);
    for b in state.to_be_bytes() {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn store_path(device_id: &str) -> PathBuf {
    ai_config::config_dir()
        .join("memory")
        .join(format!("{}.json", device_hash(device_id)))
}

fn now_ts() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    millis.to_string()
}

// ---------------------------------------------------------------------------------------------
// Sensitive-content guard

const SENSITIVE_WORDS: &[&str] = &[
    "密码", "验证码", "卡号", "账号", "手机号", "密钥", "邮箱", "身份证",
    "password", "passcode", "otp", "secret", "apikey", "api-key", "authorization", "bearer", "sk-",
];

fn looks_like_email(text: &str) -> bool {
    let Some(at) = text.find('@') else { return false };
    let local = &text[..at];
    let rest = &text[at + 1..];
    let Some(dot) = rest.find('.') else { return false };
    !local.is_empty() && !rest[..dot].is_empty() && !rest[dot + 1..].is_empty()
}

fn long_digit_run(text: &str) -> Option<usize> {
    let mut run = 0usize;
    for b in text.bytes() {
        if b.is_ascii_digit() {
            run += 1;
        } else {
            if run >= 11 {
                return Some(run);
            }
            run = 0;
        }
    }
    (run >= 11).then_some(run)
}

/// Rejects a whole note if any field carries a secret, identifier or long number.
fn reject_sensitive(page: &str, summary: &str, lines: &[String]) -> Result<(), MemoryError> {
    let text = [page, summary, &lines.join(" ")].join(" ");
    let lower = text.to_ascii_lowercase();
    for w in SENSITIVE_WORDS {
        if lower.contains(w) {
            return Err(MemoryError::Sensitive((*w).to_string()));
        }
    }
    if looks_like_email(&lower) {
        return Err(MemoryError::Sensitive("email".to_string()));
    }
    if let Some(run) = long_digit_run(&lower) {
        return Err(MemoryError::Sensitive(format!("digits:{run}")));
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Validation

fn validate_lines(lines: &[String]) -> Result<Vec<String>, MemoryError> {
    let mut out = Vec::with_capacity(lines.len().min(MAX_LINES));
    for line in lines {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.chars().count() > MAX_LINE_LEN {
            return Err(MemoryError::BadRequest(format!(
                "line exceeds {MAX_LINE_LEN} characters"
            )));
        }
        if !out.contains(&trimmed.to_string()) {
            out.push(trimmed.to_string());
        }
        if out.len() >= MAX_LINES {
            break;
        }
    }
    Ok(out)
}

fn validate_entry(
    page: &str,
    summary: &str,
    lines: &[String],
) -> Result<(String, String, Vec<String>), MemoryError> {
    let page = page.trim().to_string();
    if page.is_empty() {
        return Err(MemoryError::BadRequest("page is required".to_string()));
    }
    if page.chars().count() > MAX_PAGE_LEN {
        return Err(MemoryError::BadRequest("page too long".to_string()));
    }
    let summary = summary.trim().to_string();
    if summary.chars().count() > MAX_SUMMARY_LEN {
        return Err(MemoryError::BadRequest("summary too long".to_string()));
    }
    let lines = validate_lines(lines)?;
    reject_sensitive(&page, &summary, &lines)?;
    Ok((page, summary, lines))
}

// ---------------------------------------------------------------------------------------------
// Storage

fn load_root(device_id: &str) -> Result<Value, MemoryError> {
    let path = store_path(device_id);
    match fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str::<Value>(&text)
            .map_err(|e| MemoryError::Io(format!("bad memory JSON: {e}"))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({
            "deviceHash": device_hash(device_id),
            "entries": [],
        })),
        Err(e) => Err(e.into()),
    }
}

fn entries_of(root: &Value) -> &[Value] {
    root.get("entries")
        .and_then(|e| e.as_array())
        .map(|v| v.as_slice())
        .unwrap_or(&[])
}

fn save_root(device_id: &str, root: &Value) -> Result<(), MemoryError> {
    let bytes = serde_json::to_vec(root).map_err(|e| MemoryError::Io(e.to_string()))?;
    if bytes.len() > MAX_MEMORY_BYTES {
        return Err(MemoryError::TooLarge);
    }
    let path = store_path(device_id);
    let parent = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(parent)?;
    fs::write(&path, &bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn parse_entry(v: &Value) -> Option<MemoryEntry> {
    let page = v.get("page")?.as_str()?.to_string();
    let summary = v.get("summary").and_then(|s| s.as_str()).unwrap_or_default().to_string();
    let lines = v
        .get("lines")
        .and_then(|l| l.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    let locked = v.get("locked").and_then(|l| l.as_bool()).unwrap_or(false);
    let revision = v.get("revision").and_then(|r| r.as_u64()).unwrap_or(1) as u32;
    let updated_at = v
        .get("updatedAt")
        .and_then(|s| s.as_str())
        .unwrap_or_default()
        .to_string();
    Some(MemoryEntry { page, summary, lines, locked, revision, updated_at })
}

fn to_value(entry: &MemoryEntry) -> Value {
    json!({
        "page": entry.page,
        "summary": entry.summary,
        "lines": entry.lines,
        "locked": entry.locked,
        "revision": entry.revision,
        "updatedAt": entry.updated_at,
    })
}

fn require_enabled() -> Result<(), MemoryError> {
    if ai_config::memory_enabled() {
        Ok(())
    } else {
        Err(MemoryError::Disabled)
    }
}

// ---------------------------------------------------------------------------------------------
// Public API

/// List all notes for a device (newest first).
pub fn list(device_id: &str) -> Result<Vec<MemoryEntry>, MemoryError> {
    let _guard = LOCK.lock().map_err(|_| MemoryError::Io("memory lock poisoned".into()))?;
    require_enabled()?;
    let root = load_root(device_id)?;
    let mut entries: Vec<MemoryEntry> = entries_of(&root).iter().filter_map(parse_entry).collect();
    entries.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(entries)
}

/// Fetch one note by page, if present.
pub fn get(device_id: &str, page: &str) -> Result<Option<MemoryEntry>, MemoryError> {
    let _guard = LOCK.lock().map_err(|_| MemoryError::Io("memory lock poisoned".into()))?;
    require_enabled()?;
    let root = load_root(device_id)?;
    Ok(entries_of(&root).iter().filter_map(parse_entry).find(|e| e.page == page))
}

/// Create, merge or replace a note. `expected_revision` guards against lost updates; a mismatch
/// returns [`MemoryError::RevisionConflict`]. A locked note cannot be mutated or deleted.
pub fn upsert(
    device_id: &str,
    page: &str,
    summary: &str,
    lines: &[String],
    locked: bool,
    expected_revision: Option<u32>,
    op: Op,
) -> Result<MemoryEntry, MemoryError> {
    let _guard = LOCK.lock().map_err(|_| MemoryError::Io("memory lock poisoned".into()))?;
    require_enabled()?;
    let (page, summary, lines) = validate_entry(page, summary, lines)?;

    let mut root = load_root(device_id)?;
    let entries = root
        .get_mut("entries")
        .and_then(|e| e.as_array_mut())
        .ok_or_else(|| MemoryError::Io("memory root malformed".into()))?;

    let existing_idx = entries.iter().position(|e| e.get("page").and_then(|p| p.as_str()) == Some(&page));
    let existing = existing_idx.and_then(|i| parse_entry(&entries[i]));

    let merged = match existing {
        None => {
            if expected_revision.is_some() {
                return Err(MemoryError::RevisionConflict);
            }
            MemoryEntry {
                page: page.clone(),
                summary,
                lines,
                locked,
                revision: 1,
                updated_at: now_ts(),
            }
        }
        Some(old) => {
            if old.locked {
                return Err(MemoryError::Locked);
            }
            if let Some(rev) = expected_revision {
                if rev != old.revision {
                    return Err(MemoryError::RevisionConflict);
                }
            }
            let (merged_summary, merged_lines) = match op {
                Op::Replace => (summary.clone(), lines.clone()),
                Op::Update => (
                    if summary.is_empty() { old.summary.clone() } else { summary.clone() },
                    if lines.is_empty() { old.lines.clone() } else { lines.clone() },
                ),
                Op::Append => {
                    let mut combined = old.lines.clone();
                    for l in lines {
                        if !combined.contains(&l) {
                            combined.push(l);
                        }
                    }
                    combined = combined.into_iter().take(MAX_LINES).collect();
                    (if summary.is_empty() { old.summary.clone() } else { summary.clone() }, combined)
                }
            };
            MemoryEntry {
                page: old.page.clone(),
                summary: merged_summary,
                lines: merged_lines,
                locked,
                revision: old.revision.saturating_add(1),
                updated_at: now_ts(),
            }
        }
    };

    reject_sensitive(&merged.page, &merged.summary, &merged.lines)?;

    let value = to_value(&merged);
    match existing_idx {
        Some(i) => entries[i] = value,
        None => entries.push(value),
    }
    save_root(device_id, &root)?;
    Ok(merged)
}

/// Delete a note. Locked notes are rejected.
pub fn delete(device_id: &str, page: &str) -> Result<(), MemoryError> {
    let _guard = LOCK.lock().map_err(|_| MemoryError::Io("memory lock poisoned".into()))?;
    require_enabled()?;
    let mut root = load_root(device_id)?;
    let entries = root
        .get_mut("entries")
        .and_then(|e| e.as_array_mut())
        .ok_or_else(|| MemoryError::Io("memory root malformed".into()))?;
    let idx = entries
        .iter()
        .position(|e| e.get("page").and_then(|p| p.as_str()) == Some(page));
    let Some(idx) = idx else {
        return Err(MemoryError::NotFound);
    };
    if let Some(old) = parse_entry(&entries[idx]) {
        if old.locked {
            return Err(MemoryError::Locked);
        }
    }
    entries.remove(idx);
    save_root(device_id, &root)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::ai_config;

    fn enable_temp_config() -> (std::sync::MutexGuard<'static, ()>, PathBuf) {
        let guard = ai_config::TEST_ENV_LOCK.lock().unwrap();
        let dir = std::env::temp_dir().join(format!("phonebeam-mem-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let config = dir.join("ai.json");
        std::env::set_var("PHONEBEAM_AI_CONFIG", &config);
        let cfg = json!({ "memory": { "enabled": true } });
        ai_config::save_config(&cfg).unwrap();
        (guard, dir)
    }

    #[test]
    fn disabled_by_default_and_writes_no_files() {
        let _guard = ai_config::TEST_ENV_LOCK.lock().unwrap();
        std::env::remove_var("PHONEBEAM_AI_CONFIG");
        // Point at a fresh temp dir so a leak would be visible.
        let dir = std::env::temp_dir().join(format!("phonebeam-mem-off-{}", std::process::id()));
        std::env::set_var("PHONEBEAM_AI_CONFIG", dir.join("ai.json"));
        let cfg = json!({ "configured": false });
        ai_config::save_config(&cfg).unwrap();

        assert!(!ai_config::memory_enabled());
        assert!(matches!(list("dev-1"), Err(MemoryError::Disabled)));
        assert!(matches!(
            upsert("dev-1", "settings", "note", &vec!["line".into()], false, None, Op::Replace),
            Err(MemoryError::Disabled)
        ));
        let memory_dir = dir.join("memory");
        assert!(!memory_dir.exists(), "disabled must not create the memory directory");
    }

    #[test]
    fn save_read_update_delete_round_trip() {
        let (_g, _dir) = enable_temp_config();
        let entry = upsert(
            "serial-abc",
            "settings",
            "display entry is second in the list",
            &vec!["second row".into()],
            false,
            None,
            Op::Replace,
        )
        .unwrap();
        assert_eq!(entry.revision, 1);

        let got = get("serial-abc", "settings").unwrap().unwrap();
        assert_eq!(got.summary, entry.summary);

        let updated = upsert(
            "serial-abc",
            "settings",
            "display entry is second row",
            &vec!["second row".into(), "uses dark mode".into()],
            false,
            Some(1),
            Op::Update,
        )
        .unwrap();
        assert_eq!(updated.revision, 2);
        assert_eq!(updated.lines.len(), 2);

        let listed = list("serial-abc").unwrap();
        assert_eq!(listed.len(), 1);

        delete("serial-abc", "settings").unwrap();
        assert!(get("serial-abc", "settings").unwrap().is_none());
    }

    #[test]
    fn revision_conflict_rejects_stale_write() {
        let (_g, _dir) = enable_temp_config();
        upsert("dev", "home", "first", &[], false, None, Op::Replace).unwrap();
        // Stale revision 1 after a first update to 2.
        upsert("dev", "home", "second", &[], false, None, Op::Replace).unwrap();
        let err = upsert("dev", "home", "third", &[], false, Some(1), Op::Replace).unwrap_err();
        assert!(matches!(err, MemoryError::RevisionConflict));
    }

    #[test]
    fn locked_note_cannot_be_mutated_or_deleted() {
        let (_g, _dir) = enable_temp_config();
        upsert("dev", "pay", "read only", &[], true, None, Op::Replace).unwrap();
        let err = upsert("dev", "pay", "changed", &[], false, None, Op::Update).unwrap_err();
        assert!(matches!(err, MemoryError::Locked));
        let del = delete("dev", "pay").unwrap_err();
        assert!(matches!(del, MemoryError::Locked));
    }

    #[test]
    fn sensitive_content_is_rejected_and_not_written() {
        let (_g, _dir) = enable_temp_config();
        let cases: Vec<(&str, &[String])> = vec![
            ("password field", &[]),
            ("验证码", &[]),
            ("my email a@b.com", &[]),
            ("card 6222021234567890123", &[]),
            ("phone 13812345678", &[]),
            ("apiKey sk-abcdef", &[]),
        ];
        for (summary, lines) in cases {
            let err = upsert("dev", "page", summary, lines, false, None, Op::Replace).unwrap_err();
            assert!(matches!(err, MemoryError::Sensitive(_)), "{summary} should be rejected");
        }
        assert!(get("dev", "page").unwrap().is_none(), "nothing should be persisted");
    }

    #[test]
    fn oversized_note_is_rejected() {
        let (_g, _dir) = enable_temp_config();
        let big: Vec<String> = (0..40).map(|i| format!("line {i} {}", "x".repeat(300))).collect();
        let err = upsert("dev", "big", "summary", &big, false, None, Op::Replace).unwrap_err();
        assert!(matches!(err, MemoryError::TooLarge | MemoryError::BadRequest(_)));
    }

    #[test]
    fn save_root_enforces_128kib_cap() {
        let (_g, _dir) = enable_temp_config();
        let big = json!({
            "deviceHash": "x",
            "entries": [{ "page": "p", "summary": "y".repeat(200_000), "lines": [] }]
        });
        assert!(matches!(save_root("dev", &big), Err(MemoryError::TooLarge)));
    }

    #[test]
    fn device_id_is_hashed_not_stored_in_plaintext() {
        let (_g, _dir) = enable_temp_config();
        let plain = "UDID-0000-1111-2222-plaintext";
        upsert(plain, "home", "note", &["row".into()], false, None, Op::Replace).unwrap();
        let root = ai_config::config_dir().join("memory");
        let files: Vec<PathBuf> = fs::read_dir(&root).unwrap().flatten().map(|e| e.path()).collect();
        assert_eq!(files.len(), 1);
        let name = files[0].file_name().unwrap().to_string_lossy().to_string();
        assert!(!name.contains("UDID"));
        assert!(!name.contains("plaintext"));
        let body = fs::read_to_string(&files[0]).unwrap();
        assert!(!body.contains(plain));
        assert_eq!(name, format!("{}.json", device_hash(plain)));
    }
}
