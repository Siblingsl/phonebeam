//! Android mirroring session: ADB host protocol + on-device capture service (vendored `zenlink-android`).
//!
//! Mirrors ZenLink's Android pipeline in a thin headless form:
//! `adb devices` → push the pinned capture agent → tunnel → read Annex B packets →
//! convert to decoder records (`avcC`/`hvcC` description + AVCC samples) → publish on the hub.
//! Control messages are capture-agent control socket messages (`zenlink_android::control`).

use std::io::Write as _;
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bytes::Bytes;
use tokio::sync::{mpsc, oneshot};

use zenlink_android::adb::{self, AdbClient};
use zenlink_android::control::{self, Control};
use zenlink_android::devices::{parse_list, DeviceState};
use zenlink_android::mirror::{Mirror, Packet, VideoOptions, CODEC_H264, CODEC_H265};
use zenlink_core::nal::{annexb_to_lengths, avcc_from_annexb, hvcc_from_annexb};

use crate::codec;
use crate::session::{gestures_for, ControlMsg, DeviceEntry, Hub, StreamItem, VideoConfig};

/// The scrcpy server matching the client protocol (same pin as the vendored crate).
const SCRCPY_SERVER: &[u8] =
    include_bytes!("../resources/third_party/scrcpy/scrcpy-server-v5.0.1");

pub struct SessionArgs {
    pub serial: String,
    pub max_size: u32,
    pub bit_rate: u32,
    pub max_fps: u32,
}

pub(crate) fn find_adb() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("ADB") {
        let p = PathBuf::from(p);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            for name in ["adb.exe", "adb"] {
                let c = dir.join(name);
                if c.is_file() {
                    return Some(c);
                }
            }
        }
    }
    [
        std::env::var_os("LOCALAPPDATA")
            .map(|d| PathBuf::from(d).join("Android/Sdk/platform-tools/adb.exe")),
        std::env::var_os("ANDROID_HOME")
            .map(|d| PathBuf::from(d).join("platform-tools/adb.exe")),
    ]
    .into_iter()
    .flatten()
    .find(|p| p.is_file())
}

/// Reuses a running adb server of any version; starts one through the adb binary otherwise.
fn connect_adb(adb: &Path) -> Result<AdbClient, String> {
    let client = AdbClient::default();
    match client.server_version() {
        Ok(_) => Ok(client),
        Err(e) => {
            log::info!(
                "android: adb server not reachable ({e}); starting {}",
                adb.display()
            );
            adb::start_server(adb, adb::DEFAULT_PORT)
                .map_err(|e| format!("cannot start adb server ({}): {e}", adb.display()))?;
            let client = AdbClient::default();
            client
                .server_version()
                .map(|_| client)
                .map_err(|e| format!("adb server still not reachable: {e}"))
        }
    }
}

fn state_name(s: &DeviceState) -> String {
    match s {
        DeviceState::Device => "device".into(),
        DeviceState::Unauthorized => "unauthorized".into(),
        DeviceState::Authorizing => "authorizing".into(),
        DeviceState::Offline => "offline".into(),
        DeviceState::Connecting => "connecting".into(),
        DeviceState::NoPermissions => "no_permissions".into(),
        DeviceState::NotAndroidSystem(x) => format!("not_android:{x}"),
        DeviceState::Other(x) => x.clone(),
    }
}

pub fn list_devices() -> Result<Vec<DeviceEntry>, String> {
    let adb = find_adb()
        .ok_or_else(|| "adb not found: put Android platform-tools on PATH or set ADB".to_string())?;
    let client = connect_adb(&adb)?;
    let text = client.devices_l().map_err(|e| format!("adb devices: {e}"))?;
    Ok(parse_list(&text)
        .into_iter()
        .map(|d| DeviceEntry {
            platform: "android",
            id: d.serial.clone(),
            name: d.model.clone().unwrap_or_else(|| d.serial.clone()).replace('_', " "),
            state: state_name(&d.state),
            connection: Some(if d.connection.is_wireless() { "wifi".into() } else { "usb".into() }),
        })
        .collect())
}

