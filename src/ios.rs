//! iOS mirroring session: CoreDevice DisplayService (HEVC) + CoreDevice HID (vendored
//! `zenlink-apple`, the "Apple Driver" path of ZenLink).
//!
//! Limits inherited from ZenLink 2.5.x: iOS 17.4+ with Developer Mode (DDI is downloaded and
//! mounted automatically, like ZenLink does), iOS 27+ is the native path this crate was tested
//! on. iOS 17–26 would need the AirPlay hybrid (not wired into this thin wrapper).
//!
//! The session is a reconnect loop: once the first picture has been configured, a broken stream
//! (the device locked, another tool grabbed the same iPhone, the tunnel dropped) does not end
//! the session. The HTTP/WS server keeps running, input stays queued, and the loop dials a new
//! link with exponential backoff (1 s → 2 s → 4 s → 5 s cap) until the picture comes back.
//! Only a closed input channel (the process is going away) or a failure of the very first
//! attempt (before any picture) ends the session with `End`.

use std::cell::Cell;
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

/// Outcome of one connection + streaming attempt (`attempt`).
#[derive(Debug)]
enum AttemptOutcome {
    /// The input channel closed (every sender is gone: the process is shutting down).
    Closed(String),
    /// The attempt produced no usable stream. `error` says why; `published` is true when this
    /// attempt got as far as publishing a picture `Config` (the stream was healthy for a while).
    Failed { error: String, published: bool },
}

/// Backoff between reconnect attempts, in milliseconds: 1 s → 2 s → 4 s → 5 s (cap).
const RETRY_DELAYS_MS: [u64; 4] = [1000, 2000, 4000, 5000];

/// Backoff delay before retry number `failures` (0-based); capped at the last entry.
fn retry_delay(failures: u32) -> Duration {
    let idx = (failures as usize).min(RETRY_DELAYS_MS.len() - 1);
    Duration::from_millis(RETRY_DELAYS_MS[idx])
}

/// What the session loop does after an attempt returned.
#[derive(Debug, PartialEq)]
enum NextStep {
    /// Finish the session with this reason (`End` is sent by the caller of `run`).
    End(String),
    /// Give up: the very first attempt failed before any picture was ever configured.
    Fatal(String),
    /// Publish `status reconnecting` with `detail`, wait `delay` and try again.
    Retry { delay: Duration, detail: String },
}

/// Session-level reconnect policy: whether the session ever produced a picture, and how many
/// retries failed in a row (drives the exponential backoff).
#[derive(Debug, Default)]
struct ReconnectPolicy {
    ever_ready: bool,
    failures: u32,
}

impl ReconnectPolicy {
    fn on_outcome(&mut self, outcome: AttemptOutcome) -> NextStep {
        match outcome {
            AttemptOutcome::Closed(reason) => NextStep::End(reason),
            AttemptOutcome::Failed { error, published } => {
                if published {
                    // A stream that actually came up resets the backoff for the next break.
                    self.ever_ready = true;
                    self.failures = 0;
                }
                if !self.ever_ready {
                    // Nothing was ever shown: behave like before (CLI exits with the error).
                    return NextStep::Fatal(error);
                }
                let delay = retry_delay(self.failures);
                let attempt = self.failures + 1;
                self.failures = self.failures.saturating_add(1);
                NextStep::Retry {
                    delay,
                    detail: reconnect_detail(&error, delay, attempt),
                }
            }
        }
    }
}

/// Status detail shown while the session waits for the iPhone to come back.
fn reconnect_detail(error: &str, delay: Duration, attempt: u32) -> String {
    format!(
        "stream interrupted ({error}); keep the iPhone unlocked and awake on the Home Screen, close any other screen-mirroring app using the same device, then wait — retrying in {:.0}s (attempt {attempt})",
        delay.as_secs_f32()
    )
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
    let mut policy = ReconnectPolicy::default();
    loop {
        // `input_rx` is only borrowed for the duration of one attempt: messages that arrive
        // while the stream is down stay queued in it and are handled after the reconnect.
        let outcome = attempt(&hub, &mut input_rx, &udid, ready).await;
        match policy.on_outcome(outcome) {
            NextStep::End(reason) => return Ok(reason),
            NextStep::Fatal(error) => return Err(error),
            NextStep::Retry { delay, detail } => {
                log::warn!("ios session: {detail}");
                hub.publish(StreamItem::Status {
                    state: "reconnecting",
                    detail,
                });
                tokio::time::sleep(delay).await;
            }
        }
    }
}

