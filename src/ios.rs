//! iOS mirroring session: CoreDevice DisplayService (HEVC) + CoreDevice HID (vendored
//! `zenlink-apple`, the "Apple Driver" path of ZenLink).
//!
//! Limits inherited from ZenLink 2.5.x: iOS 17.4+ with Developer Mode (DDI is downloaded and
//! mounted automatically, like ZenLink does), iOS 27+ is the native path this crate was tested
//! on. iOS 17–26 would need the AirPlay hybrid (not wired into this thin wrapper).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use bytes::Bytes;
use tokio::sync::{mpsc, oneshot};

use zenlink_apple::hid::{Cmd, Hid};
use zenlink_apple::{link, mirror, watch};
use zenlink_core::nal::{hvcc_from_annexb, split_annexb};

use crate::codec;
use crate::session::{gestures_for, ControlMsg, DeviceEntry, Hub, StreamItem, VideoConfig};

pub struct SessionArgs {
    pub udid: String,
}

pub fn list_devices() -> Result<Vec<DeviceEntry>, String> {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| format!("runtime: {e}"))?;
    rt.block_on(async {
        let devs = tokio::time::timeout(Duration::from_secs(4), link::usb_devices())
            .await
            .map_err(|_| "usbmuxd timed out — is Apple Mobile Device Service running?".to_string())??;
        Ok(devs
            .into_iter()
            .map(|(udid, paired)| DeviceEntry {
                platform: "ios",
                id: udid.clone(),
                name: udid,
                state: if paired { "usb".into() } else { "unpaired".into() },
                connection: Some("usb".into()),
            })
            .collect())
    })
}

/// Picks the requested (or first paired) iOS device: `(udid, display name)`.
pub async fn pick_device(serial: Option<String>) -> Result<(String, String), String> {
    let devs = tokio::time::timeout(Duration::from_secs(5), link::usb_devices())
        .await
        .map_err(|_| "usbmuxd timed out — is Apple Mobile Device Service running?".to_string())??;
    if devs.is_empty() {
        return Err("no iOS device found on USB".into());
    }
    let chosen = match &serial {
        Some(s) => devs.iter().find(|(u, _)| u == s).cloned(),
        None => devs
            .iter()
            .find(|(_, paired)| *paired)
            .cloned()
            .or_else(|| devs.first().cloned()),
    };
    let (udid, paired) = chosen.ok_or_else(|| match &serial {
        Some(s) => format!("iOS device {s} not found on USB"),
        None => "no iOS device found on USB".to_string(),
    })?;
    let name = match tokio::time::timeout(Duration::from_secs(4), link::info(&udid)).await {
        Ok(Ok(i)) => {
            let n = if i.name.is_empty() { i.product_type } else { i.name };
            format!("{n} (iOS {})", i.version)
        }
        _ => {
            if paired {
                udid.clone()
            } else {
                format!("{udid} (unpaired: trust this computer)")
            }
        }
    };
    Ok((udid, name))
}

/// Starts the iOS session thread (its own current-thread runtime, idevice futures are not Send).
pub fn spawn(
    hub: Arc<Hub>,
    input_rx: mpsc::UnboundedReceiver<ControlMsg>,
    args: SessionArgs,
    ready: oneshot::Sender<()>,
    end: oneshot::Sender<String>,
) {
    let _ = std::thread::Builder::new()
        .name("ios-session".into())
        .spawn(move || {
            let rt = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
                Ok(rt) => rt,
                Err(e) => {
                    let msg = format!("ios runtime: {e}");
                    hub.publish(StreamItem::Error(msg.clone()));
                    hub.publish(StreamItem::End(msg.clone()));
                    let _ = end.send(msg);
                    return;
                }
            };
            let mut ready_slot = Some(ready);
            let result = rt.block_on(run(hub.clone(), input_rx, args, &mut ready_slot));
            let reason = match result {
                Ok(r) => r,
                Err(e) => {
                    log::error!("ios session: {e}");
                    hub.publish(StreamItem::Error(e.clone()));
                    format!("error: {e}")
                }
            };
            hub.publish(StreamItem::End(reason.clone()));
            let _ = end.send(reason);
            drop(ready_slot);
        });
}

