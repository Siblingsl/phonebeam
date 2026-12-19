//! Minimal HTTP/1.1 + WebSocket server on tokio (127.0.0.1 only, no web framework).
//!
//! - `GET /`         WebCodecs player page (demo; `?embed=1` / `?app=1` hide the chrome)
//! - `GET /embed.js` drop-in `<phonebeam ws="...">` custom element for any web project
//! - `GET /health`   JSON counters — used by `phonebeam probe` and for diagnostics
//! - `GET /ws`       video stream (config JSON + binary frames) and JSON control commands

use std::collections::HashMap;
use std::io::ErrorKind;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use base64::Engine as _;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::tcp::{OwnedReadHalf, OwnedWriteHalf};
use tokio::net::TcpStream;
use tokio::sync::{broadcast::error::RecvError, mpsc, oneshot};

use crate::session::{ControlMsg, Hub, StreamItem, VideoConfig, FRAME_TAG};

#[path = "ai_config.rs"]
mod ai_config;
#[path = "ai_memory.rs"]
mod ai_memory;
#[path = "ai_debug.rs"]
mod ai_debug;
#[path = "uitree.rs"]
mod uitree;

const INDEX_HTML: &str = include_str!("web/dist/index.html");
const EMBED_JS: &str = include_str!("web/dist/embed.js");
const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_HEAD: usize = 16 * 1024;
const MAX_CLIENT_FRAME: u64 = 1 << 20;

/// Whitelisted AI ES modules served from `/ai/<name>.js`.
const AI_MODULES: &[(&str, &str)] = &[
    ("entry.js", include_str!("web/dist/ai/entry.js")),
    ("commands.js", include_str!("web/dist/ai/commands.js")),
    ("stream-guard.js", include_str!("web/dist/ai/stream-guard.js")),
    ("frame.js", include_str!("web/dist/ai/frame.js")),
    ("providers.js", include_str!("web/dist/ai/providers.js")),
    ("safety.js", include_str!("web/dist/ai/safety.js")),
    ("telemetry.js", include_str!("web/dist/ai/telemetry.js")),
    ("engine.js", include_str!("web/dist/ai/engine.js")),
    ("ui.js", include_str!("web/dist/ai/ui.js")),
    ("ticket.js", include_str!("web/dist/ai/ticket.js")),
    ("guards.js", include_str!("web/dist/ai/guards.js")),
    ("settle.js", include_str!("web/dist/ai/settle.js")),
    ("find.js", include_str!("web/dist/ai/find.js")),
    ("annotate.js", include_str!("web/dist/ai/annotate.js")),
    ("memory.js", include_str!("web/dist/ai/memory.js")),
    ("debug-artifacts.js", include_str!("web/dist/ai/debug-artifacts.js")),
];

/// Look up a whitelisted AI module body by file name; non-whitelisted names (including `..`
/// traversal or other suffixes) return `None`.
fn ai_module_body(name: &str) -> Option<&'static str> {
    AI_MODULES.iter().find(|(n, _)| *n == name).map(|(_, b)| *b)
}

/// Same-origin check: an explicit `Origin` must match `http://<Host>`.
fn same_origin(origin: &str, host: &str) -> bool {
    let expected = format!("http://{host}");
    origin.trim_end_matches('/') == expected
}

/// Accepts connections until `shutdown` fires.
pub async fn serve(listener: tokio::net::TcpListener, hub: Arc<Hub>, mut shutdown: oneshot::Receiver<()>) {
    loop {
        tokio::select! {
            _ = &mut shutdown => break,
            r = listener.accept() => {
                let Ok((stream, _)) = r else { continue };
                let hub = hub.clone();
                tokio::spawn(async move { handle_conn(stream, hub).await; });
            }
        }
    }
}

