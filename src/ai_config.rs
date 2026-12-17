//! AI settings storage and schema validation for the local `/ai/settings` endpoint.
//!
//! The on-disk file lives under the per-user config directory (or `PHONEBEAM_AI_CONFIG`);
//! secrets such as `apiKey` are never echoed to logs, health output or error messages.

use std::fs;
use std::io::ErrorKind;
use std::path::PathBuf;

use serde_json::{json, Map, Value};

/// Maximum accepted PUT body size: 64 KiB.
pub const MAX_CONFIG_BODY: usize = 64 * 1024;

/// Allowed scalar kinds for a whitelisted settings field.
enum Kind {
    Str,
    Num,
    Bool,
    Obj,
}

fn kind_ok(v: &Value, kind: &Kind) -> bool {
    match kind {
        Kind::Str => v.is_string() || v.is_null(),
        Kind::Num => v.is_number() || v.is_null(),
        Kind::Bool => v.is_boolean() || v.is_null(),
        Kind::Obj => v.is_object() || v.is_null(),
    }
}

/// Resolve the AI config file path: `PHONEBEAM_AI_CONFIG` wins, then the per-user platform path.
pub fn config_path() -> PathBuf {
    if let Some(p) = std::env::var_os("PHONEBEAM_AI_CONFIG") {
        return PathBuf::from(p);
    }
    #[cfg(windows)]
    {
        let base = std::env::var_os("USERPROFILE")
            .map(PathBuf::from)
            .unwrap_or_else(PathBuf::new);
        base.join(".phonebeam").join("ai.json")
    }
    #[cfg(not(windows))]
    {
        let base = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config"))
            })
            .unwrap_or_else(|| PathBuf::from("/etc/xdg"));
        base.join("phonebeam").join("ai.json")
    }
}