/// Picks the requested (or first authorized) Android device: `(serial, display name)`.
pub fn pick_device(serial: Option<String>) -> Result<(String, String), String> {
    let adb = find_adb()
        .ok_or_else(|| "adb not found: put Android platform-tools on PATH or set ADB".to_string())?;
    let client = connect_adb(&adb)?;
    let text = client.devices_l().map_err(|e| format!("adb devices: {e}"))?;
    let devices = parse_list(&text);
    if devices.is_empty() {
        return Err("no Android device found: connect the phone by USB and enable USB debugging".into());
    }
    let dev = match &serial {
        Some(s) => devices
            .iter()
            .find(|d| d.serial == *s)
            .ok_or_else(|| format!("Android device {s} not found"))?,
        None => devices.iter().find(|d| d.state.is_authorized()).ok_or_else(|| {
            let states: Vec<String> = devices
                .iter()
                .map(|d| format!("{}={}", d.serial, state_name(&d.state)))
                .collect();
            format!(
                "no authorized Android device ({}): unlock the phone and accept the USB debugging prompt",
                states.join(", ")
            )
        })?,
    };
    if !dev.state.is_authorized() {
        return Err(format!(
            "Android device {} is not ready ({}): unlock the phone and accept the USB debugging prompt",
            dev.serial,
            state_name(&dev.state)
        ));
    }
    let name = dev
        .model
        .clone()
        .unwrap_or_else(|| dev.serial.clone())
        .replace('_', " ");
    Ok((dev.serial.clone(), name))
}

/// Starts the blocking Android session thread. `ready` fires once the first decoder config
/// (the first decodable picture) is published; `end` carries the end reason.
pub fn spawn(
    hub: Arc<Hub>,
    input_rx: mpsc::UnboundedReceiver<ControlMsg>,
    args: SessionArgs,
    ready: oneshot::Sender<()>,
    end: oneshot::Sender<String>,
) {
    let _ = std::thread::Builder::new()
        .name("android-session".into())
        .spawn(move || {
            let mut ready_slot = Some(ready);
            let result = run(hub.clone(), input_rx, args, &mut ready_slot);
            let reason = match result {
                Ok(r) => r,
                Err(e) => {
                    log::error!("android session: {e}");
                    hub.publish(StreamItem::Error(e.clone()));
                    format!("error: {e}")
                }
            };
            hub.publish(StreamItem::End(reason.clone()));
            let _ = end.send(reason);
            // `ready_slot` (if still holding the sender) is dropped after the error is published.
            drop(ready_slot);
        });
}