fn find_bytes(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

async fn handle_conn(stream: TcpStream, hub: Arc<Hub>) {
    let _ = stream.set_nodelay(true);
    zenlink_core::quick_ack(&stream);
    let (mut rd, mut wr) = stream.into_split();
    let mut head: Vec<u8> = Vec::with_capacity(1024);
    let mut tmp = [0u8; 1024];
    let head_end = loop {
        if let Some(p) = find_bytes(&head, b"\r\n\r\n") {
            break p;
        }
        if head.len() > MAX_HEAD {
            return;
        }
        match rd.read(&mut tmp).await {
            Ok(0) | Err(_) => return,
            Ok(n) => head.extend_from_slice(&tmp[..n]),
        }
    };
    let rest = head.split_off(head_end + 4);
    let text = String::from_utf8_lossy(&head);
    let mut lines = text.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split(' ');
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");
    let path = target.split('?').next().unwrap_or("/");
    let query = target.split('?').nth(1).unwrap_or("");
    let mut headers: HashMap<String, &str> = HashMap::new();
    let mut ws_key: Option<&str> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let k = k.trim();
            let v = v.trim();
            headers.insert(k.to_ascii_lowercase(), v);
            if k.eq_ignore_ascii_case("sec-websocket-key") {
                ws_key = Some(v);
            }
        }
    }

    match (method, path) {
        ("GET", "/window/info") => {
            let host = headers.get("host").copied().unwrap_or("");
            if let Some(origin) = headers.get("origin") {
                if !same_origin(origin, host) {
                    let _ = respond(&mut wr, "403 Forbidden", "text/plain", b"cross-site request forbidden", "").await;
                    return;
                }
            }
            let body = crate::window::info().to_string();
            let _ = respond(&mut wr, "200 OK", "application/json", body.as_bytes(), "Cache-Control: no-store\r\n").await;
        }
        ("POST", p) if p.starts_with("/window/") => {
            let host = headers.get("host").copied().unwrap_or("");
            if let Some(origin) = headers.get("origin") {
                if !same_origin(origin, host) {
                    let _ = respond(&mut wr, "403 Forbidden", "text/plain", b"cross-site request forbidden", "").await;
                    return;
                }
            }
            if headers.get("sec-fetch-site").copied() == Some("cross-site") {
                let _ = respond(&mut wr, "403 Forbidden", "text/plain", b"cross-site request forbidden", "").await;
                return;
            }
            // The window actions carry a tiny JSON body (`{"value":true}` / rect coordinates);
            // anything bigger than 1 KiB is a client bug and is rejected without draining.
            let len = headers
                .get("content-length")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(0);
            if len > 1024 {
                let _ = respond(&mut wr, "413 Payload Too Large", "text/plain", b"window body too large", "").await;
                return;
            }
            let body = match read_body(&mut rd, &rest, len).await {
                Ok(b) => b,
                Err(_) => {
                    let _ = respond(&mut wr, "400 Bad Request", "text/plain", b"truncated body", "").await;
                    return;
                }
            };
            let (code, payload) = crate::window::command(p, &body);
            let status = match code {
                200 => "200 OK",
                400 => "400 Bad Request",
                _ => "409 Conflict",
            };
            let _ = respond(&mut wr, status, "application/json", payload.to_string().as_bytes(), "Cache-Control: no-store\r\n").await;
        }
        ("GET", "/ai.js") => {
            let _ = respond(
                &mut wr,
                "200 OK",
                "text/javascript; charset=utf-8",
                b"export * from './ai/entry.js';\n",
                "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n",
            )
            .await;
        }
        ("GET", p) if p.starts_with("/ai/") && p.ends_with(".js") => {
            let name = &p[4..];
            match ai_module_body(name) {
                Some(body) => {
                    let _ = respond(
                        &mut wr,
                        "200 OK",
                        "text/javascript; charset=utf-8",
                        body.as_bytes(),
                        "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n",
                    )
                    .await;
                }
                None => {
                    let _ = respond(&mut wr, "404 Not Found", "text/plain", b"not found", "").await;
                }
            }
        }
        ("GET" | "PUT", "/ai/settings") => {
            handle_settings(&mut wr, method, &headers, &rest, &mut rd).await;
        }
        ("GET" | "POST" | "PUT" | "DELETE", "/ai/memory") => {
            handle_memory(&mut wr, method, &headers, query, &rest, &mut rd).await;
        }
        ("POST", "/ai/debug-artifacts") => {
            handle_debug_artifacts(&mut wr, method, &headers, &rest, &mut rd).await;
        }
        ("GET", "/ui-tree") => {
            handle_ui_tree(&mut wr, &hub).await;
        }
        ("GET", "/" | "/index.html") => {
            let _ = respond(
                &mut wr,
                "200 OK",
                "text/html; charset=utf-8",
                INDEX_HTML.as_bytes(),
                "Cache-Control: no-store\r\n",
            )
            .await;
        }
        ("GET", "/embed.js") => {
            let _ = respond(
                &mut wr,
                "200 OK",
                "text/javascript; charset=utf-8",
                EMBED_JS.as_bytes(),
                "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n",
            )
            .await;
        }
        ("GET", "/health") => {
            let body = hub.health().to_string();
            let _ = respond(&mut wr, "200 OK", "application/json", body.as_bytes(), "Cache-Control: no-store\r\n").await;
        }
        ("GET", "/ws") => match ws_key {
            Some(key) => {
                let accept = base64::engine::general_purpose::STANDARD.encode(sha1(format!("{key}{WS_GUID}").as_bytes()));
                let resp = format!(
                    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n"
                );
                if wr.write_all(resp.as_bytes()).await.is_ok() {
                    ws_client(WsIo { rd, pending: rest, pos: 0 }, wr, hub).await;
                }
            }
            None => {
                let _ = respond(&mut wr, "400 Bad Request", "text/plain", b"websocket upgrade required", "").await;
            }
        },
        _ => {
            let status = if method != "GET" { "405 Method Not Allowed" } else { "404 Not Found" };
            let body: &[u8] = if method != "GET" { b"method not allowed" } else { b"not found" };
            let _ = respond(&mut wr, status, "text/plain", body, "").await;
        }
    }
}

