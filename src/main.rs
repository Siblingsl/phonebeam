//! PhoneBeam — standalone phone mirroring sidecar for embedding Android / iOS screens
//! into any Electron / web page or launching it from a terminal with one command.
//!
//! One process = one device session. It prints a single `ready` JSON line on stdout and then
//! serves the WebCodecs player + WebSocket stream on 127.0.0.1:<port> until the session ends
//! or the process is stopped.

mod android;
mod codec;
mod desktop;
mod devmode;
mod ios;
mod server;
mod session;
mod window;

use std::io::Write as _;
use std::net::SocketAddr;
use std::time::Duration;

use serde_json::json;
use tokio::sync::oneshot;

use crate::session::{DeviceEntry, Hub};

const VERSION: &str = env!("CARGO_PKG_VERSION");

/// The standalone window is sized to the device aspect ratio with no inner framing:
/// the picture fills the whole content area and the dock floats over its bottom edge.
const FRAME_PAD_X: u32 = 0;
const FRAME_PAD_Y: u32 = 0;
/// No native frame at all: the page draws its own title bar inside the window
/// (see `window::attach`), so only the in-page title bar height is reserved.
const CHROME_FRAME_X: u32 = 0;
const CHROME_FRAME_Y: u32 = 36;

fn usage() -> &'static str {
    r#"PhoneBeam — 把 Android / iOS 手机画面投到本地网页、独立窗口或任意项目里

USAGE:
    phonebeam                                  直接启动（核心自动选择唯一设备；多设备请用 -s，npm 外层 CLI 会交互选择）
    phonebeam [--serial <id>] [--open]         同上，可指定设备 / 改在浏览器标签页打开
    phonebeam list [--json]
    phonebeam android [--serial <id>] [--port <n>] [--max-size <px>] [--bit-rate <bps>] [--fps <n>] [--open | --window]
    phonebeam ios     [--udid <id>]   [--port <n>] [--open | --window]
    phonebeam probe   --port <n> [--seconds <n>]
    phonebeam devmode [status|reveal|enable|accept] [--udid <id>]
    phonebeam version
    phonebeam help

QUICK START:
    phonebeam                     # 自动探测 USB 上的 Android / iPhone 并弹出独立投屏窗口
    phonebeam -s 6d706def         # 多台设备时指定 adb serial / iOS UDID
    phonebeam list                # 查看已连接设备

devmode: 通过 USB 查询/触发 iPhone 开发者模式（不需要 Mac/Xcode）：status=查询；reveal=让“设置 › 隐私与安全性”
里出现“开发者模式”开关；enable=请求设备开启并重启；accept=显示开启确认弹窗。

每条推流命令在 127.0.0.1:<port>（0 = 随机空闲端口）启动本地 HTTP + WebSocket 服务，
在 stdout 打印一行 JSON（event=ready，含 port / url / ws）；独立窗口为深色背景 + 圆角画面框，右侧悬浮
极简胶囊控制栏（音量、电源、旋转、截图、全屏、文本输入等），Electron/Node 可用 npm 包 phonebeam 的
startPhoneBeam() 拉起并内嵌。