/// Validate a settings object against the whitelist schema and return a normalized copy.
///
/// Unknown top-level or nested fields, mismatched types, and an out-of-range `mode` are
/// rejected with a 400-style error. The returned object keeps only whitelisted fields.
pub fn validate_and_normalize(input: &Value) -> Result<Value, String> {
    let root = input.as_object().ok_or_else(|| "settings must be a JSON object".to_string())?;

    let mut out = Map::new();

    // Top-level whitelist.
    let top_schema: &[(&str, Kind)] = &[
        ("configured", Kind::Bool),
        ("planner", Kind::Obj),
        ("locator", Kind::Obj),
        ("decider", Kind::Obj),
        ("limits", Kind::Obj),
        ("mode", Kind::Str),
        ("privacy", Kind::Obj),
        ("memory", Kind::Obj),
        ("debugArtifacts", Kind::Obj),
        ("preciseScroll", Kind::Bool),
        ("findMaxScrolls", Kind::Num),
        ("annotate", Kind::Str),
    ];
    for (key, kind) in top_schema {
        match root.get(*key) {
            Some(v) => {
                if !kind_ok(v, kind) {
                    return Err(format!("field `{key}` has an invalid type"));
                }
                out.insert((*key).to_string(), v.clone());
            }
            None => {}
        }
    }
    for key in root.keys() {
        if !top_schema.iter().any(|(k, _)| k == key) {
            return Err(format!("unknown settings field `{key}`"));
        }
    }

    // Nested whitelists.
    if let Some(planner) = out.get("planner").and_then(|v| v.as_object()) {
        let schema: &[(&str, Kind)] = &[
            ("provider", Kind::Str),
            ("baseUrl", Kind::Str),
            ("apiKey", Kind::Str),
            ("model", Kind::Str),
            ("temperature", Kind::Num),
            ("maxTokens", Kind::Num),
            ("proxyUrl", Kind::Str),
        ];
        out.insert(
            "planner".into(),
            Value::Object(check_object(planner, schema, "planner")?),
        );
    }
    if let Some(locator) = out.get("locator").and_then(|v| v.as_object()) {
        let schema: &[(&str, Kind)] = &[
            ("provider", Kind::Str),
            ("manina", Kind::Obj),
            ("vision", Kind::Obj),
            ("timeoutMs", Kind::Num),
            ("annotate", Kind::Str),
        ];
        let mut loc = check_object(locator, schema, "locator")?;
        if let Some(manina) = loc.get("manina").and_then(|v| v.as_object()) {
            let m_schema: &[(&str, Kind)] = &[("url", Kind::Str), ("apiKey", Kind::Str)];
            loc.insert(
                "manina".into(),
                Value::Object(check_object(manina, m_schema, "locator.manina")?),
            );
        }
        if let Some(vision) = loc.get("vision").and_then(|v| v.as_object()) {
            let v_schema: &[(&str, Kind)] = &[
                ("baseUrl", Kind::Str),
                ("apiKey", Kind::Str),
                ("model", Kind::Str),
                ("maxTokens", Kind::Num),
            ];
            loc.insert(
                "vision".into(),
                Value::Object(check_object(vision, v_schema, "locator.vision")?),
            );
        }
        out.insert("locator".into(), Value::Object(loc));
    }
    if let Some(decider) = out.get("decider").and_then(|v| v.as_object()) {
        let schema: &[(&str, Kind)] = &[
            ("provider", Kind::Str),
            ("baseUrl", Kind::Str),
            ("apiKey", Kind::Str),
            ("model", Kind::Str),
        ];
        out.insert(
            "decider".into(),
            Value::Object(check_object(decider, schema, "decider")?),
        );
    }
    if let Some(limits) = out.get("limits").and_then(|v| v.as_object()) {
        let schema: &[(&str, Kind)] = &[
            ("maxTurns", Kind::Num),
            ("maxSeconds", Kind::Num),
            ("maxCommandsPerTurn", Kind::Num),
            ("waitAfterActionMs", Kind::Num),
            ("maxConsecutiveNoChange", Kind::Num),
        ];
        out.insert(
            "limits".into(),
            Value::Object(check_object(limits, schema, "limits")?),
        );
    }
    if let Some(privacy) = out.get("privacy").and_then(|v| v.as_object()) {
        let schema: &[(&str, Kind)] = &[
            ("showFirstRunNotice", Kind::Bool),
            ("sendFullFrame", Kind::Bool),
        ];
        out.insert(
            "privacy".into(),
            Value::Object(check_object(privacy, schema, "privacy")?),
        );
    }
    if let Some(memory) = out.get("memory").and_then(|v| v.as_object()) {
        let schema: &[(&str, Kind)] = &[("enabled", Kind::Bool)];
        out.insert(
            "memory".into(),
            Value::Object(check_object(memory, schema, "memory")?),
        );
    }
    if let Some(debug) = out.get("debugArtifacts").and_then(|v| v.as_object()) {
        let schema: &[(&str, Kind)] = &[("enabled", Kind::Bool)];
        out.insert(
            "debugArtifacts".into(),
            Value::Object(check_object(debug, schema, "debugArtifacts")?),
        );
    }

    // `mode` enum.
    let mode_valid = match out.get("mode") {
        Some(Value::String(m)) => matches!(m.as_str(), "confirm" | "auto" | "dry-run"),
        Some(Value::Null) => true,
        None => true,
        _ => false,
    };
    if !mode_valid {
        return Err("`mode` must be one of confirm | auto | dry-run".to_string());
    }

    // `configured` inference: a planner base URL and model mean a model is wired up.
    let planner_ready = match out.get("planner").and_then(|p| p.as_object()) {
        Some(p) => {
            let base = p.get("baseUrl").and_then(|v| v.as_str()).unwrap_or("");
            let model = p.get("model").and_then(|v| v.as_str()).unwrap_or("");
            !base.is_empty() && !model.is_empty()
        }
        None => false,
    };
    // `configured` is derived strictly from the stored planner settings so a stale
    // `configured: true` from the client can never mark an empty config as ready.
    out.insert("configured".into(), Value::Bool(planner_ready));

    Ok(Value::Object(out))
}