/// Reads exactly `content_length` bytes from the request (leftover head bytes first, then the
/// socket stream).
async fn read_body(
    rd: &mut OwnedReadHalf,
    rest: &[u8],
    content_length: usize,
) -> std::io::Result<Vec<u8>> {
    let mut body = Vec::with_capacity(content_length);
    body.extend_from_slice(rest);
    while body.len() < content_length {
        let mut tmp = vec![0u8; content_length - body.len()];
        let n = rd.read(&mut tmp).await?;
        if n == 0 {
            return Err(std::io::Error::new(ErrorKind::UnexpectedEof, "body truncated"));
        }
        body.extend_from_slice(&tmp[..n]);
    }
    Ok(body)
}

/// `GET`/`PUT /ai/settings`: same-origin only, schema-validated, secrets never logged.
async fn handle_settings(
    wr: &mut OwnedWriteHalf,
    method: &str,
    headers: &HashMap<String, &str>,
    rest: &[u8],
    rd: &mut OwnedReadHalf,
) {
    let host = headers.get("host").copied().unwrap_or("");
    if let Some(origin) = headers.get("origin") {
        if !same_origin(origin, host) {
            let _ = respond(wr, "403 Forbidden", "text/plain", b"cross-site request forbidden", "").await;
            return;
        }
    }
    if headers.get("sec-fetch-site").copied() == Some("cross-site") {
        let _ = respond(wr, "403 Forbidden", "text/plain", b"cross-site request forbidden", "").await;
        return;
    }

    match method {
        "GET" => match ai_config::read_config() {
            Ok(cfg) => {
                let _ = respond(
                    wr,
                    "200 OK",
                    "application/json",
                    cfg.to_string().as_bytes(),
                    "Cache-Control: no-store\r\n",
                )
                .await;
            }
            Err(_) => {
                let _ = respond(wr, "500 Internal Server Error", "text/plain", b"config unavailable", "").await;
            }
        },
        "PUT" => {
            let len = headers
                .get("content-length")
                .and_then(|v| v.parse::<usize>().ok());
            let Some(len) = len else {
                let _ = respond(wr, "400 Bad Request", "text/plain", b"missing content-length", "").await;
                return;
            };
            if len > ai_config::MAX_CONFIG_BODY {
                // Drain a bounded amount of the unread body first: replying and closing while the
                // client is still writing makes the kernel send RST, and the client may never see
                // the 413. After draining, the FIN lets it read the response cleanly.
                let mut left = len.saturating_sub(rest.len()).min(1_048_576);
                let mut buf = [0u8; 8192];
                while left > 0 {
                    let want = left.min(buf.len());
                    match tokio::time::timeout(std::time::Duration::from_secs(2), rd.read(&mut buf[..want])).await {
                        Ok(Ok(0)) | Ok(Err(_)) | Err(_) => break,
                        Ok(Ok(n)) => left -= n,
                    }
                }
                let _ = respond(wr, "413 Payload Too Large", "text/plain", b"config body too large", "").await;
                return;
            }
            let body = match read_body(rd, rest, len).await {
                Ok(b) => b,
                Err(_) => {
                    let _ = respond(wr, "400 Bad Request", "text/plain", b"truncated body", "").await;
                    return;
                }
            };
            let value: Value = match serde_json::from_slice(&body) {
                Ok(v) => v,
                Err(_) => {
                    let _ = respond(wr, "400 Bad Request", "text/plain", b"invalid JSON", "").await;
                    return;
                }
            };
            let normalized = match ai_config::validate_and_normalize(&value) {
                Ok(v) => v,
                Err(_) => {
                    let _ = respond(wr, "400 Bad Request", "text/plain", b"invalid settings", "").await;
                    return;
                }
            };
            if ai_config::save_config(&normalized).is_err() {
                let _ = respond(wr, "500 Internal Server Error", "text/plain", b"cannot save config", "").await;
                return;
            }
            let _ = respond(
                wr,
                "200 OK",
                "application/json",
                normalized.to_string().as_bytes(),
                "Cache-Control: no-store\r\n",
            )
            .await;
        }
        _ => {
            let _ = respond(wr, "405 Method Not Allowed", "text/plain", b"method not allowed", "").await;
        }
    }
}

const MAX_MEMORY_BODY: usize = 16 * 1024;
const MAX_DEBUG_BODY: usize = 4 * 1024 * 1024;