WebSocket 协议 (ws://127.0.0.1:<port>/ws):
  server -> client 文本:   {"type":"config","codec":"avc1.42E01F","description":"<b64 avcC/hvcC>", ...}
                           {"type":"status"|"size"|"rotation"|"error"|"ended", ...}
  server -> client 二进制: [u8 0x01][u8 key][u64 BE pts_us][AVCC/HVCC 样本]
  client -> server 文本:   {"type":"tap","x":0.5,"y":0.5}
                           {"type":"swipe","x1":..,"y1":..,"x2":..,"y2":..,"duration_ms":200}
                           {"type":"key","name":"back|home|recents|power|volume_up|volume_down|mute|enter|delete|rotate"}
                           {"type":"text","text":"你好"}  {"type":"scroll","x":..,"y":..,"dx":0,"dy":-1}
                           {"type":"keyframe"}
  坐标均为画面“显示方向”上的归一化 0..1（与页面一致）。

OPTIONS:
    -s, --serial <id>            指定设备（adb serial 或 iOS UDID）；--udid 为其别名
    --port <n>                   本地服务端口，默认 0（系统分配）
    --max-size <px>              Android 最长边像素，0 = 原生分辨率，默认 1600
    --bit-rate <bps>             Android 视频码率，默认 8000000
    --fps <n>                    Android 帧率上限，默认 0（不限制，跟随设备刷新率；100 等可手动设上限）
    --open                       就绪后在默认浏览器打开演示页
    --window                     就绪后弹出贴合手机比例的独立窗口（Chrome/Edge --app，无地址栏，默认用于无参数启动）
    --json                       list 输出 JSON

内嵌到任意项目（npm 包 phonebeam 亦可直接调用）：
    <script src="http://127.0.0.1:<port>/embed.js"></script>
    <phone-beam style="width:360px;height:760px"></phone-beam>
  或 <iframe src="http://127.0.0.1:<port>/?embed=1" style="width:360px;height:760px;border:0"></iframe>
  或 Node/Electron: const { startPhoneBeam } = require('phonebeam')
"#
}

#[derive(Debug, Clone)]
struct Opts {
    serial: Option<String>,
    port: u16,
    max_size: u32,
    bit_rate: u32,
    fps: u32,
    open: bool,
    window: bool,
    json: bool,
}

fn parse_opts(args: &[String]) -> Result<Opts, String> {
    let mut o = Opts {
        serial: None,
        port: 0,
        max_size: 1600,
        bit_rate: 8_000_000,
        fps: 0,
        open: false,
        window: false,
        json: false,
    };
    let mut it = args.iter();
    while let Some(a) = it.next() {
        let (key, inline) = match a.split_once('=') {
            Some((k, v)) => (k, Some(v.to_string())),
            None => (a.as_str(), None),
        };
        let value = |name: &str, inline: &Option<String>, it: &mut std::slice::Iter<String>| {
            inline
                .clone()
                .or_else(|| it.next().cloned())
                .ok_or_else(|| format!("{name} needs a value"))
        };
        match key {
            "-s" | "--serial" | "--udid" => o.serial = Some(value(key, &inline, &mut it)?),
            "--port" => {
                o.port = value(key, &inline, &mut it)?
                    .parse()
                    .map_err(|_| "bad --port".to_string())?
            }
            "--max-size" => {
                o.max_size = value(key, &inline, &mut it)?
                    .parse()
                    .map_err(|_| "bad --max-size".to_string())?
            }
            "--bit-rate" => {
                o.bit_rate = value(key, &inline, &mut it)?
                    .parse()
                    .map_err(|_| "bad --bit-rate".to_string())?
            }
            "--fps" => {
                o.fps = value(key, &inline, &mut it)?
                    .parse()
                    .map_err(|_| "bad --fps".to_string())?
            }
            "--open" => o.open = true,
            "--window" | "--app" => o.window = true,
            "--json" => o.json = true,
            "-h" | "--help" => {
                print!("{}", usage());
                std::process::exit(0);
            }
            other => return Err(format!("unknown option {other} (try: phonebeam help)")),
        }
    }
    Ok(o)
}

fn init_log() {
    struct Logger;
    impl log::Log for Logger {
        fn enabled(&self, m: &log::Metadata) -> bool {
            m.level() <= log::max_level()
        }
        fn log(&self, r: &log::Record) {
            if self.enabled(r.metadata()) {
                eprintln!("{} {}: {}", r.level(), r.target(), r.args());
            }
        }
        fn flush(&self) {}
    }
    static LOGGER: Logger = Logger;
    let _ = log::set_logger(&LOGGER);
    let level = match std::env::var("RUST_LOG").ok().as_deref().map(|s| s.to_ascii_lowercase()) {
        Some(s) if s.contains("trace") => log::LevelFilter::Trace,
        Some(s) if s.contains("debug") => log::LevelFilter::Debug,
        Some(s) if s.contains("info") => log::LevelFilter::Info,
        Some(s) if s.contains("off") => log::LevelFilter::Off,
        _ => log::LevelFilter::Warn,
    };
    log::set_max_level(level);
}

