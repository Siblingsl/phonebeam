//! Minimal HTTP/1.1 + WebSocket server on tokio (127.0.0.1 only, no web framework).
//!
//! - `GET /`         WebCodecs player page (demo; `?embed=1` / `?app=1` hide the chrome)
//! - `GET /embed.js` drop-in `<phonebeam ws="...">` custom element for any web project
//! - `GET /health`   JSON counters — used by `phonebeam probe` and for diagnostics
//! - `GET /ws`       video stream (config JSON + binary frames) and JSON control commands

use std::sync::atomic::Ordering;
use std::sync::Arc;

use base64::Engine as _;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::tcp::{OwnedReadHalf, OwnedWriteHalf};
use tokio::net::TcpStream;
use tokio::sync::{broadcast::error::RecvError, mpsc, oneshot};

use crate::session::{ControlMsg, Hub, StreamItem, VideoConfig, FRAME_TAG};

const INDEX_HTML: &str = include_str!("web/index.html");
const EMBED_JS: &str = include_str!("web/embed.js");
const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_HEAD: usize = 16 * 1024;
const MAX_CLIENT_FRAME: u64 = 1 << 20;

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
    if method != "GET" {
        let _ = respond(&mut wr, "405 Method Not Allowed", "text/plain", b"method not allowed", "").await;
        return;
    }
    let mut ws_key: Option<&str> = None;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("sec-websocket-key") {
                ws_key = Some(v.trim());
            }
        }
    }
    match path {
        "/" | "/index.html" => {
            let _ = respond(
                &mut wr,
                "200 OK",
                "text/html; charset=utf-8",
                INDEX_HTML.as_bytes(),
                "Cache-Control: no-store\r\n",
            )
            .await;
        }
        "/embed.js" => {
            let _ = respond(
                &mut wr,
                "200 OK",
                "text/javascript; charset=utf-8",
                EMBED_JS.as_bytes(),
                "Cache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\n",
            )
            .await;
        }
        "/health" => {
            let body = hub.health().to_string();
            let _ = respond(&mut wr, "200 OK", "application/json", body.as_bytes(), "Cache-Control: no-store\r\n").await;
        }
        "/ws" => match ws_key {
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
            let _ = respond(&mut wr, "404 Not Found", "text/plain", b"not found", "").await;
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

async fn write_text(wr: &mut OwnedWriteHalf, text: &str) -> std::io::Result<()> {
    write_ws(wr, 0x1, text.as_bytes()).await
}

fn config_json(cfg: &VideoConfig) -> String {
    format!(
        r#"{{"type":"config","platform":{},"device":{},"codec":{},"mime":{},"width":{},"height":{},"description":{},"rotation":{}}}"#,
        serde_json::to_string(&cfg.platform).unwrap_or_default(),
        serde_json::to_string(&cfg.device).unwrap_or_default(),
        serde_json::to_string(&cfg.codec).unwrap_or_default(),
        serde_json::to_string(&cfg.mime).unwrap_or_default(),
        cfg.width,
        cfg.height,
        serde_json::to_string(&cfg.description).unwrap_or_default(),
        cfg.rotation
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
    // its decoder before the next keyframe arrives.
    let greeting = match hub.current_config() {
        Some(cfg) => config_json(&cfg),
        None => format!(
            r#"{{"type":"status","state":{},"detail":"waiting for the first frame"}}"#,
            serde_json::to_string(&*hub.state.lock().unwrap()).unwrap_or_default()
        ),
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
                        let len = 10 + data.len();
                        let mut out = Vec::with_capacity(len + 10);
                        ws_header(&mut out, 0x2, len);
                        out.push(FRAME_TAG);
                        out.push(key as u8);
                        out.extend_from_slice(&pts_us.to_be_bytes());
                        out.extend_from_slice(&data);
                        if wr.write_all(&out).await.is_err() {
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
}