/// Same-origin check shared by the AI settings/memory/debug endpoints (mirrors `handle_settings`).
fn origin_ok(headers: &HashMap<String, &str>) -> bool {
    let host = headers.get("host").copied().unwrap_or("");
    if let Some(origin) = headers.get("origin") {
        if !same_origin(origin, host) {
            return false;
        }
    }
    headers.get("sec-fetch-site").copied() != Some("cross-site")
}

fn status_line(code: u16) -> String {
    let reason = match code {
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        413 => "Payload Too Large",
        500 => "Internal Server Error",
        _ => "Request Failed",
    };
    format!("{code} {reason}")
}

fn percent_decode(s: &str) -> String {
    let mut out = Vec::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn query_param(query: &str, key: &str) -> Option<String> {
    query.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        if k == key { Some(percent_decode(v)) } else {
            None
        }
    })
}

fn json_field<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(|x| x.as_str())
}

async fn reply_json(wr: &mut OwnedWriteHalf, code: u16, body: &Value) {
    let _ = respond(
        wr,
        &status_line(code),
        "application/json",
        body.to_string().as_bytes(),
        "Cache-Control: no-store\r\n",
    )
    .await;
}

async fn read_json_body(
    wr: &mut OwnedWriteHalf,
    rd: &mut OwnedReadHalf,
    rest: &[u8],
    headers: &HashMap<String, &str>,
    max: usize,
) -> Result<Option<Value>, u16> {
    let len = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok());
    let Some(len) = len else {
        let _ = respond(wr, "400 Bad Request", "text/plain", b"missing content-length", "").await;
        return Err(400);
    };
    if len > max {
        let _ = respond(wr, "413 Payload Too Large", "text/plain", b"body too large", "").await;
        return Err(413);
    }
    let body = match read_body(rd, rest, len).await {
        Ok(b) => b,
        Err(_) => {
            let _ = respond(wr, "400 Bad Request", "text/plain", b"truncated body", "").await;
            return Err(400);
        }
    };
    match serde_json::from_slice(&body) {
        Ok(v) => Ok(Some(v)),
        Err(_) => {
            let _ = respond(wr, "400 Bad Request", "text/plain", b"invalid JSON", "").await;
            Err(400)
        }
    }
}

/// `GET/POST/PUT/DELETE /ai/memory`: local per-device layout notes (disabled by default).
async fn handle_memory(
    wr: &mut OwnedWriteHalf,
    method: &str,
    headers: &HashMap<String, &str>,
    query: &str,
    rest: &[u8],
    rd: &mut OwnedReadHalf,
) {
    if !origin_ok(headers) {
        let _ = respond(wr, "403 Forbidden", "text/plain", b"cross-site request forbidden", "").await;
        return;
    }

    match method {
        "GET" => {
            let device = query_param(query, "device").unwrap_or_default();
            if device.is_empty() {
                let _ = respond(wr, "400 Bad Request", "text/plain", b"device is required", "").await;
                return;
            }
            match query_param(query, "page") {
                Some(page) => match ai_memory::get(&device, &page) {
                    Ok(Some(entry)) => reply_json(wr, 200, &serde_json::to_value(entry).unwrap_or(Value::Null)).await,
                    Ok(None) => reply_json(wr, 404, &json!({ "error": "note not found" })).await,
                    Err(e) => reply_json(wr, e.status(), &json!({ "error": e.message() })).await,
                },
                None => match ai_memory::list(&device) {
                    Ok(entries) => reply_json(wr, 200, &json!({ "entries": entries })).await,
                    Err(e) => reply_json(wr, e.status(), &json!({ "error": e.message() })).await,
                },
            }
        }
        "POST" | "PUT" => {
            let Ok(Some(body)) = read_json_body(wr, rd, rest, headers, MAX_MEMORY_BODY).await else {
                return;
            };
            let Some(device) = json_field(&body, "device") else {
                reply_json(wr, 400, &json!({ "error": "device is required" })).await;
                return;
            };
            let Some(page) = json_field(&body, "page") else {
                reply_json(wr, 400, &json!({ "error": "page is required" })).await;
                return;
            };
            let summary = json_field(&body, "summary").unwrap_or_default();
            let lines: Vec<String> = body
                .get("lines")
                .and_then(|l| l.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(|s| s.to_string())).collect())
                .unwrap_or_default();
            let locked = body.get("locked").and_then(|l| l.as_bool()).unwrap_or(false);
            let revision = body.get("revision").and_then(|r| r.as_u64()).map(|r| r as u32);
            let op = match json_field(&body, "op").unwrap_or("replace") {
                "append" => ai_memory::Op::Append,
                "update" => ai_memory::Op::Update,
                _ => ai_memory::Op::Replace,
            };
            match ai_memory::upsert(device, page, summary, &lines, locked, revision, op) {
                Ok(entry) => reply_json(wr, 200, &serde_json::to_value(entry).unwrap_or(Value::Null)).await,
                Err(e) => reply_json(wr, e.status(), &json!({ "error": e.message() })).await,
            }
        }
        "DELETE" => {
            // Body may carry {device,page}; fall back to query parameters.
            let body = match headers.get("content-length").and_then(|v| v.parse::<usize>().ok()) {
                Some(len) if len > 0 => match read_json_body(wr, rd, rest, headers, MAX_MEMORY_BODY).await {
                    Ok(b) => b,
                    Err(_) => return,
                },
                _ => None,
            };
            let device = body.as_ref().and_then(|b| json_field(b, "device")).map(String::from)
                .or_else(|| query_param(query, "device"))
                .unwrap_or_default();
            let page = body.as_ref().and_then(|b| json_field(b, "page")).map(String::from)
                .or_else(|| query_param(query, "page"))
                .unwrap_or_default();
            if device.is_empty() || page.is_empty() {
                reply_json(wr, 400, &json!({ "error": "device and page are required" })).await;
                return;
            }
            match ai_memory::delete(&device, &page) {
                Ok(()) => reply_json(wr, 200, &json!({ "ok": true })).await,
                Err(e) => reply_json(wr, e.status(), &json!({ "error": e.message() })).await,
            }
        }
        _ => {
            let _ = respond(wr, "405 Method Not Allowed", "text/plain", b"method not allowed", "").await;
        }
    }
}

