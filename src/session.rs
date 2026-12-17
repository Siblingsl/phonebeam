//! Shared state between the capture sessions (Android / iOS) and the local HTTP + WebSocket server.

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use bytes::Bytes;
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, mpsc};

/// First byte of a binary WS frame from bridge to client.
pub const FRAME_TAG: u8 = 1;

/// One device as printed by `phonebeam list` / `--json`.
#[derive(Clone, Debug, Serialize)]
pub struct DeviceEntry {
    pub platform: &'static str,
    pub id: String,
    pub name: String,
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connection: Option<String>,
}

/// What a WebCodecs page needs to configure `VideoDecoder` for the current stream.
#[derive(Clone, Debug, Serialize)]
pub struct VideoConfig {
    pub platform: String,
    pub device: String,
    /// WebCodecs codec string, e.g. `avc1.42E01F` or `hvc1.1.6.L120.90`.
    pub codec: String,
    /// `video/avc` or `video/hevc`.
    pub mime: String,
    /// Coded picture size in pixels (frame orientation, before `rotation`).
    pub width: u32,
    pub height: u32,
    /// Base64 avcC / hvcC decoder configuration record.
    pub description: String,
    /// Clockwise degrees to rotate the decoded picture to show it upright.
    pub rotation: u32,
}

#[derive(Clone, Debug)]
pub enum StreamItem {
    Config(VideoConfig),
    Size { width: u32, height: u32 },
    Rotation(u32),
    Frame { key: bool, pts_us: u64, data: Bytes },
    Status { state: &'static str, detail: String },
    Error(String),
    End(String),
}

/// Text messages a WS client may send (normalised 0..1 coordinates on the picture as shown).
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ControlMsg {
    Tap {
        x: f32,
        y: f32,
    },
    Swipe {
        x1: f32,
        y1: f32,
        x2: f32,
        y2: f32,
        #[serde(default = "default_swipe_ms")]
        duration_ms: u64,
    },
    Key {
        name: String,
    },
    Text {
        text: String,
    },
    Scroll {
        x: f32,
        y: f32,
        #[serde(default)]
        dx: f32,
        #[serde(default)]
        dy: f32,
    },
    LongPress {
        x: f32,
        y: f32,
        #[serde(default = "default_long_press_ms")]
        duration_ms: u64,
    },
    Keyframe,
    Ping,
}

fn default_swipe_ms() -> u64 {
    220
}

/// Default long-press hold time in milliseconds (clamped to 300..3000 by the backends).
pub fn default_long_press_ms() -> u64 {
    650
}

pub struct Hub {
    pub platform: String,
    pub device_id: String,
    pub device_name: String,
    pub tx: broadcast::Sender<StreamItem>,
    pub input_tx: mpsc::UnboundedSender<ControlMsg>,
    pub config: Mutex<Option<VideoConfig>>,
    pub rotation: AtomicU32,
    pub width: AtomicU32,
    pub height: AtomicU32,
    pub frames: AtomicU64,
    pub keyframes: AtomicU64,
    pub bytes: AtomicU64,
    pub clients: AtomicU64,
    pub state: Mutex<String>,
    pub last_error: Mutex<Option<String>>,
    pub started: Instant,
}

impl Hub {
    pub fn new(
        platform: &str,
        device_id: &str,
        device_name: &str,
    ) -> (Arc<Hub>, mpsc::UnboundedReceiver<ControlMsg>) {
        let (tx, _) = broadcast::channel(256);
        let (input_tx, input_rx) = mpsc::unbounded_channel();
        let hub = Arc::new(Hub {
            platform: platform.to_string(),
            device_id: device_id.to_string(),
            device_name: device_name.to_string(),
            tx,
            input_tx,
            config: Mutex::new(None),
            rotation: AtomicU32::new(0),
            width: AtomicU32::new(0),
            height: AtomicU32::new(0),
            frames: AtomicU64::new(0),
            keyframes: AtomicU64::new(0),
            bytes: AtomicU64::new(0),
            clients: AtomicU64::new(0),
            state: Mutex::new("starting".into()),
            last_error: Mutex::new(None),
            started: Instant::now(),
        });
        (hub, input_rx)
    }