#[tokio::main]
async fn main() {
    init_log();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let first = args.first().cloned().unwrap_or_default();
    let is_flag = first.starts_with('-');
    let code = match first.as_str() {
        "help" | "-h" | "--help" => {
            print!("{}", usage());
            0
        }
        "version" | "-V" | "--version" => {
            println!("phonebeam {VERSION}");
            0
        }
        "list" | "devices" => cmd_list(&args[1..]).await,
        "probe" => cmd_probe(&args[1..]).await,
        "devmode" => {
            let rest = &args[1..];
            let mut action = "reveal".to_string();
            let mut serial: Option<String> = None;
            let mut it = rest.iter();
            while let Some(a) = it.next() {
                match a.as_str() {
                    "--udid" | "--serial" | "-s" => serial = it.next().cloned(),
                    "status" | "reveal" | "enable" | "accept" => action = a.clone(),
                    other => {
                        eprintln!("unknown devmode option: {other} (use: status | reveal | enable | accept [--udid <id>])");
                        std::process::exit(2);
                    }
                }
            }
            devmode::run(serial, &action).await
        }
        "android" | "ios" => match parse_opts(&args[1..]) {
            Ok(o) => cmd_stream(&first, o).await,
            Err(e) => {
                eprintln!("error: {e}");
                2
            }
        },
        // Bare invocation (or leading flags) = quick start: pick a device and mirror it.
        "" => cmd_auto(&args).await,
        _ if is_flag => cmd_auto(&args).await,
        other => {
            eprintln!("unknown command: {other}");
            eprintln!();
            print!("{}", usage());
            2
        }
    };
    std::process::exit(code);
}

/// Discovers Android + iOS devices. `both_failed` is true when the platform backends themselves
/// are unavailable (adb / usbmuxd).
async fn discover_devices(verbose: bool) -> (Vec<DeviceEntry>, bool) {
    let android_res = tokio::task::spawn_blocking(android::list_devices)
        .await
        .unwrap_or_else(|e| Err(format!("android list task: {e}")));
    let ios_res = tokio::task::spawn_blocking(ios::list_devices)
        .await
        .unwrap_or_else(|e| Err(format!("ios list task: {e}")));
    let mut devices: Vec<DeviceEntry> = Vec::new();
    match &android_res {
        Ok(v) => devices.extend(v.iter().cloned()),
        Err(e) => {
            if verbose {
                eprintln!("android: {e}");
            }
        }
    }
    match &ios_res {
        Ok(v) => devices.extend(v.iter().cloned()),
        Err(e) => {
            if verbose {
                eprintln!("ios: {e}");
            }
        }
    }
    (devices, android_res.is_err() && ios_res.is_err())
}

async fn cmd_list(args: &[String]) -> i32 {
    let json_out = args.iter().any(|a| a == "--json");
    let (devices, both_failed) = discover_devices(!json_out).await;

    if json_out {
        println!("{}", json!({ "devices": devices }));
    } else {
        let android: Vec<&DeviceEntry> = devices.iter().filter(|d| d.platform == "android").collect();
        let ios: Vec<&DeviceEntry> = devices.iter().filter(|d| d.platform == "ios").collect();
        if android.is_empty() {
            println!("{:<8} (none)", "android");
        }
        for d in android {
            println!(
                "{:<8} {:<22} {:<26} {} ({})",
                d.platform,
                d.id,
                d.name,
                d.state,
                d.connection.as_deref().unwrap_or("-")
            );
        }
        if ios.is_empty() {
            println!("{:<8} (none)", "ios");
        }
        for d in ios {
            println!("{:<8} {:<22} {:<26} {}", d.platform, d.id, d.name, d.state);
        }
    }
    if both_failed {
        1
    } else {
        0
    }
}