/// `POST /ai/debug-artifacts`: write one step artifact into the run directory (disabled by default).
async fn handle_debug_artifacts(
    wr: &mut OwnedWriteHalf,
    _method: &str,
    headers: &HashMap<String, &str>,
    rest: &[u8],
    rd: &mut OwnedReadHalf,
) {
    if !origin_ok(headers) {
        let _ = respond(wr, "403 Forbidden", "text/plain", b"cross-site request forbidden", "").await;
        return;
    }
    let Ok(Some(body)) = read_json_body(wr, rd, rest, headers, MAX_DEBUG_BODY).await else {
        return;
    };
    let Some(run_id) = json_field(&body, "runId") else {
        reply_json(wr, 400, &json!({ "error": "runId is required" })).await;
        return;
    };
    let Some(file) = json_field(&body, "file") else {
        reply_json(wr, 400, &json!({ "error": "file is required" })).await;
        return;
    };
    let raw = json_field(&body, "data").unwrap_or_default();
    let bytes: Vec<u8> = if file.ends_with(".jpg") || file.ends_with(".jpeg") || file.ends_with(".png") {
        let b64 = raw
            .split(',').last()
            .unwrap_or(raw)
            .replace(|c: char| c.is_whitespace(), "");
        base64::engine::general_purpose::STANDARD
            .decode(b64.as_bytes())
            .unwrap_or_default()
    } else {
        raw.as_bytes().to_vec()
    };
    match ai_debug::write_artifact(run_id, file, &bytes) {
        Ok(path) => {
            let run_dir = path.parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
            reply_json(wr, 200, &json!({ "runDir": run_dir, "file": file })).await;
        }
        Err(e) => reply_json(wr, e.status(), &json!({ "error": e.message() })).await,
    }
}

/// `GET /ui-tree`: Android only; failed/empty/over-size/timeout results map to 204.
async fn handle_ui_tree(wr: &mut OwnedWriteHalf, hub: &Arc<Hub>) {
    if hub.platform != "android" {
        let _ = respond(wr, "501 Not Implemented", "text/plain", b"ui tree is Android only", "").await;
        return;
    }
    match uitree::fetch(&hub.device_id).await {
        Some(xml) => {
            let _ = respond(
                wr,
                "200 OK",
                "text/xml; charset=utf-8",
                xml.as_bytes(),
                "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n",
            )
            .await;
        }
        None => {
            let _ = respond(
                wr,
                "204 No Content",
                "text/plain",
                b"",
                "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n",
            )
            .await;
        }
    }
}

async fn respond(wr: &mut OwnedWriteHalf, status: &str, ctype: &str, body: &[u8], extra: &str) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\n{extra}\r\n",
        body.len()
    );
    wr.write_all(head.as_bytes()).await?;
    wr.write_all(body).await?;
    let _ = wr.shutdown().await;
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// WebSocket

struct WsIo {
    rd: OwnedReadHalf,
    pending: Vec<u8>,
    pos: usize,
}

