//! The standalone window shell: our own frameless Win32 window hosting WebView2.
//!
//! The `?app=1` standalone window used to be a Chromium `--app` window whose OS caption was
//! stripped from the outside. Chromium still paints its own app-window title bar inside the
//! client area (icon + title + window buttons), which cannot be removed from outside, so the
//! page ended up with two title bars. This module owns the window instead:
//!
//! * a real Win32 window created with `decorations(false)` (no caption, no system buttons),
//!   so nothing is painted above or beside the page — DWM still rounds the corners and draws
//!   the shadow for it;
//! * a WebView2 child view pointing at the same local page (`?app=1`), so the page keeps all of
//!   its code and the existing `/window/*` endpoints keep working on our own `HWND`;
//! * the window is handed to [`crate::window`] right after creation, which applies the
//!   frameless style, always-on-top prefs and the remembered-geometry watchdog.
//!
//! Everything here is best effort: if the WebView2 runtime is missing or the window cannot be
//! created, [`open`] returns `None` and the caller falls back to the Chromium `--app` path.

use std::path::PathBuf;
use std::sync::mpsc;

/// Creates the native window, waits until it exists and returns its `HWND`.
///
/// Returns `None` when the shell could not be created (missing WebView2 runtime, no display,
/// window creation failure); the caller is expected to fall back to a Chromium app window.
pub fn open(
    url: String,
    port: u16,
    device: String,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    data_dir: PathBuf,
) -> Option<isize> {
    let (tx, rx) = mpsc::channel::<Option<isize>>();
    let spawned = std::thread::Builder::new()
        .name("pb-window".into())
        .spawn(move || run(url, port, device, x, y, w, h, data_dir, tx));
    if spawned.is_err() {
        return None;
    }
    match rx.recv_timeout(std::time::Duration::from_secs(20)) {
        Ok(hwnd) => hwnd,
        Err(_) => None,
    }
}

#[allow(clippy::too_many_arguments)]
fn run(
    url: String,
    port: u16,
    device: String,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    data_dir: PathBuf,
    tx: mpsc::Sender<Option<isize>>,
) {
    let built = build(url, port, device, x, y, w, h, data_dir, &tx);
    if let Err(e) = built {
        log::warn!("standalone window shell unavailable: {e}");
        let _ = tx.send(None);
    }
}

#[allow(clippy::too_many_arguments)]
fn build(
    url: String,
    port: u16,
    device: String,
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    data_dir: PathBuf,
    tx: &mpsc::Sender<Option<isize>>,
) -> Result<(), String> {
    use tao::dpi::{PhysicalPosition, PhysicalSize};
    use tao::event::{Event, WindowEvent};
    use tao::event_loop::ControlFlow;
    use tao::window::WindowBuilder;

    // The shell lives on its own thread (the process main thread runs the streaming runtime), so
    // tao must be told explicitly that creating the loop off the main thread is intended.
    #[cfg(windows)]
    let event_loop = {
        use tao::platform::windows::EventLoopBuilderExtWindows;
        let mut builder = tao::event_loop::EventLoopBuilder::new();
        builder.with_any_thread(true);
        builder.build()
    };
    #[cfg(not(windows))]
    let event_loop = tao::event_loop::EventLoop::new();
    let window = WindowBuilder::new()
        .with_title(format!("PhoneBeam #{port} · {device}"))
        .with_decorations(false)
        .with_resizable(true)
        .with_inner_size(PhysicalSize::new(w, h))
        .with_position(PhysicalPosition::new(x, y))
        .build(&event_loop)
        .map_err(|e| format!("window: {e}"))?;

    #[cfg(windows)]
    let hwnd = {
        use tao::platform::windows::WindowExtWindows;
        window.hwnd() as isize
    };
    #[cfg(not(windows))]
    let hwnd = 0isize;

    // WebView2 keeps its profile inside our per-port directory instead of next to the exe.
    std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &data_dir);
    let webview = wry::WebViewBuilder::new()
        .with_url(url)
        .with_autoplay(true)
        .build(&window)
        .map_err(|e| format!("webview2: {e}"))?;

    // Hand the window to the shared controller: frameless styles, DWM corners/shadow,
    // always-on-top and remembered geometry all act on this HWND.
    crate::window::adopt(hwnd, port, device, true);
    // tao sizes the *client* area while the remembered value is the outer rect, so subtract the
    // real frame insets here; otherwise every restart would grow the window by them.
    let outer = window.outer_size();
    let inner = window.inner_size();
    let dx = outer.width.saturating_sub(inner.width) as i32;
    let dy = outer.height.saturating_sub(inner.height) as i32;
    window.set_outer_position(PhysicalPosition::new(x, y));
    window.set_inner_size(PhysicalSize::new(
        (w as i32 - dx).max(320) as u32,
        (h as i32 - dy).max(400) as u32,
    ));
    let _ = tx.send(Some(hwnd));

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                log::info!("standalone window: close requested");
                *control_flow = ControlFlow::Exit;
            }
            Event::WindowEvent {
                event: WindowEvent::Destroyed,
                ..
            } => {
                log::info!("standalone window: destroyed");
                *control_flow = ControlFlow::Exit;
            }
            _ => {}
        }
        // Keep the web view alive for as long as the shell runs.
        let _ = &webview;
    });
}