async fn run(
    hub: Arc<Hub>,
    mut input_rx: mpsc::UnboundedReceiver<ControlMsg>,
    args: SessionArgs,
    ready: &mut Option<oneshot::Sender<()>>,
) -> Result<String, String> {
    let udid = args.udid;
    hub.publish(StreamItem::Status {
        state: "connecting",
        detail: "connecting to the iOS device".into(),
    });
    let mut l = link::Link::usb(&udid)
        .await
        .map_err(|e| format!("connect iOS device {udid}: {e}"))?;
    let info = l.info().await.unwrap_or_default();
    let version = info.version.clone();
    if version.is_empty() {
        log::warn!("ios: could not read the iOS version");
    }
    if !l.display_offered() {
        hub.publish(StreamItem::Status {
            state: "preparing",
            detail: "mounting Developer Disk Image".into(),
        });
        match tokio::time::timeout(
            Duration::from_secs(120),
            l.ensure_ddi(&version, |note| log::info!("ios: {note}")),
        )
        .await
        {
            Ok(r) => r.map_err(|e| format!("Developer Disk Image: {e}"))?,
            Err(_) => {
                return Err("Developer Disk Image: timed out after 120s (keep the iPhone unlocked and on the home screen, then retry; if it still fails reboot the phone and unlock it first)".into())
            }
        }
    }
    let screen = l.screen().await; // portrait pixels
    let ipad = info.device_class.eq_ignore_ascii_case("iPad")
        || info.product_type.starts_with("iPad");
    let mut hid = Hid::new(l.adapter.clone(), l.rsd.clone(), ipad);
    let key = Arc::new(AtomicBool::new(true));

    // Orientation poller (SpringBoard) — keeps the page upright.
    let rot_hub = hub.clone();
    let orientation = watch::orientation(l.adapter.clone(), l.rsd.clone(), move |deg| {
        rot_hub.publish(StreamItem::Rotation(deg));
    });
    tokio::pin!(orientation);

    // HID input, in the same select loop (idevice futures stay on this thread).
    let input_hub = hub.clone();
    let input_key = key.clone();
    let input_fut = async move {
        while let Some(msg) = input_rx.recv().await {
            match ios_input(&input_hub, &mut hid, &input_key, msg).await {
                Ok(()) => input_hub.clear_error(),
                Err(e) => input_hub.publish(StreamItem::Error(e)),
            }
        }
    };
    tokio::pin!(input_fut);

    // DisplayService stream → hvcC config + length-prefixed HEVC samples.
    let video_hub = hub.clone();
    let frame_key = key.clone();
    let mut ready_slot = ready.take();
    let video_fut = async move {
        let stream_key = frame_key.clone();
        let mut last_desc: Vec<u8> = Vec::new();
        let mut pts: u64 = 0;
        mirror::stream(
            &mut l,
            &stream_key,
            false,
            move |au| {
                let mut sample = Vec::with_capacity(au.len());
                let mut is_key = false;
                let mut has_param_sets = false;
                for n in split_annexb(&au).into_iter().filter(|n| n.len() > 2) {
                    let t = (n[0] >> 1) & 0x3f;
                    if (32..=34).contains(&t) {
                        has_param_sets = true;
                        continue; // VPS/SPS/PPS live in the hvcC description
                    }
                    is_key |= (16..=21).contains(&t);
                    sample.extend_from_slice(&(n.len() as u32).to_be_bytes());
                    sample.extend_from_slice(n);
                }
                if sample.is_empty() {
                    return true;
                }
                // hvcC only changes when parameter sets ride along (keyframes / stream start),
                // so skip re-parsing it on ordinary delta frames.
                if has_param_sets || last_desc.is_empty() {
                    if let Some(desc) = hvcc_from_annexb(&au) {
                        if desc != last_desc {
                            if let Some(codec_str) = codec::hevc_codec_string(&desc) {
                                let (w, h) = screen.unwrap_or((0, 0));
                                last_desc = desc.clone();
                                let cfg = VideoConfig {
                                    platform: "ios".into(),
                                    device: video_hub.device_name.clone(),
                                    codec: codec_str,
                                    mime: "video/hevc".into(),
                                    width: w,
                                    height: h,
                                    description: codec::b64(&desc),
                                    rotation: video_hub.rotation.load(Ordering::Relaxed),
                                    gestures: gestures_for("ios"),
                                };
                                video_hub.publish(StreamItem::Config(cfg));
                                if let Some(tx) = ready_slot.take() {
                                    let _ = tx.send(());
                                }
                            }
                        }
                    }
                }
                if is_key {
                    frame_key.store(false, Ordering::Relaxed);
                }
                let this = pts;
                pts = pts.saturating_add(16_667);
                video_hub.publish(StreamItem::Frame {
                    key: is_key,
                    pts_us: this,
                    data: Bytes::from(sample),
                });
                true
            },
            |_| {},
        )
        .await
    };
    tokio::pin!(video_fut);

    tokio::select! {
        r = &mut video_fut => match r {
            Ok(()) => Ok("iOS screen stream ended".to_string()),
            Err(e) => Err(format!("iOS screen stream: {e}")),
        },
        _ = &mut orientation => Ok("iOS orientation watcher ended".to_string()),
        _ = &mut input_fut => Ok("input channel closed".to_string()),
    }
}