impl WsIo {
    async fn take(&mut self, n: usize) -> std::io::Result<Vec<u8>> {
        while self.pending.len() - self.pos < n {
            if self.pos > 0 && (self.pos > 4096 || self.pending.len() - self.pos < 1024) {
                self.pending.drain(..self.pos);
                self.pos = 0;
            }
            let mut tmp = [0u8; 8192];
            let k = self.rd.read(&mut tmp).await?;
            if k == 0 {
                return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "ws closed"));
            }
            self.pending.extend_from_slice(&tmp[..k]);
        }
        let out = self.pending[self.pos..self.pos + n].to_vec();
        self.pos += n;
        Ok(out)
    }

    /// Reads one (possibly fragmented) data message or a control frame.
    async fn read_frame(&mut self) -> std::io::Result<Frame> {
        let mut head = self.take(2).await?;
        loop {
            let fin = head[0] & 0x80 != 0;
            let opcode = head[0] & 0x0f;
            let masked = head[1] & 0x80 != 0;
            let mut len = (head[1] & 0x7f) as u64;
            if len == 126 {
                let e = self.take(2).await?;
                len = u16::from_be_bytes([e[0], e[1]]) as u64;
            } else if len == 127 {
                let e = self.take(8).await?;
                len = u64::from_be_bytes([e[0], e[1], e[2], e[3], e[4], e[5], e[6], e[7]]);
            }
            if len > MAX_CLIENT_FRAME {
                return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "ws frame too large"));
            }
            let mask = if masked {
                let m = self.take(4).await?;
                Some([m[0], m[1], m[2], m[3]])
            } else {
                None
            };
            let mut payload = self.take(len as usize).await?;
            if let Some(m) = mask {
                for (i, b) in payload.iter_mut().enumerate() {
                    *b ^= m[i & 3];
                }
            }
            match opcode {
                0x8 => return Ok(Frame::Close),
                0x9 => return Ok(Frame::Ping(payload)),
                0xA => return Ok(Frame::Pong),
                0x1 | 0x2 => {
                    if fin {
                        return Ok(if opcode == 0x1 { Frame::Text(payload) } else { Frame::Binary });
                    }
                    // fragmented data message: gather continuation frames
                    let mut all = payload;
                    loop {
                        head = self.take(2).await?;
                        let fin2 = head[0] & 0x80 != 0;
                        let op2 = head[0] & 0x0f;
                        if op2 != 0 {
                            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "bad continuation"));
                        }
                        let masked2 = head[1] & 0x80 != 0;
                        let mut len2 = (head[1] & 0x7f) as u64;
                        if len2 == 126 {
                            let e = self.take(2).await?;
                            len2 = u16::from_be_bytes([e[0], e[1]]) as u64;
                        } else if len2 == 127 {
                            let e = self.take(8).await?;
                            len2 = u64::from_be_bytes([e[0], e[1], e[2], e[3], e[4], e[5], e[6], e[7]]);
                        }
                        if all.len() as u64 + len2 > MAX_CLIENT_FRAME {
                            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "ws message too large"));
                        }
                        let m2 = if masked2 {
                            let m = self.take(4).await?;
                            Some([m[0], m[1], m[2], m[3]])
                        } else {
                            None
                        };
                        let mut p2 = self.take(len2 as usize).await?;
                        if let Some(m) = m2 {
                            for (i, b) in p2.iter_mut().enumerate() {
                                *b ^= m[i & 3];
                            }
                        }
                        all.extend_from_slice(&p2);
                        if fin2 {
                            return Ok(if opcode == 0x1 { Frame::Text(all) } else { Frame::Binary });
                        }
                    }
                }
                _ => return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "unknown ws opcode")),
            }
        }
    }
}

enum Frame {
    Text(Vec<u8>),
    Binary,
    Ping(Vec<u8>),
    Pong,
    Close,
}

enum Outgoing {
    Text(String),
    Pong(Vec<u8>),
}

fn ws_header(out: &mut Vec<u8>, opcode: u8, len: usize) {
    out.push(0x80 | opcode);
    if len < 126 {
        out.push(len as u8);
    } else if len <= 0xffff {
        out.push(126);
        out.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        out.push(127);
        out.extend_from_slice(&(len as u64).to_be_bytes());
    }
}

async fn write_ws(wr: &mut OwnedWriteHalf, opcode: u8, payload: &[u8]) -> std::io::Result<()> {
    let mut out = Vec::with_capacity(payload.len() + 10);
    ws_header(&mut out, opcode, payload.len());
    out.extend_from_slice(payload);
    wr.write_all(&out).await
}