/// Quick start: `phonebeam` with no subcommand picks the connected device
/// (interactive chooser when several are attached) and opens the fitted standalone window.
async fn cmd_auto(args: &[String]) -> i32 {
    let mut o = match parse_opts(args) {
        Ok(o) => o,
        Err(e) => {
            eprintln!("error: {e}");
            return 2;
        }
    };
    let (devices, both_failed) = discover_devices(false).await;
    if both_failed {
        eprintln!("error: 无法枚举设备（Android adb 与 iOS usbmuxd 均不可用）");
        return 1;
    }
    if devices.is_empty() {
        eprintln!("未发现已连接的手机。");
        eprintln!("  Android：开启「USB 调试」并在手机上允许此电脑授权");
        eprintln!("  iPhone ：数据线连接并信任电脑；首次投屏需开启开发者模式（phonebeam devmode reveal）");
        eprintln!("排查设备列表：phonebeam list");
        return 1;
    }

    let chosen = if let Some(want) = &o.serial {
        match devices.iter().find(|d| &d.id == want) {
            Some(d) => d.clone(),
            None => {
                eprintln!("未找到设备 {want}（已连接：{}）", devices.iter().map(|d| d.id.as_str()).collect::<Vec<_>>().join(", "));
                return 1;
            }
        }
    } else if devices.len() == 1 {
        devices[0].clone()
    } else {
        // The native core is non-interactive: the outer CLI (npm/cli.js) owns the chooser, so
        // embedding/scripts can never block reading stdin here.
        eprintln!("发现 {} 台设备，请用 -s <设备ID> 指定要投屏的设备（npm 版 phonebeam 命令会自动列出菜单供选择）：", devices.len());
        for d in &devices {
            eprintln!("  {:<7} {:<22} {:<24} {}", d.platform, d.id, d.name, d.state);
        }
        return 2;
    };

    o.serial = Some(chosen.id.clone());
    if !o.open && !o.window {
        o.window = true;
    }
    cmd_stream(chosen.platform, o).await
}