fn run(
    hub: Arc<Hub>,
    input_rx: mpsc::UnboundedReceiver<ControlMsg>,
    args: SessionArgs,
    ready: &mut Option<oneshot::Sender<()>>,
) -> Result<String, String> {
    let adb = find_adb()
        .ok_or_else(|| "adb not found: put Android platform-tools on PATH or set ADB".to_string())?;
    let client = connect_adb(&adb)?;
    let target = adb::Target::Serial(&args.serial);

    let mut opts = VideoOptions::default();
    opts.max_size = args.max_size;
    opts.bit_rate = args.bit_rate;
    opts.max_fps = args.max_fps;
    opts.codec = "h264";
    opts.control = true;
    opts.audio = false;

    let mirror = Mirror::start(&client, &target, SCRCPY_SERVER, &opts)
        .map_err(|e| format!("start Android capture agent: {e}"))?;
    let Mirror {
        video: mut v,
        control,
        session: _session,
        ..
    } = mirror;

    // Low-latency ACKs on both loopback links (ADB video + control sockets).
    zenlink_core::quick_ack(v.inner_ref().get_ref());
    if let Some(c) = &control {
        zenlink_core::quick_ack(c);
    }

    // Read up to the first config packet: no frame before it can be decoded, and the session
    // packets before it carry the capture size.
    let mut width = 0u32;
    let mut height = 0u32;
    loop {
        match v
            .next_packet()
            .map_err(|e| format!("read Android video: {e}"))?
        {
            Packet::Session { width: w, height: h, .. } => {
                width = w;
                height = h;
            }
            Packet::Config(c) => {
                let cfg = make_config(&hub, v.codec, &c, width, height).ok_or_else(|| {
                    format!(
                        "unsupported Android codec id {:#x} or no parameter sets in its config",
                        v.codec
                    )
                })?;
                hub.publish(StreamItem::Config(cfg));
                if let Some(tx) = ready.take() {
                    let _ = tx.send(());
                }
                break;
            }
            Packet::Media { .. } => {}
        }
    }

    let dims = Arc::new((AtomicU32::new(width), AtomicU32::new(height)));
    let ctl = Arc::new(Mutex::new(
        control.ok_or_else(|| "Android capture agent did not open the control socket".to_string())?,
    ));
    {
        let ctl = ctl.clone();
        let dims = dims.clone();
        let input_hub = hub.clone();
        let mut input_rx = input_rx;
        let _ = std::thread::Builder::new()
            .name("android-input".into())
            .spawn(move || {
                while let Some(msg) = input_rx.blocking_recv() {
                    match apply_input(&ctl, &dims, msg) {
                        Ok(()) => input_hub.clear_error(),
                        Err(e) => log::warn!("android input: {e}"),
                    }
                }
            });
    }

    let reason = loop {
        match v.next_packet() {
            Ok(Packet::Session { width: w, height: h, .. }) => {
                if w != width || h != height {
                    width = w;
                    height = h;
                    dims.0.store(w, Ordering::Relaxed);
                    dims.1.store(h, Ordering::Relaxed);
                    hub.publish(StreamItem::Size { width: w, height: h });
                }
            }
            Ok(Packet::Config(c)) => {
                if let Some(cfg) = make_config(&hub, v.codec, &c, width, height) {
                    hub.publish(StreamItem::Config(cfg));
                }
            }
            Ok(Packet::Media { pts, key, data }) => {
                let sample = annexb_to_lengths(&data);
                hub.publish(StreamItem::Frame {
                    key,
                    pts_us: pts,
                    data: Bytes::from(sample),
                });
            }
            Err(e) => break format!("Android video stream ended: {e}"),
        }
    };
    Ok(reason)
}

fn make_config(
    hub: &Hub,
    codec_id: u32,
    config: &[u8],
    width: u32,
    height: u32,
) -> Option<VideoConfig> {
    let (codec_str, mime, description) = match codec_id {
        CODEC_H264 => {
            let desc = avcc_from_annexb(config)?;
            (codec::avc_codec_string(&desc)?, "video/avc", desc)
        }
        CODEC_H265 => {
            let desc = hvcc_from_annexb(config)?;
            (codec::hevc_codec_string(&desc)?, "video/hevc", desc)
        }
        _ => return None,
    };
    Some(VideoConfig {
        platform: "android".into(),
        device: hub.device_name.clone(),
        codec: codec_str,
        mime: mime.into(),
        width,
        height,
        description: codec::b64(&description),
        rotation: 0,
        gestures: gestures_for("android"),
    })
}

/// One two-pointer pinch event before pixel conversion (normalized 0..1 picture coordinates).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct PinchEvent {
    pub action: u8,
    pub pointer: i64,
    pub u: f32,
    pub v: f32,
}