/// Undo the display rotation: page point (as shown) → picture point (frame orientation).
fn inv_rotate(x: f32, y: f32, rotation: u32) -> (f32, f32) {
    let (x, y) = (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0));
    match rotation % 360 {
        90 => (y, 1.0 - x),
        180 => (1.0 - x, 1.0 - y),
        270 => (1.0 - y, x),
        _ => (x, y),
    }
}

/// 0..1 → the 0..65535 range CoreDevice HID touch expects.
fn hid_point(u: f32, v: f32) -> (u16, u16) {
    (
        (u.clamp(0.0, 1.0) * 65535.0) as u16,
        (v.clamp(0.0, 1.0) * 65535.0) as u16,
    )
}

/// Drags one finger from (x1,y1) to (x2,y2) in screen-normalised coordinates.
async fn swipe_hid(
    hid: &mut Hid,
    rotation: u32,
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    duration_ms: u64,
) -> Result<(), String> {
    let (u1, v1) = inv_rotate(x1, y1, rotation);
    let (u2, v2) = inv_rotate(x2, y2, rotation);
    let steps = 12u64;
    let dur = duration_ms.clamp(50, 3000);
    let (px, py) = hid_point(u1, v1);
    hid.run(Cmd::Touch { contact: true, x: px, y: py }).await?;
    for i in 1..=steps {
        tokio::time::sleep(Duration::from_millis((dur / steps).max(1))).await;
        let t = i as f32 / steps as f32;
        let (px, py) = hid_point(u1 + (u2 - u1) * t, v1 + (v2 - v1) * t);
        hid.run(Cmd::Touch { contact: true, x: px, y: py }).await?;
    }
    let (px, py) = hid_point(u2, v2);
    hid.run(Cmd::Touch { contact: false, x: px, y: py }).await?;
    Ok(())
}