async fn cmd_stream(platform: &str, o: Opts) -> i32 {
    // 1. Resolve the device first: the hub carries its real name, and `ready` can name the id.
    let (device_id, device_name) = if platform == "android" {
        let serial = o.serial.clone();
        match tokio::task::spawn_blocking(move || android::pick_device(serial)).await {
            Ok(Ok(v)) => v,
            Ok(Err(e)) => {
                eprintln!("error: {e}");
                return 1;
            }
            Err(e) => {
                eprintln!("error: android device lookup failed: {e}");
                return 1;
            }
        }
    } else {
        match ios::pick_device(o.serial.clone()).await {
            Ok(v) => v,
            Err(e) => {
                eprintln!("error: {e}");
                return 1;
            }
        }
    };

    let (hub, input_rx) = Hub::new(platform, &device_id, &device_name);
    let addr: SocketAddr = match format!("127.0.0.1:{}", o.port).parse() {
        Ok(a) => a,
        Err(_) => {
            eprintln!("error: bad port {}", o.port);
            return 2;
        }
    };
    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("error: cannot bind {addr}: {e}");
            return 1;
        }
    };
    let port = match listener.local_addr() {
        Ok(a) => a.port(),
        Err(e) => {
            eprintln!("error: {e}");
            return 1;
        }
    };
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let srv = tokio::spawn(server::serve(listener, hub.clone(), shutdown_rx));

    // 2. Start the capture session.
    let (ready_tx, ready_rx) = oneshot::channel::<()>();
    let (end_tx, end_rx) = oneshot::channel::<String>();
    match platform {
        "android" => android::spawn(
            hub.clone(),
            input_rx,
            android::SessionArgs {
                serial: device_id.clone(),
                max_size: o.max_size,
                bit_rate: o.bit_rate,
                max_fps: o.fps,
            },
            ready_tx,
            end_tx,
        ),
        _ => ios::spawn(
            hub.clone(),
            input_rx,
            ios::SessionArgs { udid: device_id.clone() },
            ready_tx,
            end_tx,
        ),
    }

    let url = format!("http://127.0.0.1:{port}/");
    let mut ready_rx = ready_rx;
    let mut end_rx = end_rx;

    // 3. Wait for the first picture config, an early failure, or Ctrl+C.
    tokio::select! {
        r = &mut ready_rx => {
            if r.is_ok() {
                println!("{}", json!({
                    "event": "ready",
                    "platform": platform,
                    "id": device_id,
                    "device": device_name,
                    "port": port,
                    "url": url,
                    "embed": format!("{url}?embed=1"),
                    "ws": format!("ws://127.0.0.1:{port}/ws"),
                    "health": format!("http://127.0.0.1:{port}/health"),
                }));
                let _ = std::io::stdout().flush();
                eprintln!("phonebeam: {platform} {device_name} streaming at {url}  (Ctrl+C to stop)");
                if o.window {
                    let cfg = hub.current_config();
                    let (w, h, rot) = cfg.as_ref().map(|c| (c.width, c.height, c.rotation)).unwrap_or((9, 16, 0));
                    open_window(&url, port, w, h, rot, &device_name);
                } else if o.open {
                    open_browser(&url);
                }
            } else {
                // The session ended before producing a picture; the end reason has the error.
                let reason = tokio::time::timeout(Duration::from_millis(800), &mut end_rx)
                    .await
                    .ok()
                    .and_then(|r| r.ok())
                    .unwrap_or_else(|| "session ended before the first frame".into());
                println!("{}", json!({ "event": "ended", "platform": platform, "reason": reason }));
                let _ = std::io::stdout().flush();
                eprintln!("error: {reason}");
                let _ = shutdown_tx.send(());
                let _ = tokio::time::timeout(Duration::from_millis(500), srv).await;
                return 1;
            }
        }
        _ = tokio::signal::ctrl_c() => {
            let _ = shutdown_tx.send(());
            let _ = tokio::time::timeout(Duration::from_millis(500), srv).await;
            return 0;
        }
    }

    // 4. Running: wait for the session to end or Ctrl+C.
    tokio::select! {
        r = &mut end_rx => {
            let reason = r.unwrap_or_else(|_| "session ended".into());
            println!("{}", json!({ "event": "ended", "platform": platform, "reason": reason }));
            let _ = std::io::stdout().flush();
            eprintln!("phonebeam: session ended ({reason})");
        }
        _ = tokio::signal::ctrl_c() => {
            hub.publish(session::StreamItem::End("stopped".into()));
            let _ = tokio::time::sleep(Duration::from_millis(150)).await;
            eprintln!("phonebeam: stopping");
        }
    }
    let _ = shutdown_tx.send(());
    let _ = tokio::time::timeout(Duration::from_millis(800), srv).await;
    if o.window {
        // give the app window time to close itself, then drop its throw-away profile
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let dir = profile_dir(port);
        for _ in 0..12 {
            if std::fs::remove_dir_all(&dir).is_ok() || !dir.exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    }
    0
}

/// Chromium-based browsers that support `--app=<url>` (a chromeless standalone window).
fn browser_exes() -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    #[cfg(windows)]
    {
        for var in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
            if let Ok(base) = std::env::var(var) {
                for rel in [
                    r"Google\Chrome\Application\chrome.exe",
                    r"Microsoft\Edge\Application\msedge.exe",
                ] {
                    out.push(std::path::Path::new(&base).join(rel));
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        for p in [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ] {
            out.push(p.into());
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        for p in ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"] {
            out.push(p.into());
        }
    }
    out
}

/// Directory holding the throw-away browser profiles used by `--window`.
fn profile_root() -> std::path::PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::var_os("XDG_CACHE_HOME").map(std::path::PathBuf::from))
        .or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".cache")))
        .unwrap_or_else(std::env::temp_dir);
    base.join("phonebeam")
}

fn profile_dir(port: u16) -> std::path::PathBuf {
    profile_root().join(format!("browser-profile-{port}"))
}