    /// Records an item in the counters/state and forwards it to every WS client.
    pub fn publish(&self, item: StreamItem) {
        match &item {
            StreamItem::Config(c) => {
                *self.config.lock().unwrap() = Some(c.clone());
                self.width.store(c.width, Ordering::Relaxed);
                self.height.store(c.height, Ordering::Relaxed);
                if c.rotation != 0 || self.rotation.load(Ordering::Relaxed) != 0 {
                    self.rotation.store(c.rotation, Ordering::Relaxed);
                }
                *self.state.lock().unwrap() = "streaming".into();
            }
            StreamItem::Size { width, height } => {
                self.width.store(*width, Ordering::Relaxed);
                self.height.store(*height, Ordering::Relaxed);
            }
            StreamItem::Rotation(deg) => {
                self.rotation.store(*deg, Ordering::Relaxed);
            }
            StreamItem::Frame { key, data, .. } => {
                self.frames.fetch_add(1, Ordering::Relaxed);
                if *key {
                    self.keyframes.fetch_add(1, Ordering::Relaxed);
                }
                self.bytes.fetch_add(data.len() as u64, Ordering::Relaxed);
            }
            StreamItem::Status { state, .. } => {
                *self.state.lock().unwrap() = state.to_string();
            }
            StreamItem::Error(e) => {
                *self.last_error.lock().unwrap() = Some(e.clone());
                *self.state.lock().unwrap() = "error".into();
            }
            StreamItem::End(reason) => {
                if reason != "stopped" {
                    *self.state.lock().unwrap() = "ended".into();
                }
            }
        }
        let _ = self.tx.send(item);
    }

    /// Clears a previously recorded control error (e.g. after a later command succeeds).
    pub fn clear_error(&self) {
        let mut e = self.last_error.lock().unwrap();
        if e.is_some() {
            *e = None;
            let mut st = self.state.lock().unwrap();
            if *st == "error" {
                *st = "streaming".into();
            }
        }
    }

    /// The current config with the live rotation folded in (for a newly connected client).
    pub fn current_config(&self) -> Option<VideoConfig> {
        let mut c = self.config.lock().unwrap().clone()?;
        c.rotation = self.rotation.load(Ordering::Relaxed);
        Some(c)
    }

    pub fn health(&self) -> serde_json::Value {
        let cfg = self.config.lock().unwrap().clone();
        serde_json::json!({
            "ok": true,
            "platform": self.platform,
            "device": self.device_name,
            "device_id": self.device_id,
            "state": *self.state.lock().unwrap(),
            "width": self.width.load(Ordering::Relaxed),
            "height": self.height.load(Ordering::Relaxed),
            "rotation": self.rotation.load(Ordering::Relaxed),
            "codec": cfg.as_ref().map(|c| c.codec.clone()),
            "mime": cfg.as_ref().map(|c| c.mime.clone()),
            "frames": self.frames.load(Ordering::Relaxed),
            "keyframes": self.keyframes.load(Ordering::Relaxed),
            "bytes": self.bytes.load(Ordering::Relaxed),
            "clients": self.clients.load(Ordering::Relaxed),
            "uptime_ms": self.started.elapsed().as_millis() as u64,
            "error": self.last_error.lock().unwrap().clone(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_press_default_duration() {
        let msg: ControlMsg = serde_json::from_str(r#"{"type":"long_press","x":0.5,"y":0.5}"#)
            .expect("long_press without duration_ms should parse");
        match msg {
            ControlMsg::LongPress { x, y, duration_ms } => {
                assert!((x - 0.5).abs() < 1e-6);
                assert!((y - 0.5).abs() < 1e-6);
                assert_eq!(duration_ms, default_long_press_ms());
                assert_eq!(duration_ms, 650);
            }
            other => panic!("wrong variant: {other:?}"),
        }
    }

    #[test]
    fn long_press_explicit_duration() {
        let msg: ControlMsg =
            serde_json::from_str(r#"{"type":"long_press","x":0.2,"y":0.8,"duration_ms":1200}"#)
                .expect("explicit duration should parse");
        match msg {
            ControlMsg::LongPress { x, y, duration_ms } => {
                assert!((x - 0.2).abs() < 1e-6);
                assert!((y - 0.8).abs() < 1e-6);
                assert_eq!(duration_ms, 1200);
            }
            other => panic!("wrong variant: {other:?}"),
        }
    }
}