async fn ios_input(
    hub: &Hub,
    hid: &mut Hid,
    key: &Arc<AtomicBool>,
    msg: ControlMsg,
) -> Result<(), String> {
    let rotation = hub.rotation.load(Ordering::Relaxed);
    match msg {
        ControlMsg::Tap { x, y } => {
            let (u, v) = inv_rotate(x, y, rotation);
            let (px, py) = hid_point(u, v);
            hid.run(Cmd::Touch { contact: true, x: px, y: py }).await?;
            tokio::time::sleep(Duration::from_millis(40)).await;
            hid.run(Cmd::Touch { contact: false, x: px, y: py }).await?;
            Ok(())
        }
        ControlMsg::Swipe { x1, y1, x2, y2, duration_ms } => {
            swipe_hid(hid, rotation, x1, y1, x2, y2, duration_ms).await
        }
        ControlMsg::Key { name } => {
            let n = name.to_ascii_lowercase();
            match n.as_str() {
                "home" => hid.run(Cmd::Button("home")).await.map(|_| ()),
                // iOS has no back button: the left-edge swipe is the system back gesture.
                "back" => swipe_hid(hid, rotation, 0.004, 0.5, 0.6, 0.5, 200).await,
                // Double-press home opens the app switcher.
                "recents" | "app_switch" | "app-switch" | "switcher" => {
                    hid.run(Cmd::Button("home")).await?;
                    tokio::time::sleep(Duration::from_millis(80)).await;
                    hid.run(Cmd::Button("home")).await.map(|_| ())
                }
                "power" | "lock" => hid.run(Cmd::Button("lock")).await.map(|_| ()),
                "volume_up" | "volume-up" | "vol-up" => {
                    hid.run(Cmd::Button("volume-up")).await.map(|_| ())
                }
                "volume_down" | "volume-down" | "vol-down" => {
                    hid.run(Cmd::Button("volume-down")).await.map(|_| ())
                }
                "keyboard" | "toggle_keyboard" | "toggle-keyboard" => {
                    hid.run(Cmd::Action {
                        name: "toggle-keyboard".into(),
                        text: String::new(),
                    })
                    .await
                    .map(|_| ())
                }
                "copy" | "paste" | "cut" | "select_all" | "select-all" | "undo" => {
                    let action = n.replace('_', "-");
                    hid.run(Cmd::Action { name: action, text: String::new() })
                        .await
                        .map(|_| ())
                }
                "wake" => {
                    hid.run(Cmd::Action { name: "wake".into(), text: String::new() })
                        .await
                        .map(|_| ())
                }
                "enter" => {
                    hid.run(Cmd::Keys(vec![0x28])).await?;
                    hid.run(Cmd::Keys(vec![])).await.map(|_| ())
                }
                "delete" | "backspace" => {
                    hid.run(Cmd::Keys(vec![0x2A])).await?;
                    hid.run(Cmd::Keys(vec![])).await.map(|_| ())
                }
                other => {
                    log::debug!("ios: key {other} not mapped, ignored");
                    Ok(())
                }
            }
        }
        // Text is typed through the HID keyboard (US layout), like ZenLink's "paste-pc".
        ControlMsg::Text { text } => {
            hid.run(Cmd::Action { name: "paste-pc".into(), text }).await.map(|_| ())
        }
        // No wheel in CoreDevice HID: a wheel notch becomes a short vertical finger swipe.
        ControlMsg::Scroll { x, y, dx, dy } => {
            let (sx, sy) = (dx.clamp(-1.0, 1.0), dy.clamp(-1.0, 1.0));
            if sx == 0.0 && sy == 0.0 {
                return Ok(());
            }
            let x1 = (x - sx * 0.15).clamp(0.0, 1.0);
            let y1 = (y - sy * 0.15).clamp(0.0, 1.0);
            let x2 = (x + sx * 0.15).clamp(0.0, 1.0);
            let y2 = (y + sy * 0.15).clamp(0.0, 1.0);
            swipe_hid(hid, rotation, x1, y1, x2, y2, 240).await
        }
        ControlMsg::LongPress { x, y, duration_ms } => {
            let (u, v) = inv_rotate(x, y, rotation);
            let (px, py) = hid_point(u, v);
            let dur = duration_ms.clamp(300, 3000);
            hid.run(Cmd::Touch { contact: true, x: px, y: py }).await?;
            tokio::time::sleep(Duration::from_millis(dur)).await;
            hid.run(Cmd::Touch { contact: false, x: px, y: py }).await?;
            Ok(())
        }
        // CoreDevice HID is single-contact: two-pointer pinch has no channel here. The error is
        // published on the hub's error stream so the frontend can surface it instead of a silent
        // no-op.
        ControlMsg::Pinch { .. } => Err("pinch unsupported on iOS: CoreDevice HID is single-contact".to_string()),
        ControlMsg::Keyframe => {
            key.store(true, Ordering::Relaxed);
            Ok(())
        }
        ControlMsg::Ping => Ok(()),
    }
}