/// Removes browser profiles left behind by earlier `--window` sessions (unless their port is
/// still serving a live session).
fn cleanup_stale_profiles(current_port: u16) {
    let root = profile_root();
    let Ok(entries) = std::fs::read_dir(&root) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        if let Some(p) = name.strip_prefix("browser-profile-") {
            let port_part = p.split('-').next().unwrap_or(p);
            if port_part.parse::<u16>().ok() == Some(current_port) {
                continue;
            }
            if let Ok(addr) = format!("127.0.0.1:{port_part}").parse::<SocketAddr>() {
                if std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(60)).is_ok() {
                    continue;
                }
            }
            remove_dir_eventually(e.path());
        } else if name == "browser-profile" {
            remove_dir_eventually(e.path());
        }
    }
}

/// Browser processes may still be releasing their profile files when we notice a stale profile,
/// so retry in the background until the directory is really gone.
fn remove_dir_eventually(path: std::path::PathBuf) {
    if std::fs::remove_dir_all(&path).is_ok() || !path.exists() {
        return;
    }
    std::thread::spawn(move || {
        for _ in 0..15 {
            std::thread::sleep(Duration::from_millis(700));
            if std::fs::remove_dir_all(&path).is_ok() || !path.exists() {
                break;
            }
        }
    });
}

#[cfg(windows)]
fn work_area() -> (i32, i32, u32, u32) {
    #[repr(C)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetSystemMetrics(index: i32) -> i32;
        fn SystemParametersInfoW(action: u32, param: u32, pv: *mut Rect, win_ini: u32) -> i32;
    }
    let mut r = Rect { left: 0, top: 0, right: 0, bottom: 0 };
    unsafe {
        // SPI_GETWORKAREA: desktop area excluding the taskbar/dock.
        if SystemParametersInfoW(0x0030, 0, &mut r as *mut Rect, 0) != 0 && r.right > r.left && r.bottom > r.top {
            return (r.left, r.top, (r.right - r.left) as u32, (r.bottom - r.top) as u32);
        }
        let w = GetSystemMetrics(0).max(800) as u32;
        let h = GetSystemMetrics(1).max(600) as u32;
        (0, 0, w, h)
    }
}

#[cfg(not(windows))]
fn work_area() -> (i32, i32, u32, u32) {
    (0, 0, 1600, 900)
}

/// Opens one edge-to-edge standalone window: the phone picture fills the whole content area at
/// its native aspect ratio (an ambient blurred copy fills any leftover space, never flat black),
/// with a page-drawn title bar on top and a collapsible control dock floating over the picture
/// (Chrome/Edge app mode; the OS caption is removed by `window::attach`). Falls back to the
/// default browser when no Chromium build is available.
fn open_window(url: &str, port: u16, w: u32, h: u32, rotation: u32, device: &str) {
    let main_url = format!("{url}?app=1");
    let (mut dw, mut dh) = (w.max(1) as f64, h.max(1) as f64);
    if rotation % 180 != 0 {
        std::mem::swap(&mut dw, &mut dh);
    }
    let (wx, wy, sw, sh) = work_area();
    let mut win_h = sh.saturating_sub(12).min(960).max(420) as i32;
    let phone_h = win_h.saturating_sub((FRAME_PAD_Y + CHROME_FRAME_Y) as i32).max(320) as f64;
    let phone_w = (phone_h * (dw / dh)).round().clamp(180.0, 900.0) as i32;
    let mut win_w = phone_w + (FRAME_PAD_X + CHROME_FRAME_X) as i32;
    let mut main_x = wx + ((sw as i32).saturating_sub(win_w) / 2);
    let mut main_y = wy + ((sh as i32).saturating_sub(win_h) / 2);
    // Restore the remembered geometry (Settings → 记住窗口位置与大小) when enabled.
    window::apply_saved_rect(&mut main_x, &mut main_y, &mut win_w, &mut win_h);
    let win_w = win_w.max(320) as u32;
    let win_h = win_h.max(400) as u32;
    // Preferred shell: our own frameless window hosting WebView2. Nothing is painted beside or
    // above the page (no OS caption, no browser-drawn app title bar), the page's own title bar is
    // the only one, and `/window/*` acts directly on our HWND.
    let data_dir = profile_dir(port).join("webview2");
    let _ = std::fs::create_dir_all(&data_dir);
    if let Some(hwnd) = desktop::open(
        main_url.clone(),
        port,
        device.to_string(),
        main_x,
        main_y,
        win_w,
        win_h,
        data_dir,
    ) {
        log::info!("standalone window: native shell hwnd={hwnd} {win_w}x{win_h}");
        return;
    }
    // Fallback: Chromium `--app` window with the frame stripped from the outside (used when the
    // WebView2 runtime is unavailable).
    // A dedicated profile makes the new browser process honour --window-size/--window-position
    // (an already running browser would ignore them) and keeps the window free of user tabs.
    cleanup_stale_profiles(port);
    let profile = profile_dir(port);
    let _ = std::fs::create_dir_all(&profile);
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(exe) = std::env::var("PHONEBEAM_BROWSER").or_else(|_| std::env::var("PHONE_BRIDGE_BROWSER")) {
        candidates.push(exe.into());
    }
    candidates.extend(browser_exes());
    for exe in candidates {
        #[cfg(windows)]
        let present = exe.is_file();
        #[cfg(not(windows))]
        let present = exe.is_file() || exe.components().count() == 1;
        if present && spawn_app(&exe, &main_url, win_w, win_h, main_x, main_y, &profile) {
            // Hand the window over to the page: strip the OS caption, round the corners and
            // start watching for always-on-top / remembered geometry.
            window::attach(port, device.to_string());
            return;
        }
    }
    open_browser(&main_url);
}