/// Builds the two-finger absolute-coordinate trajectory for a pinch: fingers start opposite each
/// other on a horizontal line through `(cx, cy)` at radius `r1`, then move symmetrically to
/// radius `r2`. Pure geometry so it can be tested without a live control socket.
fn pinch_trajectory(cx: f32, cy: f32, r1: f32, r2: f32, steps: u64) -> Vec<PinchEvent> {
    let cx = cx.clamp(0.0, 1.0);
    let cy = cy.clamp(0.0, 1.0);
    let r1 = r1.clamp(0.0, 0.5);
    let r2 = r2.clamp(0.0, 0.5);
    let steps = steps.max(1);
    let mut out = Vec::with_capacity((2 + 2 * steps as usize + 2) * 2);
    let clamp01 = |t: f32| t.clamp(0.0, 1.0);
    let down_a = PinchEvent { action: control::ACTION_DOWN, pointer: control::POINTER_ID_PINCH_A, u: clamp01(cx + r1), v: clamp01(cy) };
    let down_b = PinchEvent { action: control::ACTION_DOWN, pointer: control::POINTER_ID_PINCH_B, u: clamp01(cx - r1), v: clamp01(cy) };
    out.push(down_a);
    out.push(down_b);
    for i in 1..=steps {
        let t = i as f32 / steps as f32;
        let r = r1 + (r2 - r1) * t;
        out.push(PinchEvent {
            action: control::ACTION_MOVE,
            pointer: control::POINTER_ID_PINCH_A,
            u: clamp01(cx + r),
            v: clamp01(cy),
        });
        out.push(PinchEvent {
            action: control::ACTION_MOVE,
            pointer: control::POINTER_ID_PINCH_B,
            u: clamp01(cx - r),
            v: clamp01(cy),
        });
    }
    out.push(PinchEvent { action: control::ACTION_UP, pointer: control::POINTER_ID_PINCH_A, u: clamp01(cx + r2), v: clamp01(cy) });
    out.push(PinchEvent { action: control::ACTION_UP, pointer: control::POINTER_ID_PINCH_B, u: clamp01(cx - r2), v: cy });
    out
}