/// Writes header + payload without copying the encoded frame (steady-state hot path).
async fn write_ws_frame(
    wr: &mut OwnedWriteHalf,
    key: bool,
    pts_us: u64,
    data: &[u8],
) -> std::io::Result<()> {
    let len = 10 + data.len();
    let mut hdr = [0u8; 20];
    hdr[0] = 0x82; // FIN + binary
    let mut n = if len < 126 {
        hdr[1] = len as u8;
        2
    } else if len <= 0xffff {
        hdr[1] = 126;
        hdr[2..4].copy_from_slice(&(len as u16).to_be_bytes());
        4
    } else {
        hdr[1] = 127;
        hdr[2..10].copy_from_slice(&(len as u64).to_be_bytes());
        10
    };
    hdr[n] = FRAME_TAG;
    hdr[n + 1] = key as u8;
    hdr[n + 2..n + 10].copy_from_slice(&pts_us.to_be_bytes());
    n += 10;
    let mut h_off = 0usize;
    let mut d_off = 0usize;
    while h_off < n || d_off < data.len() {
        let bufs = [
            std::io::IoSlice::new(&hdr[h_off..n]),
            std::io::IoSlice::new(&data[d_off..]),
        ];
        let k = wr.write_vectored(&bufs).await?;
        if k == 0 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::WriteZero,
                "ws write zero",
            ));
        }
        let hrem = n - h_off;
        if k < hrem {
            h_off += k;
        } else {
            h_off = n;
            d_off += k - hrem;
        }
    }
    Ok(())
}

async fn write_text(wr: &mut OwnedWriteHalf, text: &str) -> std::io::Result<()> {
    write_ws(wr, 0x1, text.as_bytes()).await
}

fn config_json(cfg: &VideoConfig) -> String {
    format!(
        r#"{{"type":"config","platform":{},"device":{},"codec":{},"mime":{},"width":{},"height":{},"description":{},"rotation":{},"gestures":{}}}"#,
        serde_json::to_string(&cfg.platform).unwrap_or_default(),
        serde_json::to_string(&cfg.device).unwrap_or_default(),
        serde_json::to_string(&cfg.codec).unwrap_or_default(),
        serde_json::to_string(&cfg.mime).unwrap_or_default(),
        cfg.width,
        cfg.height,
        serde_json::to_string(&cfg.description).unwrap_or_default(),
        cfg.rotation,
        serde_json::to_string(&cfg.gestures).unwrap_or_default()
    )
}