fn spawn_app(
    exe: &std::path::Path,
    app_url: &str,
    w: u32,
    h: u32,
    x: i32,
    y: i32,
    profile: &std::path::Path,
) -> bool {
    std::process::Command::new(exe)
        .arg(format!("--app={app_url}"))
        .arg(format!("--window-size={w},{h}"))
        .arg(format!("--window-position={x},{y}"))
        .arg(format!("--user-data-dir={}", profile.display()))
        .arg("--no-first-run")
        .arg("--no-default-browser-check")
        .spawn()
        .is_ok()
}

fn open_browser(url: &str) {
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("open").arg(url).spawn();
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
}

fn http_get_json(port: u16, path: &str) -> Result<serde_json::Value, String> {
    use std::io::{Read, Write};
    let mut s = std::net::TcpStream::connect(("127.0.0.1", port))
        .map_err(|e| format!("connect 127.0.0.1:{port}: {e}"))?;
    let _ = s.set_read_timeout(Some(Duration::from_secs(3)));
    write!(
        s,
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    )
    .map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    s.read_to_end(&mut buf).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&buf);
    let body = text.split("\r\n\r\n").nth(1).ok_or("no HTTP body")?;
    serde_json::from_str(body).map_err(|e| format!("bad JSON: {e}"))
}

/// Polls `/health` until frames flow (or the timeout passes), then prints the health JSON.
async fn cmd_probe(args: &[String]) -> i32 {
    let mut port: Option<u16> = None;
    let mut secs = 4u64;
    let mut it = args.iter();
    while let Some(a) = it.next() {
        match a.as_str() {
            "--port" | "-p" => {
                port = it.next().and_then(|v| v.parse().ok());
            }
            "--seconds" | "-s" => {
                secs = it.next().and_then(|v| v.parse().ok()).unwrap_or(4);
            }
            other => {
                if let Ok(p) = other.parse::<u16>() {
                    port = Some(p);
                }
            }
        }
    }
    let Some(port) = port else {
        eprintln!("usage: phonebeam probe --port <n> [--seconds <n>]");
        return 2;
    };
    let deadline = tokio::time::Instant::now() + Duration::from_secs(secs);
    loop {
        if let Ok(h) = http_get_json(port, "/health") {
            let frames = h["frames"].as_u64().unwrap_or(0);
            if frames > 0 || tokio::time::Instant::now() >= deadline {
                println!("{}", serde_json::to_string_pretty(&h).unwrap_or_default());
                return if frames > 0 { 0 } else { 1 };
            }
        }
        if tokio::time::Instant::now() >= deadline {
            eprintln!("probe: no frames within {secs}s on 127.0.0.1:{port}");
            return 1;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
}