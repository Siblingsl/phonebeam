//! Step debug artifacts (P2-C, docs/AI_CONTROL_DEVELOPMENT.md §15.7), disabled unless
//! `debugArtifacts.enabled === true`.
//!
//! When enabled, each run gets its own directory under the system temp dir
//! (`%TEMP%/phonebeam-ai-debug/<runId>/`). Filenames are whitelisted (no path traversal),
//! secret-bearing JSON/text files are rejected before write, and retention is capped to the
//! newest 10 runs / 50 MiB total. Nothing is written while the feature is off.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::ai_config;

/// Keep at most the newest N run directories.
pub const MAX_RUNS: usize = 10;
/// Retention budget across all run directories: 50 MiB.
pub const MAX_TOTAL_BYTES: u64 = 50 * 1024 * 1024;
const MAX_NAME_LEN: usize = 128;
const MAX_RUN_ID_LEN: usize = 64;

static LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug)]
pub enum DebugError {
    Disabled,
    BadRequest(String),
    Io(String),
}

impl DebugError {
    pub fn status(&self) -> u16 {
        match self {
            DebugError::Disabled => 403,
            DebugError::BadRequest(_) => 400,
            DebugError::Io(_) => 500,
        }
    }

    pub fn message(&self) -> String {
        match self {
            DebugError::Disabled => "debug artifacts are disabled".to_string(),
            DebugError::BadRequest(m) => m.clone(),
            DebugError::Io(e) => format!("storage error: {e}"),
        }
    }
}

impl From<std::io::Error> for DebugError {
    fn from(e: std::io::Error) -> Self {
        DebugError::Io(e.to_string())
    }
}

/// Allowed artifact file names.
fn validate_filename(name: &str) -> Result<(), DebugError> {
    if name.is_empty() || name.len() > MAX_NAME_LEN {
        return Err(DebugError::BadRequest("filename too long".to_string()));
    }
    if name.contains("..") || name.contains('/') || name.contains('\\') {
        return Err(DebugError::BadRequest("path traversal in filename".to_string()));
    }
    if name == "actions.json" || name == "metrics.json" {
        return Ok(());
    }
    let parts: Vec<&str> = name.split('-').collect();
    if parts.len() == 3 && parts[0] == "step" {
        let num: u32 = parts[1]
            .parse()
            .map_err(|_| DebugError::BadRequest("bad step number".to_string()))?;
        if num == 0 || num > 999 {
            return Err(DebugError::BadRequest("bad step number".to_string()));
        }
        let rest = parts[2];
        if ["before.jpg", "after.jpg", "som.jpg", "tree.txt"].contains(&rest) {
            return Ok(());
        }
    }
    Err(DebugError::BadRequest(format!("filename `{name}` is not allowed")))
}

/// Run ids are directory names: keep `[A-Za-z0-9_-]`, reject separators and traversal.
fn sanitize_run_id(id: &str) -> Result<String, DebugError> {
    if id.is_empty() || id.len() > MAX_RUN_ID_LEN {
        return Err(DebugError::BadRequest("run id too long".to_string()));
    }
    if id.contains("..") || id.contains('/') || id.contains('\\') {
        return Err(DebugError::BadRequest("path traversal in run id".to_string()));
    }
    let ok = id
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if !ok {
        return Err(DebugError::BadRequest("run id has unsupported characters".to_string()));
    }
    Ok(id.to_string())
}

const SECRET_MARKERS: &[&str] = &[
    "apikey", "api_key", "api-key", "authorization", "bearer", "sk-", "secret", "password",
];

/// Scan JSON/text artifacts for secret-bearing fields; binary images are not decoded as text.
fn reject_secret_text(name: &str, bytes: &[u8]) -> Result<(), DebugError> {
    let is_text = name.ends_with(".json") || name.ends_with(".txt");
    if !is_text {
        return Ok(());
    }
    let text = String::from_utf8_lossy(bytes).to_ascii_lowercase();
    for marker in SECRET_MARKERS {
        if text.contains(marker) {
            return Err(DebugError::BadRequest(format!(
                "secret field rejected in `{name}`"
            )));
        }
    }
    Ok(())
}

pub struct DebugStore {
    root: PathBuf,
}

impl DebugStore {
    pub fn new() -> Self {
        Self { root: std::env::temp_dir().join("phonebeam-ai-debug") }
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn with_root(root: PathBuf) -> Self {
        Self { root }
    }

    /// Write one named artifact into the run directory. Returns the written file path.
    pub fn write(&self, run_id: &str, filename: &str, bytes: &[u8]) -> Result<PathBuf, DebugError> {
        let _guard = LOCK.lock().map_err(|_| DebugError::Io("debug lock poisoned".into()))?;
        let run = sanitize_run_id(run_id)?;
        validate_filename(filename)?;
        reject_secret_text(filename, bytes)?;

        let dir = self.root.join(run);
        fs::create_dir_all(&dir)?;
        let path = dir.join(filename);
        fs::write(&path, bytes)?;
        self.cleanup();
        Ok(path)
    }

    fn cleanup(&self) {
        let Ok(entries) = fs::read_dir(&self.root) else { return };
        let mut runs: Vec<(PathBuf, u64, std::time::SystemTime)> = entries
            .flatten()
            .filter_map(|e| {
                let p = e.path();
                if !p.is_dir() {
                    return None;
                }
                let meta = fs::metadata(&p).ok()?;
                let size = dir_size(&p);
                let mtime = meta.modified().ok()?;
                Some((p, size, mtime))
            })
            .collect();
        // Oldest first by modification time.
        runs.sort_by(|a, b| a.2.cmp(&b.2));

        while runs.len() > MAX_RUNS {
            let oldest = runs.remove(0);
            let _ = fs::remove_dir_all(&oldest.0);
        }
        let total: u64 = runs.iter().map(|(_, size, _)| size).sum();
        let mut overflow = total.saturating_sub(MAX_TOTAL_BYTES);
        while overflow > 0 && !runs.is_empty() {
            let oldest = runs.remove(0);
            let _ = fs::remove_dir_all(&oldest.0);
            overflow = overflow.saturating_sub(oldest.1);
        }
    }
}

fn dir_size(path: &Path) -> u64 {
    let mut total = 0u64;
    let Ok(entries) = fs::read_dir(path) else { return 0 };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            total += dir_size(&p);
        } else if let Ok(meta) = fs::metadata(&p) {
            total += meta.len();
        }
    }
    total
}

