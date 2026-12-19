//! Win32 integration for the standalone window (`--window`).
//!
//! The window is normally a native, frameless WebView2 window created in `desktop.rs`
//! (`tao` + `wry`, `decorations(false)`), so no OS caption is ever drawn. When the WebView2
//! runtime is unavailable the process falls back to a Chromium `--app` window and we take over
//! its frame from outside. Either way this module owns the Win32 behaviour:
//!
//! * strip `WS_CAPTION` / `WS_THICKFRAME` / `WS_BORDER` and switch to `WS_POPUP`, so no title
//!   bar or system buttons are drawn and the page owns the whole window;
//! * tell DWM not to round the corners, to draw no border colour and to extend no frame, so the
//!   client area is the whole window rectangle (content is flush with every outer edge, no
//!   translucent ring around the page);
//! * the page draws its own title bar/buttons and drives the window rect itself: dragging the
//!   title bar or an edge/corner resize grip measures screen coordinates in the page and posts
//!   `POST /window/rect` (physical pixels); no Win32 move loop is needed, so it works the same
//!   way for the native WebView2 shell and the Chromium fallback;
//! * always-on-top and "remember window position/size" are applied through real Win32 calls
//!   and persisted in `%LOCALAPPDATA%\PhoneBeam\window.json`; the remembered rect is never
//!   taken from an iconified window (Windows parks those at -32000,-32000 with a tiny rect).
//!
//! A light watchdog re-applies the frameless style if the host process ever reasserts it.

use serde_json::{json, Value};
use std::sync::Mutex;

/// Prefix of the standalone window title; the page sets `document.title` to
/// `PhoneBeam #<port> · <device>` so the window can be found without guessing.
fn title_prefix(port: u16) -> String {
    format!("PhoneBeam #{port}")
}

#[derive(Clone)]
struct Ctl {
    hwnd: isize,
    port: u16,
    device: String,
    /// `true` when the window belongs to us (own Win32 window + WebView2), `false` when it is a
    /// Chromium `--app` window whose frame we strip from the outside (fallback path).
    native: bool,
}

static CTL: Mutex<Option<Ctl>> = Mutex::new(None);
static MAXED: Mutex<Option<(i32, i32, i32, i32)>> = Mutex::new(None);

// ---------------------------------------------------------------- prefs