fn check_object(
    obj: &Map<String, Value>,
    schema: &[(&str, Kind)],
    label: &str,
) -> Result<Map<String, Value>, String> {
    let mut out = Map::new();
    for (key, kind) in schema {
        match obj.get(*key) {
            Some(v) => {
                if !kind_ok(v, kind) {
                    return Err(format!("field `{label}.{key}` has an invalid type"));
                }
                out.insert((*key).to_string(), v.clone());
            }
            None => {}
        }
    }
    for key in obj.keys() {
        if !schema.iter().any(|(k, _)| k == key) {
            return Err(format!("unknown settings field `{label}.{key}`"));
        }
    }
    Ok(out)
}

/// Directory holding optional per-device layout memory (sibling of the config file).
pub fn config_dir() -> PathBuf {
    config_path()
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."))
}

/// True only when the user explicitly enabled local layout memory (`memory.enabled === true`).
pub fn memory_enabled() -> bool {
    read_config()
        .ok()
        .and_then(|c| c.get("memory").and_then(|m| m.get("enabled")).and_then(|v| v.as_bool()))
        .unwrap_or(false)
}

/// True only when the user explicitly enabled step debug artifacts (`debugArtifacts.enabled === true`).
pub fn debug_artifacts_enabled() -> bool {
    read_config()
        .ok()
        .and_then(|c| {
            c.get("debugArtifacts")
                .and_then(|m| m.get("enabled"))
                .and_then(|v| v.as_bool())
        })
        .unwrap_or(false)
}

/// Test-only serialization lock: config path/env is process-global, so tests that touch the
/// config file must hold this to avoid env leakage between parallel cases.
#[cfg(test)]
pub static TEST_ENV_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Read the current config; a missing file reports `{"configured": false}`.
pub fn read_config() -> Result<Value, String> {
    let path = config_path();
    match fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| format!("bad config JSON: {e}")),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(json!({"configured": false})),
        Err(e) => Err(format!("read config: {e}")),
    }
}