/// One connection + streaming attempt.
///
/// Dials a fresh CoreDevice link, makes sure the display service is available, recreates the
/// HID object, the orientation watcher and the screen stream, and runs them until the stream
/// breaks, the orientation watcher ends or the input channel closes. Everything created here is
/// owned by this function and dropped when it returns (the link/tunnel, the HID services, the
/// watcher future and the stream future), so retries never pile up old connections or tasks.
async fn attempt(
    hub: &Arc<Hub>,
    input_rx: &mut mpsc::UnboundedReceiver<ControlMsg>,
    udid: &str,
    ready: &mut Option<oneshot::Sender<()>>,
) -> AttemptOutcome {
    let failed = |error: String| AttemptOutcome::Failed { error, published: false };

    // A dead tunnel / CoreDevice session cannot be reused: every attempt dials a new link.
    let mut l = match tokio::time::timeout(Duration::from_secs(15), link::Link::usb(udid)).await {
        Ok(Ok(l)) => l,
        Ok(Err(e)) => return failed(format!("connect iOS device {udid}: {e}")),
        Err(_) => return failed(format!("connect iOS device {udid}: timed out after 15s")),
    };
    let info = l.info().await.unwrap_or_default();
    let version = info.version.clone();
    if version.is_empty() {
        log::warn!("ios: could not read the iOS version");
    }
    let ipad = info.device_class.eq_ignore_ascii_case("iPad")
        || info.product_type.starts_with("iPad");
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
            Ok(Ok(())) => {}
            Ok(Err(e)) => return failed(format!("Developer Disk Image: {e}")),
            Err(_) => {
                return failed("Developer Disk Image: timed out after 120s (keep the iPhone unlocked and on the home screen, then retry; if it still fails reboot the phone and unlock it first)".into())
            }
        }
    }
    let screen = l.screen().await; // portrait pixels
    let mut hid = Hid::new(l.adapter.clone(), l.rsd.clone(), ipad);
    let key = Arc::new(AtomicBool::new(true));
    // Set once this attempt published a picture config (i.e. the stream really came up).
    let published = Cell::new(false);

    // Orientation poller (SpringBoard) — keeps the page upright. Dropping this future cancels
    // it; the next attempt starts a fresh watcher on the new link.
    let rot_hub = hub.clone();
    let orientation = watch::orientation(l.adapter.clone(), l.rsd.clone(), move |deg| {
        rot_hub.publish(StreamItem::Rotation(deg));
    });
    tokio::pin!(orientation);

    // HID input, in the same select loop (idevice futures stay on this thread). The channel is
    // borrowed, never taken: a cancelled attempt just drops this future, and the next attempt
    // resumes reading the same receiver.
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

    // DisplayService stream → hvcC config + length-prefixed HEVC samples. `last_desc` is local
    // to the attempt, so the first parameter sets of a new stream always publish a fresh
    // Config (new frameGeneration for the page); `ready` is fired at most once, on the first
    // picture of the session.
    let video_hub = hub.clone();
    let frame_key = key.clone();
    let published_ref = &published;
    let ready_slot = &mut *ready;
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
                                published_ref.set(true);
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

    enum Raw {
        Video(Result<(), String>),
        Orientation,
        InputClosed,
    }
    let raw = tokio::select! {
        r = &mut video_fut => Raw::Video(r),
        _ = &mut orientation => Raw::Orientation,
        _ = &mut input_fut => Raw::InputClosed,
    };
    let configured = published.get();
    match raw {
        Raw::Video(Ok(())) => AttemptOutcome::Failed {
            error: "iOS screen stream ended".into(),
            published: configured,
        },
        Raw::Video(Err(e)) => AttemptOutcome::Failed {
            error: format!("iOS screen stream: {e}"),
            published: configured,
        },
        Raw::Orientation => AttemptOutcome::Failed {
            error: "iOS orientation watcher ended".into(),
            published: configured,
        },
        Raw::InputClosed => AttemptOutcome::Closed("input channel closed".into()),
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::Hub;

    fn failed(published: bool) -> AttemptOutcome {
        AttemptOutcome::Failed {
            error: "iOS screen stream: the device stopped sending the screen".into(),
            published,
        }
    }

    fn retry_delay_of(step: NextStep) -> Duration {
        match step {
            NextStep::Retry { delay, .. } => delay,
            other => panic!("expected Retry, got {other:?}"),
        }
    }

    #[test]
    fn retry_delay_backs_off_and_caps_at_five_seconds() {
        let ms: Vec<u128> = (0..7).map(|i| retry_delay(i).as_millis()).collect();
        assert_eq!(ms, vec![1000, 2000, 4000, 5000, 5000, 5000, 5000]);
    }

    
    #[test]
    fn first_failure_before_any_picture_is_fatal_and_not_retried() {
        let mut p = ReconnectPolicy::default();
        match p.on_outcome(failed(false)) {
            NextStep::Fatal(e) => assert!(e.contains("the device stopped sending the screen")),
            other => panic!("expected Fatal, got {other:?}"),
        }
        assert_eq!(p.failures, 0, "a fatal first failure must not schedule retries");
        assert!(!p.ever_ready);
    }

    #[test]
    fn stream_failure_after_a_picture_retries_with_exponential_backoff() {
        let mut p = ReconnectPolicy::default();
        let steps: Vec<NextStep> = vec![
            p.on_outcome(failed(true)),  // healthy stream broke → 1 s
            p.on_outcome(failed(false)), // retry failed → 2 s
            p.on_outcome(failed(false)), // → 4 s
            p.on_outcome(failed(false)), // → 5 s
            p.on_outcome(failed(false)), // capped at 5 s
            p.on_outcome(failed(false)), // still 5 s
        ];
        let delays: Vec<u128> = steps.iter().map(|s| match s {
            NextStep::Retry { delay, .. } => delay.as_millis(),
            other => panic!("expected Retry, got {other:?}"),
        }).collect();
        assert_eq!(delays, vec![1000, 2000, 4000, 5000, 5000, 5000]);
        // every retry publishes a detail naming the cause and what to check on the iPhone
        match &steps[0] {
            NextStep::Retry { detail, .. } => {
                assert!(detail.contains("unlocked"), "detail: {detail}");
                assert!(detail.contains("awake"), "detail: {detail}");
                assert!(detail.contains("other screen-mirroring app"), "detail: {detail}");
                assert!(detail.contains("stopped sending the screen"), "detail: {detail}");
                assert!(detail.contains("retrying in 1s (attempt 1)"), "detail: {detail}");
            }
            other => panic!("expected Retry, got {other:?}"),
        }
        match &steps[4] {
            NextStep::Retry { detail, .. } => assert!(detail.contains("retrying in 5s (attempt 5)"), "detail: {detail}"),
            other => panic!("expected Retry, got {other:?}"),
        }
    }

    #[test]
    fn a_recovered_stream_resets_the_backoff() {
        let mut p = ReconnectPolicy::default();
        assert_eq!(retry_delay_of(p.on_outcome(failed(true))), Duration::from_secs(1));
        assert_eq!(retry_delay_of(p.on_outcome(failed(false))), Duration::from_secs(2));
        // A later attempt publishes its Config (stream came up) and then breaks again: 1 s again.
        assert_eq!(retry_delay_of(p.on_outcome(failed(true))), Duration::from_secs(1));
        assert_eq!(retry_delay_of(p.on_outcome(failed(false))), Duration::from_secs(2));
    }

    #[test]
    fn closed_input_ends_the_session_instead_of_retrying() {
        let mut p = ReconnectPolicy::default();
        let _ = p.on_outcome(failed(true));
        match p.on_outcome(AttemptOutcome::Closed("input channel closed".into())) {
            NextStep::End(reason) => assert_eq!(reason, "input channel closed"),
            other => panic!("expected End, got {other:?}"),
        }
        // a closed input channel is final even when the session never produced a picture
        let mut q = ReconnectPolicy::default();
        match q.on_outcome(AttemptOutcome::Closed("input channel closed".into())) {
            NextStep::End(reason) => assert_eq!(reason, "input channel closed"),
            other => panic!("expected End, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn a_failed_attempt_keeps_the_input_receiver_and_queued_commands() {
        // Mirrors one session loop iteration: the attempt's input future borrows `input_rx`,
        // consumes what is queued, and is dropped when the stream breaks; the receiver stays
        // alive across the backoff, so commands sent meanwhile are delivered after reconnect.
        let (hub, mut input_rx) = Hub::new("ios", "00008110-test", "iPhone (test)");
        let mut policy = ReconnectPolicy::default();
        hub.input_tx.send(ControlMsg::Keyframe).unwrap();

        {
            let handled = Cell::new(0usize);
            let attempt_input = async {
                while let Some(_msg) = input_rx.recv().await {
                    // Stand-in for an `ios_input` call that hangs on HID when the tunnel dies.
                    tokio::time::sleep(Duration::from_millis(20)).await;
                    handled.set(handled.get() + 1);
                }
            };
            let attempt_stream = async {
                tokio::time::sleep(Duration::from_millis(5)).await;
                Result::<(), String>::Err("the device stopped sending the screen".into())
            };
            tokio::pin!(attempt_input);
            let mut attempt_stream = Box::pin(attempt_stream);
            tokio::select! {
                _ = &mut attempt_stream => {}
                _ = &mut attempt_input => panic!("input channel must not end while senders are alive"),
            }
            assert!(handled.get() <= 1, "the failed attempt cannot consume more than it had time for");
        }

        // Backoff wait: the stream is down, nothing polls the receiver, commands still arrive.
        let step = policy.on_outcome(failed(true));
        let NextStep::Retry { delay, .. } = step else { panic!("expected Retry") };
        assert_eq!(delay, Duration::from_secs(1));
        hub.input_tx.send(ControlMsg::Tap { x: 0.25, y: 0.75 }).unwrap();
        hub.input_tx.send(ControlMsg::Ping).unwrap();

        // The next attempt's input loop picks up everything that is still queued.
        let mut rest = Vec::new();
        while let Ok(msg) = input_rx.try_recv() {
            rest.push(msg);
        }
        let keyframe_consumed = !rest.iter().any(|m| matches!(m, ControlMsg::Keyframe));
        assert!(keyframe_consumed, "the Keyframe queued before the break was already handled");
        assert_eq!(rest.len(), 2, "both commands sent during the backoff are still queued");
        assert!(matches!(rest[0], ControlMsg::Tap { .. }));
        assert!(matches!(rest[1], ControlMsg::Ping));

        // Dropping every sender closes the channel, which is what ends an attempt with Closed.
        drop(hub);
        assert!(input_rx.recv().await.is_none());
    }
}