/// `%LOCALAPPDATA%\PhoneBeam\window.json`
fn prefs_path() -> std::path::PathBuf {
    let base = std::env::var("LOCALAPPDATA")
        .ok()
        .filter(|v| !v.is_empty())
        .map(std::path::PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("PhoneBeam").join("window.json")
}

fn read_prefs() -> Value {
    std::fs::read_to_string(prefs_path())
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .unwrap_or_else(|| json!({}))
}

fn write_prefs(v: &Value) {
    let p = prefs_path();
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(&p, v.to_string());
}

fn pref_bool(v: &Value, key: &str) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn pref_i(v: &Value, key: &str) -> Option<i32> {
    v.get(key).and_then(Value::as_i64).map(|n| n as i32)
}

/// Applies the remembered window rect (if enabled) to the computed default.
pub fn apply_saved_rect(x: &mut i32, y: &mut i32, w: &mut i32, h: &mut i32) -> bool {
    let p = read_prefs();
    if !pref_bool(&p, "remember") {
        return false;
    }
    let (Some(sw), Some(sh)) = (pref_i(&p, "w"), pref_i(&p, "h")) else {
        return false;
    };
    if !(320..=8000).contains(&sw) || !(400..=8000).contains(&sh) {
        return false;
    }
    *w = sw;
    *h = sh;
    if let (Some(sx), Some(sy)) = (pref_i(&p, "x"), pref_i(&p, "y")) {
        // Keep the window reachable on the current desktop.
        if let Some((wx, wy, ww, wh)) = work_area(None) {
            if sx > wx - 120 && sx < wx + ww - 160 && sy >= wy - 8 && sy < wy + wh - 120 {
                *x = sx;
                *y = sy;
            }
        }
    }
    true
}

pub fn always_on_top_pref() -> bool {
    pref_bool(&read_prefs(), "always_on_top")
}

// ---------------------------------------------------------------- attach

/// Starts tracking the Chromium window that serves this port: styles it frameless, applies
/// remembered state and keeps watching it. Safe to call once per process.
pub fn attach(port: u16, device: String) {
    std::thread::spawn(move || {
        let prefix = title_prefix(port);
        let mut hwnd = 0isize;
        for _ in 0..300 {
            if let Some(h) = find_window(&prefix) {
                hwnd = h;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        if hwnd == 0 {
            return;
        }
        adopt(hwnd, port, device, false);
    });
}

/// Takes ownership of an existing `HWND` (either our own window or a Chromium app window):
/// applies the frameless style, DWM rounded corners/shadow, always-on-top and starts the
/// watchdog that keeps the remembered geometry up to date.
pub fn adopt(hwnd: isize, port: u16, device: String, native: bool) {
    apply_frameless(hwnd);
    if always_on_top_pref() {
        set_topmost(hwnd, true);
    }
    if let Ok(mut g) = CTL.lock() {
        *g = Some(Ctl {
            hwnd,
            port,
            device,
            native,
        });
    }
    std::thread::spawn(move || watch(hwnd));
}

fn watch(hwnd: isize) {
    // Watchdog: re-assert the frame if the host ever puts the caption back, and keep the
    // remembered rect in sync while the user moves/resizes the window.
    let mut tick = 0u32;
    loop {
        std::thread::sleep(std::time::Duration::from_millis(700));
        if !is_window(hwnd) {
            if let Ok(mut g) = CTL.lock() {
                *g = None;
            }
            return;
        }
        tick += 1;
        if has_caption(hwnd) {
            apply_frameless(hwnd);
        }
        if tick % 4 == 0 && pref_bool(&read_prefs(), "remember") && !is_maximized(hwnd) {
            if let Some((x, y, w, h)) = usable_rect(hwnd) {
                save_rect(x, y, w, h);
            }
        }
    }
}

fn save_rect(x: i32, y: i32, w: i32, h: i32) {
    // Never persist the iconified placeholder geometry (Windows parks iconic windows at
    // -32000,-32000 with a tiny rect) or any other implausible value.
    if w < 200 || h < 200 || x < -10_000 || y < -10_000 {
        return;
    }
    let mut p = read_prefs();
    let obj = p.as_object_mut().unwrap();
    obj.insert("x".into(), json!(x));
    obj.insert("y".into(), json!(y));
    obj.insert("w".into(), json!(w));
    obj.insert("h".into(), json!(h));
    write_prefs(&p);
}

// ---------------------------------------------------------------- commands

/// `GET /window/info`
pub fn info() -> Value {
    let ctl = CTL.lock().ok().and_then(|g| g.clone());
    let prefs = read_prefs();
    let mut out = json!({
        "managed": ctl.is_some(),
        "remember": pref_bool(&prefs, "remember"),
        "alwaysOnTop": pref_bool(&prefs, "always_on_top"),
        "frameless": false,
        "maximized": false,
        "rect": Value::Null,
        "style": Value::Null,
        "cornerPreference": Value::Null,
        "version": env!("CARGO_PKG_VERSION"),
    });
    if let Some(c) = ctl {
        let obj = out.as_object_mut().unwrap();
        obj.insert("port".into(), json!(c.port));
        obj.insert("device".into(), json!(c.device));
        obj.insert("hwnd".into(), json!(c.hwnd));
        obj.insert(
            "shell".into(),
            json!(if c.native { "native" } else { "chromium" }),
        );
        obj.insert("style".into(), json!(format!("0x{:08X}", style(c.hwnd))));
        obj.insert("frameless".into(), json!(!has_caption(c.hwnd)));
        obj.insert("maximized".into(), json!(is_maximized(c.hwnd)));
        obj.insert("minimized".into(), json!(unsafe { sys::IsIconic(c.hwnd) } != 0));
        if let Some((x, y, w, h)) = rect(c.hwnd) {
            obj.insert("rect".into(), json!({ "x": x, "y": y, "w": w, "h": h }));
        }
        if let Some((cw, ch, dpr)) = client_size(c.hwnd) {
            obj.insert("client".into(), json!({ "w": cw, "h": ch, "dpr": dpr }));
        }
        obj.insert("cornerPreference".into(), json!(corner_pref(c.hwnd)));
    }
    out
}

/// `POST /window/<verb>` -> (status, json body)
pub fn command(path: &str, body: &[u8]) -> (u16, Value) {
    let req: Value = if body.is_empty() {
        json!({})
    } else {
        serde_json::from_slice(body).unwrap_or_else(|_| json!({}))
    };
    let Some(ctl) = CTL.lock().ok().and_then(|g| g.clone()) else {
        return (409, json!({ "ok": false, "error": "no managed window" }));
    };
    let hwnd = ctl.hwnd;
    let verb = path.trim_start_matches("/window/");
    let flag = req.get("value").and_then(Value::as_bool);
    match verb {
        "minimize" => {
            show_window(hwnd, 6); // SW_MINIMIZE
            (200, json!({ "ok": true, "minimized": true }))
        }
        "maximize" | "restore" | "toggle-maximize" => {
            let want = match verb {
                "maximize" => true,
                "restore" => false,
                _ => !is_maximized(hwnd),
            };
            let mut saved = MAXED.lock().ok().and_then(|g| *g);
            if want {
                if saved.is_none() {
                    saved = rect(hwnd);
                    if let Ok(mut g) = MAXED.lock() {
                        *g = saved;
                    }
                }
                if let Some((wx, wy, ww, wh)) = work_area(Some(hwnd)) {
                    set_rect(hwnd, wx, wy, ww, wh);
                }
            } else if let Some((x, y, w, h)) = saved {
                set_rect(hwnd, x, y, w, h);
                if let Ok(mut g) = MAXED.lock() {
                    *g = None;
                }
            }
            (200, json!({ "ok": true, "maximized": is_maximized(hwnd) }))
        }
        "close" => {
            post_message(hwnd, 0x0010, 0, 0); // WM_CLOSE
            (200, json!({ "ok": true, "closing": true }))
        }
        "focus" => {
            focus(hwnd);
            (200, json!({ "ok": true }))
        }
        "always-on-top" => {
            let on = flag.unwrap_or(true);
            set_topmost(hwnd, on);
            let mut p = read_prefs();
            p.as_object_mut().unwrap().insert("always_on_top".into(), json!(on));
            write_prefs(&p);
            (200, json!({ "ok": true, "alwaysOnTop": on }))
        }
        "remember" => {
            let on = flag.unwrap_or(true);
            let mut p = read_prefs();
            p.as_object_mut().unwrap().insert("remember".into(), json!(on));
            write_prefs(&p);
            if on && !is_maximized(hwnd) {
                if let Some((x, y, w, h)) = usable_rect(hwnd) {
                    save_rect(x, y, w, h);
                }
            }
            (200, json!({ "ok": true, "remember": on }))
        }
        // NOTE: there is deliberately no `/window/drag` verb. A cross-thread
        // ReleaseCapture() + SendMessageW(WM_NCLBUTTONDOWN, HTCAPTION) never captured the mouse
        // (ReleaseCapture only acts on the thread owning the capture, and the WebView2 child
        // window owns it), so dragging the title bar is done in the page: it posts the new
        // physical rect through `/window/rect` on every pointermove.
        "rect" => {
            let x = req.get("x").and_then(Value::as_i64).unwrap_or(0) as i32;
            let y = req.get("y").and_then(Value::as_i64).unwrap_or(0) as i32;
            let w = req.get("w").and_then(Value::as_i64).unwrap_or(0) as i32;
            let h = req.get("h").and_then(Value::as_i64).unwrap_or(0) as i32;
            let (x, y, w, h) = clamp_rect(hwnd, x, y, w, h);
            set_rect(hwnd, x, y, w, h);
            (200, json!({ "ok": true, "rect": { "x": x, "y": y, "w": w, "h": h } }))
        }
        other => (400, json!({ "ok": false, "error": format!("unknown action: {other}") })),
    }
}

fn clamp_rect(hwnd: isize, x: i32, y: i32, w: i32, h: i32) -> (i32, i32, i32, i32) {
    let (mut w, mut h) = (w.max(320), h.max(400));
    let (mut x, mut y) = (x, y);
    if let Some((wx, wy, ww, wh)) = work_area(Some(hwnd)) {
        w = w.min(ww.max(320));
        h = h.min(wh.max(400));
        // keep at least 120px of the title bar on screen
        x = x.clamp(wx - w + 160, wx + ww - 160);
        y = y.clamp(wy - 2, wy + wh - 60);
    }
    (x, y, w, h)
}

// ---------------------------------------------------------------- win32

#[cfg(windows)]
mod sys {
    extern "system" {
        pub fn EnumWindows(cb: Option<unsafe extern "system" fn(isize, isize) -> i32>, l: isize) -> i32;
        pub fn GetWindowTextW(h: isize, s: *mut u16, n: i32) -> i32;
        pub fn IsWindowVisible(h: isize) -> i32;
        pub fn IsWindow(h: isize) -> i32;
        pub fn GetWindowLongPtrW(h: isize, i: i32) -> isize;
        pub fn SetWindowLongPtrW(h: isize, i: i32, v: isize) -> isize;
        pub fn SetWindowPos(h: isize, after: isize, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> i32;
        pub fn GetWindowRect(h: isize, r: *mut RECT) -> i32;
        pub fn GetClientRect(h: isize, r: *mut RECT) -> i32;
        pub fn ShowWindow(h: isize, cmd: i32) -> i32;
        pub fn IsZoomed(h: isize) -> i32;
    pub fn IsIconic(h: isize) -> i32;
        pub fn PostMessageW(h: isize, msg: u32, w: isize, l: isize) -> i32;
        pub fn SetForegroundWindow(h: isize) -> i32;
        pub fn BringWindowToTop(h: isize) -> i32;
        pub fn MonitorFromWindow(h: isize, flags: u32) -> isize;
        pub fn GetMonitorInfoW(mon: isize, mi: *mut MONITORINFO) -> i32;
        pub fn GetDpiForWindow(h: isize) -> u32;
    }
    #[link(name = "dwmapi")]
    extern "system" {
        pub fn DwmSetWindowAttribute(h: isize, attr: u32, val: *const core::ffi::c_void, size: u32) -> i32;
        pub fn DwmGetWindowAttribute(h: isize, attr: u32, val: *mut core::ffi::c_void, size: u32) -> i32;
        pub fn DwmExtendFrameIntoClientArea(h: isize, margins: *const MARGINS) -> i32;
    }

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    pub struct RECT {
        pub left: i32,
        pub top: i32,
        pub right: i32,
        pub bottom: i32,
    }

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    pub struct MARGINS {
        pub left: i32,
        pub right: i32,
        pub top: i32,
        pub bottom: i32,
    }

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    pub struct MONITORINFO {
        pub cb_size: u32,
        pub rc_monitor: RECT,
        pub rc_work: RECT,
        pub dw_flags: u32,
    }
}

const GWL_STYLE: i32 = -16;
const WS_POPUP: isize = 0x8000_0000u32 as isize;
const WS_CAPTION: isize = 0x00C0_0000;
const WS_THICKFRAME: isize = 0x0004_0000;
const WS_BORDER: isize = 0x0080_0000;
const WS_DLGFRAME: isize = 0x0040_0000;
const WS_SYSMENU: isize = 0x0008_0000;
const WS_MINIMIZEBOX: isize = 0x0002_0000;
const WS_MAXIMIZEBOX: isize = 0x0001_0000;
const WS_CLIPCHILDREN: isize = 0x0200_0000;
const HWND_TOPMOST: isize = -1;
const HWND_NOTOPMOST: isize = -2;
const SWP_NOSIZE: u32 = 0x0001;
const SWP_NOMOVE: u32 = 0x0002;
const SWP_NOZORDER: u32 = 0x0004;
const SWP_NOACTIVATE: u32 = 0x0010;
const SWP_FRAMECHANGED: u32 = 0x0020;
const DWMWA_CORNER_PREFERENCE: u32 = 33;
const DWMWA_BORDER_COLOR: u32 = 34;
const DWMWCP_DONOTROUND: i32 = 1;
const DWMWA_COLOR_NONE: i32 = 0xFFFF_FFFEu32 as i32;

struct FindCtx<'a> {
    prefix: &'a str,
    found: isize,
    buf: Vec<u16>,
}

unsafe extern "system" fn find_cb(h: isize, l: isize) -> i32 {
    let ctx = &mut *(l as *mut FindCtx);
    unsafe {
        if sys::IsWindowVisible(h) == 0 {
            return 1;
        }
        let n = sys::GetWindowTextW(h, ctx.buf.as_mut_ptr(), ctx.buf.len() as i32);
        if n <= 0 {
            return 1;
        }
        let title = String::from_utf16_lossy(&ctx.buf[..n as usize]);
        if title.starts_with(ctx.prefix) {
            // Ignore zero-sized helper windows owned by the same process.
            let mut r = sys::RECT::default();
            if sys::GetWindowRect(h, &mut r) != 0 && r.right - r.left > 160 {
                ctx.found = h;
                return 0;
            }
        }
    }
    1
}

fn find_window(prefix: &str) -> Option<isize> {
    let mut boxed = FindCtx {
        prefix,
        found: 0,
        buf: vec![0u16; 512],
    };
    unsafe {
        sys::EnumWindows(Some(find_cb), &mut boxed as *mut _ as isize);
    }
    if boxed.found != 0 {
        Some(boxed.found)
    } else {
        None
    }
}

fn style(hwnd: isize) -> isize {
    unsafe { sys::GetWindowLongPtrW(hwnd, GWL_STYLE) }
}

fn has_caption(hwnd: isize) -> bool {
    style(hwnd) & WS_CAPTION == WS_CAPTION
}

fn apply_frameless(hwnd: isize) {
    unsafe {
        let cur = sys::GetWindowLongPtrW(hwnd, GWL_STYLE);
        let next =
            (cur & !(WS_CAPTION | WS_THICKFRAME | WS_BORDER | WS_DLGFRAME))
                | WS_POPUP
                | WS_SYSMENU
                | WS_MINIMIZEBOX
                | WS_MAXIMIZEBOX
                | WS_CLIPCHILDREN;
        sys::SetWindowLongPtrW(hwnd, GWL_STYLE, next);
        sys::SetWindowPos(
            hwnd,
            0,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
        // Full-bleed window: no DWM rounded-corner cut-out, no border and no frame extension.
        // Together with `with_undecorated_shadow(false)` in desktop.rs (tao otherwise reserves
        // ~9px left/right/bottom and 1px top as invisible shadow insets via WM_NCCALCSIZE),
        // the client area is exactly the window rectangle and the page's pixels reach every
        // outer edge — there is no translucent/half-painted ring around the content.
        let corner: i32 = DWMWCP_DONOTROUND;
        sys::DwmSetWindowAttribute(
            hwnd,
            DWMWA_CORNER_PREFERENCE,
            &corner as *const _ as *const core::ffi::c_void,
            4,
        );
        let border: i32 = DWMWA_COLOR_NONE;
        sys::DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &border as *const _ as *const core::ffi::c_void,
            4,
        );
        let margins = sys::MARGINS::default(); // {0,0,0,0}: explicitly remove any frame extension
        sys::DwmExtendFrameIntoClientArea(hwnd, &margins);
    }
}

fn corner_pref(hwnd: isize) -> i32 {
    let mut v: i32 = -1;
    unsafe {
        sys::DwmGetWindowAttribute(
            hwnd,
            DWMWA_CORNER_PREFERENCE,
            &mut v as *mut _ as *mut core::ffi::c_void,
            4,
        );
    }
    v
}

fn set_topmost(hwnd: isize, on: bool) {
    unsafe {
        sys::SetWindowPos(
            hwnd,
            if on { HWND_TOPMOST } else { HWND_NOTOPMOST },
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

fn is_window(hwnd: isize) -> bool {
    unsafe { sys::IsWindow(hwnd) != 0 }
}

fn is_maximized(hwnd: isize) -> bool {
    if MAXED.lock().map(|g| g.is_some()).unwrap_or(false) {
        return true;
    }
    unsafe { sys::IsZoomed(hwnd) != 0 }
}

fn rect(hwnd: isize) -> Option<(i32, i32, i32, i32)> {
    let mut r = sys::RECT::default();
    let ok = unsafe { sys::GetWindowRect(hwnd, &mut r) };
    if ok == 0 {
        return None;
    }
    Some((r.left, r.top, r.right - r.left, r.bottom - r.top))
}

/// Current rect, but only when it is a real on-screen geometry worth remembering:
/// iconic windows report a placeholder at -32000,-32000 with a ~199x34 rect.
fn usable_rect(hwnd: isize) -> Option<(i32, i32, i32, i32)> {
    if unsafe { sys::IsIconic(hwnd) } != 0 {
        return None;
    }
    let (x, y, w, h) = rect(hwnd)?;
    if w < 200 || h < 200 || x < -10_000 || y < -10_000 {
        return None;
    }
    Some((x, y, w, h))
}

fn client_size(hwnd: isize) -> Option<(u32, u32, f64)> {
    let mut r = sys::RECT::default();
    let ok = unsafe { sys::GetClientRect(hwnd, &mut r) };
    if ok == 0 {
        return None;
    }
    let dpi = unsafe { sys::GetDpiForWindow(hwnd) };
    let dpr = if dpi > 0 { dpi as f64 / 96.0 } else { 1.0 };
    Some(((r.right - r.left).max(0) as u32, (r.bottom - r.top).max(0) as u32, dpr))
}

fn work_area(hwnd: Option<isize>) -> Option<(i32, i32, i32, i32)> {
    unsafe {
        let mon = match hwnd {
            Some(h) => sys::MonitorFromWindow(h, 2), // MONITOR_DEFAULTTONEAREST
            None => sys::MonitorFromWindow(0, 1),    // MONITOR_DEFAULTTOPRIMARY
        };
        let mut mi = sys::MONITORINFO {
            cb_size: std::mem::size_of::<sys::MONITORINFO>() as u32,
            ..Default::default()
        };
        if sys::GetMonitorInfoW(mon, &mut mi) == 0 {
            return None;
        }
        Some((
            mi.rc_work.left,
            mi.rc_work.top,
            mi.rc_work.right - mi.rc_work.left,
            mi.rc_work.bottom - mi.rc_work.top,
        ))
    }
}

fn set_rect(hwnd: isize, x: i32, y: i32, w: i32, h: i32) {
    unsafe {
        sys::SetWindowPos(hwnd, 0, x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
    }
}

fn show_window(hwnd: isize, cmd: i32) {
    unsafe {
        sys::ShowWindow(hwnd, cmd);
    }
}

fn post_message(hwnd: isize, msg: u32, w: isize, l: isize) {
    unsafe {
        sys::PostMessageW(hwnd, msg, w, l);
    }
}

fn focus(hwnd: isize) {
    unsafe {
        sys::BringWindowToTop(hwnd);
        sys::SetForegroundWindow(hwnd);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn title_prefix_is_stable() {
        assert_eq!(title_prefix(18099), "PhoneBeam #18099");
    }

    #[test]
    fn info_reports_unmanaged_without_window() {
        let v = info();
        assert_eq!(v["managed"], json!(false));
        assert!(v["version"].is_string());
    }

    /// `phonebeam version`, `/window/info` and the settings panel all read
    /// `CARGO_PKG_VERSION`; it must be the same version npm publishes (package.json).
    #[test]
    fn cargo_version_matches_package_json() {
        let pkg = include_str!("../package.json");
        let key = "\"version\"";
        let at = pkg.find(key).expect("package.json has no version field");
        let rest = &pkg[at + key.len()..];
        let start = rest.find('"').expect("version has no opening quote") + 1;
        let end = start + rest[start..].find('"').expect("version has no closing quote");
        assert_eq!(&rest[start..end], env!("CARGO_PKG_VERSION"));
        assert_eq!(info()["version"], json!(env!("CARGO_PKG_VERSION")));
    }
}