/// Write the normalized config to disk, creating parent directories and (Unix) mode 0600.
pub fn save_config(normalized: &Value) -> Result<(), String> {
    let path = config_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create config dir: {e}"))?;
    }
    let bytes = serde_json::to_vec(normalized).map_err(|e| format!("encode config: {e}"))?;
    fs::write(&path, bytes).map_err(|e| format!("write config: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn obj() -> Map<String, Value> {
        Map::new()
    }

    #[test]
    fn accepts_legal_config() {
        let input = json!({
            "configured": false,
            "planner": {
                "provider": "openai-compatible",
                "baseUrl": "https://api.example.com/v1",
                "apiKey": "sk-secret",
                "model": "gpt-x",
                "temperature": 0,
                "maxTokens": 600,
                "proxyUrl": null
            },
            "locator": {
                "provider": "auto",
                "manina": { "url": "https://llm.example/locate", "apiKey": "" },
                "vision": { "baseUrl": "", "apiKey": "", "model": "", "maxTokens": 1200 },
                "timeoutMs": 8000
            },
            "decider": { "provider": "heuristic", "baseUrl": "", "apiKey": "", "model": "" },
            "limits": {
                "maxTurns": 8, "maxSeconds": 120, "maxCommandsPerTurn": 6,
                "waitAfterActionMs": 1500, "maxConsecutiveNoChange": 2
            },
            "mode": "confirm",
            "privacy": { "showFirstRunNotice": true, "sendFullFrame": true }
        });
        let out = validate_and_normalize(&input).expect("legal config should pass");
        assert_eq!(out["configured"], Value::Bool(true));
        assert_eq!(out["mode"], json!("confirm"));
        assert_eq!(out["planner"]["apiKey"], json!("sk-secret"));
        assert_eq!(out["locator"]["vision"]["maxTokens"], json!(1200));
    }

    #[test]
    fn accepts_vision_max_tokens_override() {
        let input = json!({ "locator": { "vision": { "baseUrl": "https://v", "model": "m", "maxTokens": 2400 } } });
        let out = validate_and_normalize(&input).expect("vision maxTokens should pass");
        assert_eq!(out["locator"]["vision"]["maxTokens"], json!(2400));
    }

    #[test]
    fn rejects_unknown_top_level_field() {
        let input = json!({ "mode": "confirm", "hacker": 1 });
        assert!(validate_and_normalize(&input).is_err());
    }

    #[test]
    fn rejects_unknown_nested_field() {
        let input = json!({ "planner": { "baseUrl": "https://x", "model": "m", "evil": 1 } });
        assert!(validate_and_normalize(&input).is_err());
    }

    #[test]
    fn rejects_wrong_type() {
        let input = json!({ "limits": { "maxTurns": "eight" } });
        assert!(validate_and_normalize(&input).is_err());
        let input2 = json!({ "privacy": { "sendFullFrame": "yes" } });
        assert!(validate_and_normalize(&input2).is_err());
    }

    #[test]
    fn rejects_bad_mode() {
        let input = json!({ "mode": "explode" });
        assert!(validate_and_normalize(&input).is_err());
    }

    #[test]
    fn rejects_non_object() {
        assert!(validate_and_normalize(&json!("not-an-object")).is_err());
        assert!(validate_and_normalize(&json!(42)).is_err());
    }

    #[test]
    fn configured_inference_requires_base_url_and_model() {
        let no_model = json!({ "planner": { "baseUrl": "https://x", "model": "" } });
        let out = validate_and_normalize(&no_model).unwrap();
        assert_eq!(out["configured"], Value::Bool(false));

        let full = json!({ "planner": { "baseUrl": "https://x", "model": "m" } });
        let out = validate_and_normalize(&full).unwrap();
        assert_eq!(out["configured"], Value::Bool(true));
    }

    #[test]
    fn path_respects_env_override() {
        let _guard = TEST_ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        std::env::set_var("PHONEBEAM_AI_CONFIG", "C:/tmp/phonebeam/ai.json");
        let p = config_path();
        assert_eq!(p, PathBuf::from("C:/tmp/phonebeam/ai.json"));
        std::env::remove_var("PHONEBEAM_AI_CONFIG");
    }

    #[test]
    fn memory_and_debug_artifact_flags_default_off() {
        let out = validate_and_normalize(&json!({ "memory": { "enabled": true }, "debugArtifacts": { "enabled": true } }))
            .expect("memory/debugArtifacts objects should pass");
        assert_eq!(out["memory"]["enabled"], Value::Bool(true));
        assert_eq!(out["debugArtifacts"]["enabled"], Value::Bool(true));

        // A fresh empty config resolves both flags to disabled.
        let empty = validate_and_normalize(&json!({})).unwrap();
        assert!(empty.get("memory").is_none());
        assert!(empty.get("debugArtifacts").is_none());
    }

    #[test]
    fn rejects_unknown_memory_nested_field() {
        let input = json!({ "memory": { "enabled": true, "evil": 1 } });
        assert!(validate_and_normalize(&input).is_err());
    }

    #[test]
    fn null_fields_are_accepted() {
        let input = json!({
            "planner": { "provider": null, "baseUrl": null, "apiKey": null, "model": null,
                         "temperature": null, "maxTokens": null, "proxyUrl": null },
            "mode": null
        });
        assert!(validate_and_normalize(&input).is_ok());
    }

    #[test]
    fn empty_schema_helper_map() {
        let m = obj();
        let out = check_object(&m, &[], "empty").unwrap();
        assert!(out.is_empty());
    }
}