/// Global entry point: feature gate checked here, so callers never create a directory while off.
pub fn write_artifact(run_id: &str, filename: &str, bytes: &[u8]) -> Result<PathBuf, DebugError> {
    if !ai_config::debug_artifacts_enabled() {
        return Err(DebugError::Disabled);
    }
    DebugStore::new().write(run_id, filename, bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::ai_config;
    use serde_json::json;

    // Unique per test: sharing one pid-based directory let one test's leftover files (or the
    // retention test's remove_dir_all) fail the other tests depending on scheduling.
    fn temp_root(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!("phonebeam-debug-test-{}-{label}", std::process::id()))
    }

    fn enable_temp_config(
        root: &Path,
    ) -> (std::sync::MutexGuard<'static, ()>, PathBuf) {
        let guard = ai_config::TEST_ENV_LOCK.lock().unwrap();
        fs::create_dir_all(root).unwrap();
        std::env::set_var("PHONEBEAM_AI_CONFIG", root.join("ai.json"));
        let cfg = json!({ "debugArtifacts": { "enabled": true } });
        ai_config::save_config(&cfg).unwrap();
        (guard, root.to_path_buf())
    }

    #[test]
    fn disabled_writes_no_directory() {
        let _guard = ai_config::TEST_ENV_LOCK.lock().unwrap();
        std::env::remove_var("PHONEBEAM_AI_CONFIG");
        let root = temp_root("disabled");
        let _ = fs::remove_dir_all(&root);
        std::env::set_var("PHONEBEAM_AI_CONFIG", root.join("ai.json"));
        ai_config::save_config(&json!({ "configured": false })).unwrap();
        assert!(!ai_config::debug_artifacts_enabled());

        let err = write_artifact("run-1", "actions.json", b"{}");
        assert!(matches!(err, Err(DebugError::Disabled)));
        assert!(!root.join("run-1").exists(), "disabled must not create a run directory");
    }

    #[test]
    fn enabled_writes_named_artifacts() {
        let root = temp_root("enabled");
        let (_g, _root) = enable_temp_config(&root);
        let store = DebugStore::with_root(root.clone());
        let p = store.write("run-1", "step-01-before.jpg", &[0xff, 0xd8, 0xff]).unwrap();
        assert!(p.exists());
        assert_eq!(p.file_name().unwrap(), "step-01-before.jpg");
        store.write("run-1", "actions.json", b"[{\"step\":1}]").unwrap();
        let body = fs::read_to_string(root.join("run-1").join("actions.json")).unwrap();
        assert_eq!(body, "[{\"step\":1}]");
    }

    #[test]
    fn rejects_path_traversal_in_filename_and_run_id() {
        let root = temp_root("traversal");
        let (_g, _root) = enable_temp_config(&root);
        let store = DebugStore::with_root(root.clone());
        for bad in ["../escape.json", "..\\escape.json", "sub/dir.txt", "/abs.txt"] {
            assert!(matches!(
                store.write("run-1", bad, b"{}"),
                Err(DebugError::BadRequest(_))
            ));
        }
        assert!(matches!(
            store.write("../escape", "actions.json", b"{}"),
            Err(DebugError::BadRequest(_))
        ));
        assert!(matches!(
            store.write("run-1", "evil.exe", b"{}"),
            Err(DebugError::BadRequest(_))
        ));
    }

    #[test]
    fn rejects_secret_bearing_text_artifacts() {
        let root = temp_root("secret");
        let (_g, _root) = enable_temp_config(&root);
        let store = DebugStore::with_root(root.clone());
        for bad in [
            "{\"apiKey\":\"sk-123\"}",
            "{\"authorization\":\"Bearer abc\"}",
            "password=123456",
        ] {
            assert!(matches!(
                store.write("run-1", "actions.json", bad.as_bytes()),
                Err(DebugError::BadRequest(_))
            ));
        }
        // Images are binary and are not secret-scanned as text.
        store.write("run-1", "step-01-after.jpg", &[0xff, 0xd8]).unwrap();
    }

    #[test]
    fn retention_keeps_newest_runs_only() {
        let root = temp_root("retention");
        let (_g, _root) = enable_temp_config(&root);
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let store = DebugStore::with_root(root.clone());
        for i in 0..(MAX_RUNS + 2) {
            store.write(&format!("run-{i:02}"), "metrics.json", b"{}").unwrap();
            // Spread mtimes so ordering is stable.
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        let mut runs: Vec<String> = fs::read_dir(&root)
            .unwrap()
            .flatten()
            .filter(|e| e.path().is_dir())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        runs.sort();
        assert_eq!(runs.len(), MAX_RUNS, "runs: {runs:?}");
        // Newest runs survive; the two oldest are gone.
        assert!(!runs.contains(&"run-00".to_string()));
        assert!(!runs.contains(&"run-01".to_string()));
        assert!(runs.contains(&format!("run-{:02}", MAX_RUNS + 1)));
    }
}