fn apply_input(
    ctl: &Arc<Mutex<TcpStream>>,
    dims: &(AtomicU32, AtomicU32),
    msg: ControlMsg,
) -> Result<(), String> {
    let (w, h) = (dims.0.load(Ordering::Relaxed), dims.1.load(Ordering::Relaxed));
    let (w16, h16) = (w.min(0xffff) as u16, h.min(0xffff) as u16);
    let at = |x: f32, y: f32| control::position(x, y, w16, h16);
    let touch = |action: u8, pos: control::Position, pressure: f32| Control::Touch {
        action,
        pointer: control::POINTER_ID_GENERIC_FINGER,
        pos,
        pressure,
        action_button: 0,
        buttons: 0,
    };

    match msg {
        ControlMsg::Tap { x, y } => {
            if w16 == 0 || h16 == 0 {
                return Ok(());
            }
            write_control(
                ctl,
                &[
                    touch(control::ACTION_DOWN, at(x, y), 1.0),
                    touch(control::ACTION_UP, at(x, y), 0.0),
                ],
            )
        }
        ControlMsg::Swipe { x1, y1, x2, y2, duration_ms } => {
            if w16 == 0 || h16 == 0 {
                return Ok(());
            }
            let steps = 12u64;
            let dur = duration_ms.clamp(50, 3000);
            write_control(ctl, &[touch(control::ACTION_DOWN, at(x1, y1), 1.0)])?;
            for i in 1..=steps {
                std::thread::sleep(Duration::from_millis((dur / steps).max(1)));
                let t = i as f32 / steps as f32;
                let (x, y) = (x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
                write_control(ctl, &[touch(control::ACTION_MOVE, at(x, y), 1.0)])?;
            }
            write_control(ctl, &[touch(control::ACTION_UP, at(x2, y2), 0.0)])
        }
        ControlMsg::Key { name } => {
            let lower = name.to_ascii_lowercase();
            let controls: Vec<Control> = match lower.as_str() {
                "back" => vec![
                    Control::BackOrScreenOn { action: control::ACTION_DOWN },
                    Control::BackOrScreenOn { action: control::ACTION_UP },
                ],
                "home" => Control::key_tap(control::keycode::HOME, 0).to_vec(),
                "recents" | "app_switch" | "app-switch" | "switcher" => {
                    Control::key_tap(control::keycode::APP_SWITCH, 0).to_vec()
                }
                "power" | "lock" => Control::key_tap(control::keycode::POWER, 0).to_vec(),
                "volume_up" | "volume-up" | "vol-up" => {
                    Control::key_tap(control::keycode::VOLUME_UP, 0).to_vec()
                }
                "volume_down" | "volume-down" | "vol-down" => {
                    Control::key_tap(control::keycode::VOLUME_DOWN, 0).to_vec()
                }
                "mute" | "volume_mute" | "volume-mute" => Control::key_tap(164, 0).to_vec(),
                "enter" => Control::key_tap(control::keycode::ENTER, 0).to_vec(),
                "delete" | "backspace" => Control::key_tap(control::keycode::DEL, 0).to_vec(),
                "menu" => Control::key_tap(82, 0).to_vec(),
                "notifications" => vec![Control::ExpandNotifications],
                "quick_settings" | "quick-settings" => vec![Control::ExpandSettings],
                "collapse" => vec![Control::CollapsePanels],
                "rotate" | "rotate_device" => vec![Control::RotateDevice],
                other => return Err(format!("unknown Android key {other}")),
            };
            write_control(ctl, &controls)
        }
        ControlMsg::Text { text } => {
            // The capture protocol caps one text message at 300 bytes: split on char boundaries.
            let mut out = Vec::new();
            let mut chunk = String::new();
            for ch in text.chars() {
                if chunk.len() + ch.len_utf8() > control::TEXT_MAX_BYTES {
                    out.push(Control::Text(std::mem::take(&mut chunk)));
                }
                chunk.push(ch);
            }
            if !chunk.is_empty() {
                out.push(Control::Text(chunk));
            }
            write_control(ctl, &out)
        }
        ControlMsg::Scroll { x, y, dx, dy } => {
            if w16 == 0 || h16 == 0 {
                return Ok(());
            }
            write_control(
                ctl,
                &[Control::Scroll {
                    pos: at(x, y),
                    h: dx,
                    v: dy,
                    buttons: 0,
                }],
            )
        }
        ControlMsg::LongPress { x, y, duration_ms } => {
            if w16 == 0 || h16 == 0 {
                return Ok(());
            }
            let dur = duration_ms.clamp(300, 3000);
            write_control(ctl, &[touch(control::ACTION_DOWN, at(x, y), 1.0)])?;
            std::thread::sleep(Duration::from_millis(dur));
            write_control(ctl, &[touch(control::ACTION_UP, at(x, y), 0.0)])
        }
        ControlMsg::Pinch { cx, cy, r1, r2, duration_ms } => {
            if w16 == 0 || h16 == 0 {
                return Ok(());
            }
            let steps = 12u64;
            let dur = duration_ms.clamp(100, 2000);
            let events = pinch_trajectory(cx, cy, r1, r2, steps);
            let mut controls: Vec<Control> = events
                .iter()
                .map(|e| Control::Touch {
                    action: e.action,
                    pointer: e.pointer,
                    pos: control::position(e.u, e.v, w16, h16),
                    pressure: if e.action == control::ACTION_UP { 0.0 } else { 1.0 },
                    action_button: 0,
                    buttons: 0,
                })
                .collect();
            // DOWN pair, then one MOVE pair per step, then UP pair.
            let down: Vec<Control> = controls.drain(..2).collect();
            write_control(ctl, &down)?;
            for _ in 0..steps {
                std::thread::sleep(Duration::from_millis((dur / steps).max(1)));
                let batch: Vec<Control> = controls.drain(..2).collect();
                write_control(ctl, &batch)?;
            }
            let up: Vec<Control> = controls.drain(..2).collect();
            write_control(ctl, &up)
        }
        ControlMsg::Keyframe => write_control(ctl, &[Control::ResetVideo]),
        ControlMsg::Ping => Ok(()),
    }
}

fn write_control(ctl: &Arc<Mutex<TcpStream>>, msgs: &[Control]) -> Result<(), String> {
    if msgs.is_empty() {
        return Ok(());
    }
    let mut buf = Vec::with_capacity(msgs.len() * 24);
    for m in msgs {
        buf.extend_from_slice(&m.encode());
    }
    let mut s = ctl.lock().map_err(|_| "control lock poisoned".to_string())?;
    s.write_all(&buf)
        .map_err(|e| format!("control socket write: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pointers(events: &[PinchEvent], action: u8) -> Vec<i64> {
        events
            .iter()
            .filter(|e| e.action == action)
            .map(|e| e.pointer)
            .collect()
    }

    #[test]
    fn pinch_trajectory_has_two_pointers_down_move_up() {
        let events = pinch_trajectory(0.5, 0.5, 0.3, 0.15, 12);
        // Exactly two DOWN, two UP, and two MOVE events per step.
        assert_eq!(pointers(&events, control::ACTION_DOWN), vec![0, 1]);
        assert_eq!(pointers(&events, control::ACTION_UP), vec![0, 1]);
        let moves = pointers(&events, control::ACTION_MOVE);
        assert_eq!(moves.len(), 24);
        assert!(moves.chunks(2).all(|pair| pair == [0, 1]));

        // Both fingers stay on the horizontal line through the centre, symmetric about it.
        for e in &events {
            assert!((e.v - 0.5).abs() < 1e-6);
            assert!(e.u >= 0.0 && e.u <= 1.0);
        }
    }

    #[test]
    fn pinch_trajectory_contracts_or_expands() {
        // r1 > r2: fingers move inward (contract).
        let contract = pinch_trajectory(0.5, 0.5, 0.3, 0.1, 12);
        let first_a = contract[0].u;
        let last_a = contract[contract.len() - 2].u;
        assert!(last_a < first_a, "inner finger should move toward centre");

        // r1 < r2: fingers move outward (expand).
        let expand = pinch_trajectory(0.5, 0.5, 0.1, 0.3, 12);
        let first_a = expand[0].u;
        let last_a = expand[expand.len() - 2].u;
        assert!(last_a > first_a, "outer finger should move away from centre");
    }

    #[test]
    fn pinch_events_encode_two_pointer_ids() {
        let events = pinch_trajectory(0.5, 0.5, 0.3, 0.15, 2);
        let controls: Vec<Control> = events
            .iter()
            .map(|e| Control::Touch {
                action: e.action,
                pointer: e.pointer,
                pos: control::position(e.u, e.v, 1080, 1920),
                pressure: 1.0,
                action_button: 0,
                buttons: 0,
            })
            .collect();
        let buf: Vec<u8> = controls.iter().flat_map(|c| c.encode()).collect();
        // Pointer id is the 8-byte BE field at offset 2 of each touch message.
        let mut saw_a = false;
        let mut saw_b = false;
        for chunk in buf.chunks(32) {
            if chunk[0] != control::TYPE_INJECT_TOUCH_EVENT {
                continue;
            }
            let id = i64::from_be_bytes(chunk[2..10].try_into().unwrap());
            if id == control::POINTER_ID_PINCH_A {
                saw_a = true;
            }
            if id == control::POINTER_ID_PINCH_B {
                saw_b = true;
            }
        }
        assert!(saw_a && saw_b, "encoded touch stream must carry both pinch pointer ids");
    }

    #[test]
    fn pinch_coordinates_clamp_to_picture() {
        let events = pinch_trajectory(1.5, -0.2, 0.9, 0.9, 4);
        for e in &events {
            assert!(e.u >= 0.0 && e.u <= 1.0);
            assert!(e.v >= 0.0 && e.v <= 1.0);
        }
    }
}