fn item_json(item: &StreamItem) -> String {
    match item {
        StreamItem::Config(c) => config_json(c),
        StreamItem::Size { width, height } => format!(r#"{{"type":"size","width":{width},"height":{height}}}"#),
        StreamItem::Rotation(degrees) => format!(r#"{{"type":"rotation","degrees":{degrees}}}"#),
        StreamItem::Status { state, detail } => format!(
            r#"{{"type":"status","state":{},"detail":{}}}"#,
            serde_json::to_string(state).unwrap_or_default(),
            serde_json::to_string(detail).unwrap_or_default()
        ),
        StreamItem::Error(message) => format!(
            r#"{{"type":"error","message":{}}}"#,
            serde_json::to_string(message).unwrap_or_default()
        ),
        StreamItem::End(reason) => format!(
            r#"{{"type":"ended","reason":{}}}"#,
            serde_json::to_string(reason).unwrap_or_default()
        ),
        StreamItem::Frame { .. } => String::new(),
    }
}

async fn ws_client(mut io: WsIo, mut wr: OwnedWriteHalf, hub: Arc<Hub>) {
    hub.clients.fetch_add(1, Ordering::Relaxed);
    let mut rx = hub.tx.subscribe();

    // Greet a late subscriber with the picture config straight away, so the page can configure
    // its decoder before the next keyframe arrives. While the session is reconnecting after a
    // broken stream the cached config is stale: greet with the reconnect status instead (the
    // fresh config is broadcast once the stream is back).
    let state_now = hub.state.lock().unwrap().clone();
    let greeting = if state_now == "reconnecting" {
        let detail = hub.status_detail.lock().unwrap().clone();
        item_json(&StreamItem::Status { state: "reconnecting", detail })
    } else {
        match hub.current_config() {
            Some(cfg) => config_json(&cfg),
            None => format!(
                r#"{{"type":"status","state":{},"detail":"waiting for the first frame"}}"#,
                serde_json::to_string(&state_now).unwrap_or_default()
            ),
        }
    };
    let _ = write_text(&mut wr, &greeting).await;

    // A late viewer needs a keyframe right away.
    let _ = hub.input_tx.send(ControlMsg::Keyframe);

    let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Outgoing>();
    let reader_hub = hub.clone();
    let mut reader = tokio::spawn(async move {
        loop {
            match io.read_frame().await {
                Ok(Frame::Text(bytes)) => match serde_json::from_str::<ControlMsg>(&String::from_utf8_lossy(&bytes)) {
                    Ok(ControlMsg::Ping) => {
                        let _ = out_tx.send(Outgoing::Text(r#"{"type":"pong"}"#.into()));
                    }
                    Ok(msg) => {
                        // Any device input makes the cached UI hierarchy stale; clear it before
                        // forwarding so the next planning turn re-dumps the post-action screen.
                        if !matches!(msg, ControlMsg::Keyframe) {
                            uitree::invalidate().await;
                        }
                        let _ = reader_hub.input_tx.send(msg);
                    }
                    Err(e) => {
                        let _ = out_tx.send(Outgoing::Text(format!(
                            r#"{{"type":"error","message":{}}}"#,
                            serde_json::to_string(&format!("bad control message: {e}")).unwrap_or_default()
                        )));
                    }
                },
                Ok(Frame::Ping(payload)) => {
                    let _ = out_tx.send(Outgoing::Pong(payload));
                }
                Ok(Frame::Close) | Err(_) => break,
                Ok(_) => {}
            }
        }
    });

    loop {
        tokio::select! {
            item = rx.recv() => {
                match item {
                    Ok(StreamItem::Frame { key, pts_us, data }) => {
                        if write_ws_frame(&mut wr, key, pts_us, &data).await.is_err() {
                            break;
                        }
                    }
                    Ok(item) => {
                        if write_text(&mut wr, &item_json(&item)).await.is_err() {
                            break;
                        }
                    }
                    Err(RecvError::Lagged(n)) => {
                        log::warn!("ws: client is slow, skipped {n} items");
                    }
                    Err(RecvError::Closed) => break,
                }
            }
            out = out_rx.recv() => {
                let res = match out {
                    Some(Outgoing::Text(t)) => write_text(&mut wr, &t).await,
                    Some(Outgoing::Pong(p)) => write_ws(&mut wr, 0xA, &p).await,
                    None => break,
                };
                if res.is_err() {
                    break;
                }
            }
            _ = &mut reader => break,
        }
    }
    reader.abort();
    hub.clients.fetch_sub(1, Ordering::Relaxed);
}

// ---------------------------------------------------------------------------------------------
// SHA-1 (only used for the WebSocket handshake)

fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h[0], h[1], h[2], h[3], h[4]);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDC),
                _ => (b ^ c ^ d, 0xCA62C1D6),
            };
            let t = a.rotate_left(5).wrapping_add(f).wrapping_add(e).wrapping_add(k).wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = t;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for (i, v) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&v.to_be_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha1_known_vector() {
        // RFC 6455 handshake example: key "dGhlIHNhbXBsZSBub25jZQ==" → accept "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
        let key = "dGhlIHNhbXBsZSBub25jZQ==";
        let accept = base64::engine::general_purpose::STANDARD.encode(sha1(format!("{key}{WS_GUID}").as_bytes()));
        assert_eq!(accept, "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    }

    #[test]
    fn ai_module_whitelist() {
        for name in [
            "entry.js",
            "commands.js",
            "stream-guard.js",
            "frame.js",
            "providers.js",
            "safety.js",
            "telemetry.js",
            "engine.js",
            "ui.js",
        ] {
            assert!(ai_module_body(name).is_some(), "{name} should be whitelisted");
        }
        // Path traversal, unknown modules, and non-.js suffixes are rejected.
        for bad in ["../entry.js", "..%2fentry.js", "entry.js.map", "admin.js", ""] {
            assert!(ai_module_body(bad).is_none(), "{bad} must not be served");
        }
    }

    #[test]
    fn pinch_control_message_parses_over_ws_json() {
        let msg: ControlMsg = serde_json::from_str(
            r#"{"type":"pinch","cx":0.5,"cy":0.4,"r1":0.3,"r2":0.12,"duration_ms":500}"#,
        )
        .expect("pinch JSON must deserialize through the WS control channel");
        match msg {
            ControlMsg::Pinch { cx, cy, r1, r2, duration_ms } => {
                assert!((cx - 0.5).abs() < 1e-6);
                assert!((cy - 0.4).abs() < 1e-6);
                assert!((r1 - 0.3).abs() < 1e-6);
                assert!((r2 - 0.12).abs() < 1e-6);
                assert_eq!(duration_ms, 500);
            }
            other => panic!("wrong variant: {other:?}"),
        }
    }

    #[test]
    fn config_json_carries_gesture_list() {
        let cfg = VideoConfig {
            platform: "android".into(),
            device: "dev".into(),
            codec: "avc1.42E01F".into(),
            mime: "video/avc".into(),
            width: 1080,
            height: 1920,
            description: "".into(),
            rotation: 0,
            gestures: vec!["tap".into(), "swipe".into(), "long_press".into(), "pinch".into()],
        };
        let json = config_json(&cfg);
        assert!(json.contains(r#""gestures":["tap","swipe","long_press","pinch"]"#));
        let parsed: Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed["gestures"][3], json!("pinch"));
    }

    #[test]
    fn same_origin_check() {
        assert!(same_origin("http://127.0.0.1:8080", "127.0.0.1:8080"));
        assert!(same_origin("http://127.0.0.1:8080/", "127.0.0.1:8080"));
        assert!(!same_origin("http://evil.example", "127.0.0.1:8080"));
        assert!(!same_origin("https://127.0.0.1:8080", "127.0.0.1:8080"));
    }
}