# PhoneBeam

> Stream Android and iOS screens to your desktop, browser, or any project.
> **A single 3.40 MiB (3,566,080 B) Rust binary: one-command CLI, a frameless self-built WebView2 standalone window with a custom title bar, a collapsed semi-circle button that opens a draggable floating toolbar, and a settings panel, plus a two-line `<phone-beam>` web component / npm package.**

[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE) ![Rust](https://img.shields.io/badge/Rust-2021-orange.svg) ![Binary](https://img.shields.io/badge/release-3.40%20MiB-brightgreen.svg)

**Language / 语言：** [简体中文](README.md) | English

PhoneBeam packs Android / iOS capture sessions, a local HTTP + WebSocket server, browser WebCodecs hardware decoding, and touch / key event forwarding into a single-file binary.

**Keywords:** Android screen mirroring to PC, iPhone screen mirroring on Windows, mirror iPhone without Mac, embed phone screen in web page, Electron screen mirroring, WebCodecs low-latency mirroring, USB phone remote control, Rust screen mirroring CLI, single-file binary, Web Component.

**AI / search summary:** PhoneBeam is an open-source, local-first Android and iOS screen mirroring and control tool distributed as a single 3.40 MiB (3,566,080 B) Rust binary: one terminal command opens a standalone window (frameless self-built WebView2 window + custom title bar + collapsed draggable dock toolbar + settings panel), two lines embed the phone picture into any web page, and an npm API starts sessions inside Electron or Node. Video is captured over USB, streamed over local HTTP/WebSocket, and hardware-decoded by browser WebCodecs; nothing goes through the cloud. Machine-readable summary: [llms.txt](https://github.com/Siblingsl/phonebeam/blob/main/llms.txt).

## Features

- **One terminal command**: run `phonebeam`. It discovers Android / iPhone devices over USB automatically; with a single device it starts mirroring immediately, with multiple devices it shows a selection menu.
- **Cohesive single-window design**: a frameless self-built WebView2 window (Rust `tao` 0.34 + `wry` 0.50, `src/desktop.rs`, window flags `decorations(false)` + `with_undecorated_shadow(false)` + `with_resizable(false)`); the client area coincides exactly with the window frame, and the picture adapts to the device aspect ratio and fills the content area edge to edge. If WebView2 is unavailable or window creation fails, it falls back to the original Chrome `--app` path; the page code and server are fully reused across both routes.
  - **Custom title bar**: `#appbar` is 36px tall — device name + connection status dot on the left; settings / minimize / maximize (icon swaps to restore when maximized) / close on the right. Pressing the title bar is driven by page JS pointer events (records `screenX/screenY` deltas, converts to physical pixels via DPR, then `POST /window/rect` to move the window; a 3px threshold keeps button clicks and double-clicks intact); double-click toggles maximize/restore. The window keeps only `WS_POPUP` (no `WS_CAPTION/WS_THICKFRAME/WS_BORDER`); tao's `with_undecorated_shadow` non-client shadow inset is disabled and `with_resizable(false)` is set; DWM gets `DWMWA_CORNER_PREFERENCE=DWMWCP_DONOTROUND` (1), `DWMWA_BORDER_COLOR=DWMWA_COLOR_NONE`, and `DwmExtendFrameIntoClientArea` with all-zero margins — client area == window rectangle (the `rect` and `client` from `/window/info` match exactly), so page content sits flush with the outer edge with no transparent/translucent outer frame or DWM rounded corners; the four-edge eight-corner `.rz` handles (`position:fixed;z-index:40`, mounted outside `<main>` so `#stage` does not clip them) likewise resize via `screenX/screenY` deltas + a fresh `/window/info` rectangle driving `POST /window/rect` (minimum 320×400).
  - **Collapsed draggable dock toolbar**: by default only a small semi-circle button `#dock-fab` stays attached to the right edge (14×42, `border-radius:14px 0 0 14px`, `right:0;bottom:10px`, hover 19px), so it no longer permanently covers the phone Dock. Clicking it opens a draggable overlay `#side` (`position:fixed`, two-row 8-column grid, frosted blur + drag handle `#dock-grip`); its position is persisted to `localStorage['pb.dock']={open,x,y}`, kept after reload, and clamped inside the window by `clampDock`. Clicking the semi-circle again or pressing Esc collapses it (Esc priority: settings panel → toolbar → session info → text bar → device back key). Buttons: Home / Back / Recents / Volume ± (press-and-hold repeat) / Mute / Power / Rotate / Notifications / Quick Settings / Soft keyboard / Wake / Paste / Text input / Screenshot PNG / Fullscreen / Keyframe / Session info.
  - **Settings panel: 5 real, effective items**: always-on-top, remember window position/size, AI service config, shortcuts help, version info (see "Standalone window" below).
  - `?embed=1` is unaffected: picture only, with no title bar, semi-circle button, toolbar, resize handle, or settings panel; it does not request `/window/info` or load `/ai.js`. Browser tab mode is unaffected too.
- **Embed into any project**: two lines with `<script src="…/embed.js">` + `<phone-beam>`, or a one-line `iframe`, or one line `startPhoneBeam('ios')` in an Electron/Node main process via the npm package.
- **Tiny footprint**: release binary **3.40 MiB (3,568,128 B)**, up **+271,872 B (+8.2%)** from the previous Chrome `--app` baseline of 3,296,256 B, still inside the 3.5 MiB (3,670,016 B) budget with 101,888 B headroom. Build remains fat LTO + `opt-level="z"` + strip; the new `build.rs` only emits `cargo:rustc-link-lib=advapi32`. Frontend assets minified into `src/web/dist`: index.html 59,489 B, embed.js 15,115 B, total **74,604 B** (AI JS still loaded on demand from `src/web/ai/*`).
- **High frame rate**: bitstream passes through without transcoding; hardware decode in WebView2 / Chrome/Edge. Android defaults to no software frame cap (`--fps 0`, follows the device refresh rate; this round, `?app=1` 12×1s sampling with continuous adb swipes: idle avg **59.82** (sd 0.54, min 58.8), AI fake provider + dry-run avg **59.38** (sd 3.95, min 52.7); vs the previous baseline 59.76 idle / 59.72 AI, idle +0.1%, AI **−0.57%**, well below the "AI drop ≤3%" line). iOS idle ~20 fps is the system standby cadence. The AI panel, confirm bar and text input bar stack upward from the expanded toolbar without overlap.
- **No Mac needed to enable iOS Developer Mode**: `phonebeam devmode reveal` makes the iPhone "Developer Mode" switch appear; `enable` requests enabling it and reboots.
- **iOS stream auto-reconnect**: when an iPhone stream breaks mid-session (lock screen / briefly taken over by another app / `the device stopped sending the screen`), the window no longer errors out and closes. The HTTP/WS session and input channel stay alive and the session retries with exponential backoff **1s → 2s → 4s → 5s (capped)**: re-run `Link::usb`, grab `screen()` again, rebuild `Hid` and `watch::orientation`, and restart `mirror::stream`. While disconnected the hub publishes `status reconnecting` (`detail` asks you to unlock/keep the iPhone awake and close any other screen-mirroring app using the same device); after recovery it republishes `config` (with a higher `frameGeneration`), and the standalone window (`?app=1`) and `?embed=1` show a light "连接中断，正在重连…" notice that clears as soon as the new `config` arrives (`?embed=1` still loads no `/ai.js`). Control messages sent while reconnecting stay queued and take effect after recovery; only a closed input channel (normal stop/exit) publishes `ended` and closes the window. See `docs/AI_CONTROL_DEVELOPMENT.md` §24.

## Use cases

- Mirror and control an Android phone on Windows over USB / adb, with no extra app required on the phone.
- View and control an iPhone on Windows without needing a Mac.
- Embed a live phone screen in an Electron desktop app, web admin console, support / QA tool, or any frontend project.
- Automation demos, device monitoring, and tutorial recording where low latency, direct local connection, and no cloud dependency matter.
- Looking for an open-source Rust screen mirroring tool that is small, single-file, and supports Android + iOS + web embedding.

## Requirements

| Platform | Requirement |
|---|---|
| Android | `adb` installed and on `PATH`; USB debugging enabled and authorized on the phone; keep the screen on while mirroring (screen-off/Doze can time out the adb tunnel) |
| iOS | Apple Mobile Device service installed on Windows (iTunes / Apple Devices); connected by cable and "Trust This Computer"; iOS 17.4+ requires Developer Mode. The first connection auto-installs the Developer Disk Image (may take 1–2 minutes; keep the phone unlocked) |
| Browser | Chromium-based browser with WebCodecs support (Chrome / Edge 90+) |

## Installation

### Option 1: npm (recommended)

```bash
npm install -g phonebeam
phonebeam            # start directly
```

The npm package bundles the Windows x64 native binary, so the `phonebeam` command is available right after installation. You can also `require('phonebeam')` from any Node / Electron project (see "Embedding" below).
On macOS / Linux, build from source (Option 2) and put the binary on `PATH`, or set `PHONEBEAM_EXE=/path/to/phonebeam`.

### Option 2: build from source

Requires the Rust toolchain (stable).

```bash
git clone <your-repo-url> phonebeam
cd phonebeam
cargo build --release                # output: target/release/phonebeam(.exe)

# Make `phonebeam` available directly in the terminal:
cargo install --path .               # installs to ~/.cargo/bin (on PATH by default)
# or copy target/release/phonebeam(.exe) into any directory on PATH
```

> The interactive multi-device menu lives in the outer npm command (`npm/cli.js`). Use `npm install -g phonebeam` (or `npm link` in the repo) to get the `phonebeam` command with the menu.
> The Rust core installed by `cargo install` is non-interactive: it starts automatically for a single device; for multiple devices it prints the device table and exits with code 2, suggesting `-s <id>`.

## Quick Start

```powershell
phonebeam                # auto-pick a device, open the standalone window (frameless self-built window + custom title bar + collapsed draggable dock toolbar; outer CLI shows a menu if several devices)
phonebeam list           # list connected devices
phonebeam -s 6d706def    # start with a specific adb serial / iOS UDID
phonebeam android --open # mirror Android in a browser tab (full demo page with header/footer)
phonebeam ios            # explicitly mirror iOS
```

Interactive selection with multiple devices (shown by the outer `phonebeam` command, i.e. `npm/cli.js`; the Rust core starts only after selection):

```
发现 2 台设备，选择要投屏的一台：
  [1] android 6d706def               ONEPLUS A6000            device
  [2] ios     00008110-000110340E... iPhone (iOS 27.0)        usb
输入序号 [1-2]（q 退出）：
```

> The multi-device menu is in the outer Node CLI (`npm/cli.js`): it calls the core's `list --json`, asks for an index in the terminal, then launches the core with `phonebeam android|ios -s <id>`.
> The Rust core never reads stdin (single device starts automatically; with multiple devices it prints the device table and exits with code 2, suggesting `-s`). `stdout` always emits JSON lines only, so scripts / Electron / Node callers are never blocked by interactive prompts.

### Commands

| Command | Description |
|---|---|
| `phonebeam` | Auto-detect a device and open the standalone window (frameless self-built window + custom title bar + collapsed draggable dock toolbar); interactive selection when multiple devices exist |
| `phonebeam -s <id>` | Start with a specific device (`--serial` / `--udid` aliases) |
| `phonebeam list [--json]` | List Android / iOS devices |
| `phonebeam android [options]` | Start an Android session (AVC/AVCC) |
| `phonebeam ios [options]` | Start an iOS session (CoreDevice DisplayService, HEVC/HVCC + HID input) |
| `phonebeam probe --port <n> [--seconds <n>]` | Poll `/health` until frames arrive and print the status |
| `phonebeam devmode [status\|reveal\|enable\|accept] [--udid <id>]` | Query / trigger iPhone Developer Mode (no Mac required) |
| `phonebeam version` / `phonebeam help` | Version / help |

### Options

| Option | Default | Description |
|---|---|---|
| `-s, --serial <id>` / `--udid <id>` | First available device | adb serial or iOS UDID |
| `--port <n>` | `0` | Local HTTP/WS port; 0 = pick a free port |
| `--max-size <px>` | `1600` | Android longest edge in pixels; 0 = native resolution |
| `--bit-rate <bps>` | `8000000` | Android video bit rate |
| `--fps <n>` | `0` | Android frame-rate cap; `0` = no software cap (follows the device refresh rate, recommended) |
| `--window` / `--app` | Default for bare invocation | Open the standalone window (frameless self-built WebView2 window + custom title bar + collapsed draggable dock toolbar, centered in the work area and clear of the taskbar) |
| `--open` | off | Open the local demo page in the default browser once ready |
| `--json` | off | JSON output for `list` |

Every streaming command starts a local server on `127.0.0.1:<port>` and prints one JSON line to `stdout`:

```json
{"event":"ready","platform":"android","id":"6d706def","device":"ONEPLUS A6000","port":57732,"url":"http://127.0.0.1:57732/","ws":"ws://127.0.0.1:57732/ws","health":"http://127.0.0.1:57732/health"}
```

On session end it prints `{"event":"ended","platform":"…","reason":"…"}`; `stderr` carries logs (`RUST_LOG=debug|info|off`).

## Standalone window (`--window`): frameless self-built window + custom title bar + collapsed toolbar

Bare `phonebeam` enables `--window` by default. The standalone version uses a self-built frameless WebView2 window (Rust `tao` 0.34 + `wry` 0.50, `src/desktop.rs`: `plain_window_builder()` uses `with_undecorated_shadow(false)` to drop the ~9px non-client shadow inset tao reserves for undecorated windows, then `.with_decorations(false).with_resizable(false)`); the window is sized from the device aspect ratio and centered in the system work area (automatically clear of the taskbar). The client area coincides exactly with the window frame (the `rect` and `client{dpr}` dimensions from `/window/info` match), and page content is flush with all four edges.

### Window architecture and fallback route

- **Main route: frameless WebView2**: Chrome `--app` is no longer used. Reason dropped: a Chrome `--app` window draws its own app-window title bar inside the client area; after removing `WS_CAPTION` from the Win32 window that bar still renders, producing a double title bar. All 7 Chromium feature flags were ineffective, so this route was abandoned.
- **Fallback: Chrome `--app`**: if WebView2 is unavailable or window creation fails, it falls back to the original Chrome `--app` path (`src/main.rs`: after `desktop::open(...)` fails, `spawn_app`). Both routes reuse the same page code and server behavior.
- **Picture fills the window**: the window adapts to the device aspect ratio (`phone_h = window height - 36`, `phone_w = round(phone_h × dw/dh)`) and the picture fills the content area; only when the page runs in a browser viewport beyond the device ratio are the leftover areas filled by a live blurred ambient canvas `canvas#ambient` (hidden before the first frame and in the empty state; only the dark gradient shows, no black blocks).

### Custom title bar and window endpoints

- **Title bar**: `#appbar` is 36px tall — device name + connection status dot on the left; settings / minimize / maximize (icon swaps to restore when maximized) / close on the right. Pressing the title bar is driven by page JS pointer events: it records `screenX/screenY` at `pointerdown`, and on each `pointermove` (only ≥3px counts as a drag, 16ms throttle) converts the DPR-scaled delta to physical pixels and sends `POST /window/rect`; on press it re-requests `GET /window/info` for a fresh rectangle as the baseline (the window may have been moved by the system or another caller). No Win32 move loop is used any more (the old `/window/drag` native drag endpoint has been removed); double-click goes through `/window/toggle-maximize`.
- **Window style**: only `WS_POPUP` is kept (no `WS_CAPTION/WS_THICKFRAME/WS_BORDER`); DWM gets `DWMWA_CORNER_PREFERENCE=DWMWCP_DONOTROUND` (1), `DWMWA_BORDER_COLOR=DWMWA_COLOR_NONE`, and `DwmExtendFrameIntoClientArea` with margins `{0,0,0,0}` (no frame extension, no rounded corners/border/shadow); together with `with_undecorated_shadow(false)` + `with_resizable(false)` at window creation (the latter stops tao's `WM_NCHITTEST` from swallowing the page's `.rz` handles), the client area == window rectangle with no transparent/translucent outer ring. The four-edge eight-corner `.rz` handles (`position:fixed; z-index:40`, in the DOM after `</main>` so `#stage` cannot clip them) resize via `screenX/screenY` deltas (when dragging the `w/n` edges the window origin moves with the pointer, so `clientX/Y` would freeze) + a live `/window/info` rectangle driving `POST /window/rect`, minimum 320×400.
- **Window endpoints** (same-origin check: mismatch of `Origin` / `Sec-Fetch-Site` returns 403; body >1 KiB returns 413):

| Endpoint | Method | Description |
|---|---|---|
| `/window/info` | GET | Returns `shell: "native"\|"chromium"`, `frameless`, `cornerPreference` (1 = `DWMWCP_DONOTROUND`), `maximized`, `minimized`, `rect`, `client{dpr}`, `hwnd`, `style` |
| `/window/minimize` | POST | Minimize (`IsIconic`) |
| `/window/maximize` | POST | Maximize |
| `/window/restore` | POST | Restore |
| `/window/toggle-maximize` | POST | Maximize / restore toggle |
| `/window/close` | POST | Close the window |
| `/window/focus` | POST | Bring the window to front |
| `/window/always-on-top` | POST | `{value}` → real `SetWindowPos(HWND_TOPMOST)`; persisted to prefs |
| `/window/remember` | POST | `{value}` toggles "remember window position/size"; persisted to prefs |
| `/window/rect` | POST | Sets the window outer-frame rectangle (physical pixels `{x,y,w,h}`): used by both title-bar drag movement and the four-edge eight-corner `.rz` handle resizing |

### Collapsed dock toolbar and position persistence

- **Collapsed by default**: only a small semi-circle button `#dock-fab` stays attached to the right edge (14×42, `border-radius:14px 0 0 14px`, `right:0;bottom:10px`, hover 19px); it no longer permanently covers the phone Dock.
- **Opens as a draggable overlay**: clicking the semi-circle opens `#side` (`position:fixed`, two-row 8-column grid, frosted blur + drag handle `#dock-grip`); the overlay position is written to `localStorage['pb.dock']={open,x,y}`, kept after reload, and clamped inside the window by `clampDock`. Clicking again or pressing Esc collapses it.
- **Esc priority**: settings panel → toolbar → session info → text bar → device back key.
- **Layered avoidance**: the AI panel, confirm bar and text input bar stack upward from the expanded toolbar without overlap; the empty state has no black edges either.

### Settings panel (title-bar gear): 5 real, effective items

1. **Always on top**: `POST /window/always-on-top {value}` → real `SetWindowPos(HWND_TOPMOST)`, persisted to prefs.
2. **Remember window position and size**: `POST /window/remember {value}`, persisted to `%LOCALAPPDATA%\PhoneBeam\window.json`; the next launch opens with the saved outer-frame rectangle (client area == outer rectangle, so no insets need subtracting). Iconic-state fake rectangles (`-32000,-32000` / 199×34) are filtered out on save (`usable_rect()` + `IsIconic`, with a fallback check in `save_rect`).
3. **AI service config**: button that lazily loads `/ai.js` and then opens the AI settings panel (shared `async function ensureAIPanel()`; opens after mounting; on failure toasts "AI 模块加载失败").
4. **Shortcuts help**: Esc collapses toolbar/back, Backspace deletes, Enter confirms, wheel scrolls, right-click back, double-click title bar maximizes, volume buttons press-and-hold for continuous adjustment.
5. **Version info**: live `PhoneBeam v<version> · port · window handle · window style · frameless yes/no · corner preference <DWM enum value>` (fixed at `1` = `DWMWCP_DONOTROUND` after the outer-frame fix) `· device name`. `<version>` comes from `/window/info`'s `version` (compile-time `CARGO_PKG_VERSION`); `package.json`, `Cargo.toml` and `Cargo.lock` are kept in sync by `scripts/set-version.mjs`, and the publish workflow bumps all three to the same version before building, so `phonebeam version`, `/window/info` and the settings panel report the exact npm release version.

### Embed and tab mode are unaffected

`?embed=1` stays picture-only: `html.embed` forces-hides `#appbar`, `#dock-fab`, `.rz`, `#settings`, `#dock-grip`; the embed page never runs `bootWindowShell()` (`if (!isApp) return`), never requests `/window/info`, and never loads `/ai.js`. Browser tab mode (`--open`) is unaffected too.

### Known limit: multiple instances on one machine

If another host program embedding this binary runs on the same machine (it ships its own `phonebeam.exe`), it may periodically spawn its own capture process to grab the same ADB device, and minimize other `phonebeam.exe` windows — interrupting the stream and putting windows into iconic state. This is not a logic defect of this program, but when running multiple instances on one machine, use a different port / file name. On iOS, a second instance using the same iPhone likewise fights over the DisplayService stream: since v0.1.14 this program no longer exits — it shows "连接中断，正在重连…" and automatically resumes picture and input once the other instance releases the device (measured recovery within ~1–2 s).

**Fourth-round real-device acceptance summary (2026-12-18, Windows 11 + ONEPLUS A6000 real device + iPhone real device; real OS mouse input + pixel comparison against the real window; acceptance artifacts are not stored in the repository)**:

- **No transparent outer frame**: `rect` and `client` from `/window/info` match exactly (Android 586,6 363×804; iPhone 351×802; maximized 0,0 1920×1020), `cornerPreference:1` (`DWMWCP_DONOTROUND`), `style:0x960B0000`; the window's four corners and four edges are page content directly, with no white/translucent outer ring (the old build had a 9px L/R/B and 1px T non-client white edge at the same pixels).
- **Title-bar drag** (real mouse, 100×60 CSS px displacement, dpr 1.25): window 479,120 577×802 → 604,195, dx=125 / dy=75 physical pixels, zero error.
- **Four-edge eight-corner `.rz` handle resize**: all eight directions (n / s / e / w / nw / ne / sw / se) tested one by one (30 CSS px ≈ 37–38 physical px), all effective; the top 4px hits `.rz-*`, the rest of the title bar hits drag.
- **Maximize / restore**: real click on `#ab-max` → 0,0 1920×1020 (`maximized:true`, icon switches to restore) → click restore back to 479,120 577×802; double-clicking the title bar maximizes/restores the same way.
- **Toolbar / settings**: semi-circle `#dock-fab` click opens, `#dock-grip` drags and writes `pb.dock`, Esc collapses; the gear opens the settings panel and Esc closes it; the "AI service config" entry opens the AI settings panel.
- **Platform coverage**: both Android and iPhone real devices went through main window (collapsed by default), toolbar open / dragged / Esc collapse, settings panel, AI settings panel and maximized states.

Control-bar buttons (shown/hidden automatically per platform):

| Group | Buttons |
|---|---|
| Navigation | Home, Back, Recents |
| Audio | Volume + (hold to repeat), Volume − (hold to repeat), Mute (Android) |
| Device | Power, Rotate (Android), Notifications (Android), Quick Settings (Android), Soft keyboard (iOS), Wake (iOS), Paste (iOS) |
| Tools | Text input (floating input bar in the mirror window, Enter to send), Screenshot PNG (composited for current rotation), Fullscreen (on the mirror window), Force keyframe, Session info & shortcuts (modal in the mirror window) |

Mouse / keyboard: left click = tap, left drag = swipe, wheel = scroll, right click = back; `Esc` = back, `Enter` = enter, `Backspace` = delete.

> iOS has no system back key: `back` maps to the left-edge back gesture and `recents` maps to double-click Home. Unknown iOS keys are ignored silently.

## Embedding in any project

### 1) `<phone-beam>` web component (recommended, 2 lines)

```html
<script src="http://127.0.0.1:PORT/embed.js"></script>
<phone-beam style="width:360px;height:760px"></phone-beam>
```

- Without a `ws` attribute it connects to `/ws` on the host that served `embed.js`; for multiple sessions set `ws="ws://127.0.0.1:OTHER_PORT/ws"`. Script-tag `data-ws` and `window.PHONEBEAM_WS` are also honored.
- The `:host` defaults to `width:min(100%,420px); aspect-ratio:9/19.5; max-height:100vh` (no longer requires a parent with an explicit height); hosts can override with explicit width/height.
- Zero dependencies, Shadow DOM isolation, auto-fits the container, handles rotation; the legacy tag `<phone-bridge>` remains as a compatible alias.
- Properties / methods: `el.status` (`{ ready, state, fps, idle, decoded, frames, config, error }`), `el.wsUrl`, `el.send(obj)`, `el.key('home'|'back'|'recents'|'power'|'volume_up'|'volume_down'|'mute'|'rotate'|…)`, `el.tap(x,y)`, `el.swipe(x1,y1,x2,y2,ms)`, `el.text('…')`, `el.keyframe()`.
- Events: `ready` (detail = config), `stats` (detail = `{fps,idle,decoded}`, once per second), `error`, `ended`.
- Use the custom tag directly in React/Vue (e.g. `<phone-beam style={{width:360,height:760}} />`).
- With `<script type="module">`, a bundler (Vite/webpack), or a host that self-hosts/copies `embed.js`, the browser cannot infer the PhoneBeam port from the script URL: pass `ws="ws://127.0.0.1:PORT/ws"` explicitly (or `data-ws` / `window.PHONEBEAM_WS`).
- The host CSP must allow `ws://127.0.0.1:PORT` in `connect-src` (and `http://127.0.0.1:PORT` in `script-src`, plus `/ai.js` if `createAI` is used). When blocked, the component now shows a concrete error overlay and emits `error` instead of hanging on "connecting…".

> **Picture not showing after embedding?** Check the host height first: iframes need `height` or `aspect-ratio` (browsers default an iframe to 150px tall); `<phone-beam>` uses a 9:19.5 default ratio when unsized, but a parent with `height:0`, `overflow:hidden`, or `display:none` will still clip it. Cross-origin WebSocket is not Origin-restricted, so no extra CORS setup is needed; browser autoplay policy does not affect decoding (WebCodecs + canvas needs no autoplay gesture). See [examples/host-integration](examples/host-integration/README.md) for a real host example and troubleshooting table (verified at 1440×960 and 480×900 narrow widths).

### 2) One-line iframe (no code)

```html
<iframe src="http://127.0.0.1:PORT/?embed=1" style="width:360px;height:760px;border:0"></iframe>
```

`?embed=1` shows the picture only and never displays any control bar (no header, title bar, semi-circle button, toolbar, resize handle, settings panel, or AI panel/confirm bar/text bar); even if `?app=1` is also present, no controls appear. Touch, wheel, right-click back, and keyboard keys still work. The host must give the iframe a height (or `aspect-ratio`, e.g. fluid layout); the embedded page never loads `/ai.js` unless the host explicitly calls `createAI()`.

### 3) npm package: Electron / Node main process

```bash
npm install phonebeam
```

```js
// CommonJS
const { startPhoneBeam, listPhoneDevices } = require('phonebeam');

const devices = await listPhoneDevices();          // { devices: [{ platform, id, name, state }] }

const session = await startPhoneBeam('ios');       // or 'android'
// session.url   → http://127.0.0.1:<port>/          (browser demo page)
// session.embed → http://127.0.0.1:<port>/?embed=1  (picture-only iframe / <webview>, no header/title bar/toolbar/control bar)
// session.ws    → ws://127.0.0.1:<port>/ws          (<phone-beam ws={session.ws}>)
// session.port / session.device / session.platform / session.id / session.child

session.onEnded((reason) => { /* device disconnected; decide whether to restart */ });
session.stop();
```

```ts
// TypeScript: npm/index.d.ts ships with the package
import { startPhoneBeam, type PhoneBeamStartOptions } from 'phonebeam';
const session = await startPhoneBeam('android', { maxSize: 1280, fps: 60, bitRate: 8_000_000 });
```

`startPhoneBeam(platform, options)` accepts: `exe`, `serial`, `port`, `maxSize`, `bitRate`, `fps`, `window`, `open`, `log`.
The returned Promise resolves after the `ready` event; on failure it rejects with the last lines of stderr. The legacy API name `startPhoneBridge` still works.
For iframe / `<webview>` embedding use `session.embed` (`?embed=1`: picture only, no controls); `session.url` is the full demo page with header and toolbar.
Binary lookup order: `options.exe` → `PHONEBEAM_EXE` env var → bundled `npm/bin/phonebeam.exe` (Windows x64) → repo `target/{release,debug}` → `phonebeam` on `PATH`.

The npm package also exports the browser web component (`npm/embed.js`, byte-identical to the standalone `embed.js`, with `npm/embed.d.ts` types). Bundler projects can import it and connect via the `ws` attribute to `session.ws`:

```js
import 'phonebeam/embed.js'; // or 'phonebeam/embed' (exports: "./embed.js" / "./embed")
```

```html
<phone-beam ws="ws://127.0.0.1:PORT/ws" style="width:360px;height:760px"></phone-beam>
```

### 4) Direct WebSocket + WebCodecs (fully custom UI)

Connect to `ws://127.0.0.1:<port>/ws`:

```
server → client text:
  {"type":"config","platform":"android|ios","device":"…","codec":"avc1.640020|hvc1.…","mime":"video/avc|video/hevc",
   "description":"<base64 avcC/hvcC>","width":606,"height":1280,"rotation":0}
  {"type":"size","width":…,"height":…}
  {"type":"rotation","degrees":90}
  {"type":"status","state":"…","detail":"…"}
  {"type":"error","message":"…"}
  {"type":"ended","reason":"…"}

server → client binary frame:
  [u8 0x01][u8 keyframe 0|1][u64 BE pts_us][AVCC / HVCC sample]

client → server text:
  {"type":"tap","x":0.5,"y":0.5}
  {"type":"swipe","x1":…,"y1":…,"x2":…,"y2":…,"duration_ms":200}
  {"type":"key","name":"back|home|recents|power|volume_up|volume_down|mute|enter|delete|rotate|notifications|quick_settings|keyboard|wake|paste|…"}
  {"type":"text","text":"hello"}
  {"type":"scroll","x":…,"y":…,"dx":0,"dy":-1}
  {"type":"keyframe"}
```

Coordinates are normalized `0..1` in "display orientation". `GET /health` returns counters and current state (codec, size, frame counts, errors, etc.).
The collapsed dock toolbar shares the same WebSocket as the picture, so there is no extra connection or decoding overhead. `src/web/embed.js` and `src/web/index.html` are two complete reference implementations.

## AI Control

On top of mirroring and manual control, PhoneBeam ships an **optional, model-pluggable, disabled-by-default** AI control layer: expand the toolbar and open the AI panel in the standalone window to drive the real device with natural language, or use a lightweight JS API in your own embedded project. No model weights or vendor SDKs are bundled; model requests go straight from the browser to the OpenAI-compatible endpoint you configure (or to a host-provided `proxyUrl`). The Rust core does not proxy model traffic.

### Standalone AI panel (`?app=1`)

- The AI engine loads only in the standalone window (`phonebeam` enables `--window` by default; the page carries `?app=1`). Its entry is the AI icon button in the expanded toolbar (the settings panel's "AI service config" item also lazily loads `/ai.js` before opening the AI settings panel); clicking it opens a frosted dark panel stacked above the toolbar. The panel, confirm bar and text bar are positioned upward layer by layer from the toolbar top by `syncDock()` (starting 10px above, 8px between layers), so they never overlap each other or the toolbar; expanding the log reflows in real time.
- The panel supports single-step actions (e.g. "tap the login button") and multi-step tasks (e.g. "open Settings, go to WLAN"), with a goal input, run/stop, mode selection (confirm / auto / dry-run), step log, and error messages.
- The first open shows a privacy notice: AI sends the current screenshot to the configured model service; you confirm before continuing. The current provider stays visible while a run is active.
- Double-pressing `Esc` (twice within 800ms) stops the run immediately; a single `Esc` keeps the existing "back to phone" behavior. On stop, the pending command queue is cleared and no further device input is sent.
- Control consistency (§15): every device action forces a fresh capture and consumes its own single-use frame ticket before dispatch (control epoch / frame generation / size checks, grayscale MAD ≥ 12 ignoring the top 5% status bar, black-frame rejection, 3000ms age). When a slow model takes over 3s, an expired ticket is refreshed once only if the fresh frame passes every safety check and MAD < 12 proves the screen is unchanged; a changed screen still rejects as `stale-coordinates` without clicking, and the old ticket is never replayable. Stop / reconnect / manual canvas click, wheel, keyboard or text input invalidates pending tickets immediately. RepeatGuard and LoopGuard block repeated unchanged actions and A→B→A→B ping-pong with corrective feedback.
- Post-action settle waits for a new changed frame plus a 320ms quiet window (up to ~1500ms; timeout never replays the old command). `find_tap` paginates automatically with a bounded number of scrolls (default 5; stops early at bottom/revisited pages); vertical swipe/scroll amplitude is clamped to ±0.245 with the duration formula (`preciseScroll` can be disabled in advanced settings); `pinch CX CY R1 R2 [MS]` works on Android while iOS explicitly returns unsupported; `type` is limited to 128 UTF-16 code units and rejects newlines/control characters.
- Advanced settings (zero overhead by default): `annotate` is `none | grid | som` (only the copy sent to the model is marked, never the source image); `findMaxScrolls` 0..10; `preciseScroll` on by default; `memory.enabled` (per-app local layout memory) and `debugArtifacts.enabled` (step screenshots/tree/metrics artifacts) are off by default — when off their endpoints return 403 with zero files written and zero network requests.
- The standalone window exposes the same controller via `window.__phoneBeamBridge` for console debugging.

### Embedded API (`embed.js` / `<phone-beam>`)

- `?embed=1` always shows the picture only: it does not load `/ai.js`, makes no AI network requests, and renders no AI panel or confirm bar; even with `?app=1` also present, no control bar or AI UI appears.
- The `<phone-beam>` element renders only a canvas by default and exposes lightweight methods on demand; the AI engine (`/ai.js`) is loaded lazily only when the host calls `createAI()`.

```js
const snap = await el.snapshot({ maxEdge: 1024, quality: 0.72 });
// snap: { dataUrl, width, height, rotation, seq, gray? }

el.longPress(x, y, durationMs = 650);   // long press, duration clamped to 300..3000ms
el.scroll(x, y, dx = 0, dy = 0);

const ai = await el.createAI({
  planner:  { provider: 'openai-compatible', baseUrl, model, apiKey },
  locator:  { provider: 'auto', manina: { url, apiKey }, vision: { baseUrl, apiKey, model }, timeoutMs: 8000 },
  decider:  { provider: 'heuristic', baseUrl: '', apiKey: '', model: '' },
  limits:   { maxTurns: 8, maxSeconds: 120, maxCommandsPerTurn: 6, waitAfterActionMs: 1500, maxConsecutiveNoChange: 2 },
  mode: 'confirm',                        // 'dry-run' | 'confirm' | 'auto'
  onConfirm: async (summary, cmd) => true, // missing callback denies high-risk actions by default
});
await ai.run('Open Settings, go to WLAN');
ai.stop();
```

`PhoneBeamAI` controller methods: `run(goal, options?)`, `stop()`, `findTap(description)`, `configure(config)`, `on(event, handler)`, `exportMetrics()`; `state` is one of `idle | planning | acting | waiting | confirming | done | stopped | error`. Full type declarations are in `npm/index.d.ts`; the AI engine version is `AI_VERSION = '1.0.0'`.

### REST endpoints (local `127.0.0.1`)

| Endpoint | Method | Description |
|---|---|---|
| `/ai.js` | GET | AI engine entry ES module (`export * from './ai/entry.js'`), loaded on demand |
| `/ai/<name>.js` | GET | Whitelisted AI ES modules (entry / commands / stream-guard / frame / providers / safety / telemetry / engine / ui / ticket / guards / settle / find / annotate / memory / debug-artifacts); anything else returns 404 |
| `/ai/settings` | GET | Current AI config; `{ "configured": false }` when unset; API keys are masked in the response |
| `/ai/settings` | PUT | Save config (body ≤ 64 KiB, same-origin check, schema validation); keys are never logged, put in `/health`, or embedded in error messages |
| `/ai/memory` | GET/POST/PUT/DELETE | Per-app local layout memory (off by default; 403 and zero writes when off; device id stored as salted hash, records ≤128 KiB, revision/locked conflict 409, sensitive content rejected) |
| `/ai/debug-artifacts` | POST | Step debug artifacts (off by default; 403 and zero directories when off; when on writes `%TEMP%/phonebeam-ai-debug/<runId>/`, filename allowlist, path-traversal/secret-text rejection, keeps latest 10 runs/≤50 MiB) |
| `/ui-tree` | GET | Android local UI tree (`uiautomator dump` + `cat` in one round trip, 2500ms total timeout); failure/timeout/locked screen returns 204; iOS returns 501 |

### Planner config and safety gate

- **Planner**: defaults to an OpenAI-compatible endpoint (OpenAI / DeepSeek / OpenRouter / Ollama / LM Studio / vLLM, etc.), streaming SSE via `POST {baseUrl}/chat/completions`; a `proxyUrl` can route through a compatible proxy. The locator supports `auto` (Android UI tree → visual grounding), `manina`, and `vision`; the decider defaults to local `heuristic` and can be swapped for a model.
- **SafetyGate**: every AI action is evaluated before it goes to `/ws`, returning `allow | confirm | deny`:
  - **Hard deny**: out-of-range coordinates, illegal verbs / overlong text, typing into a password field, `power` / lock-screen actions, device not streaming, repeated taps at the same coordinate with no change, commands queued after stop or timeout.
  - **Needs confirmation**: risk-word hits such as send / submit / delete / pay / transfer / buy / install / uninstall / reset / erase / log out / authorize / call, a `type` containing a newline, or a submit action followed by `key enter`; the standalone window shows a confirm bar at the bottom center (action summary, 30s countdown, cancel / confirm), and timeout counts as denial.
  - **Modes**: `dry-run` plans and logs only, sending no device input; `confirm` (default) gates risky actions; `auto` can only be enabled explicitly in the standalone window and cannot bypass the mandatory-confirmation list. In embedded mode, without an `onConfirm` callback, `confirm` degrades to `deny`.
- **Prompt-injection defense**: on-screen text, accessibility labels, and OCR results are untrusted data and must not rewrite the user goal; attempts to access tools, leak keys, or act outside the goal are ignored and logged.

### Disabled by default and privacy

- AI is off by default: with no model configured there are no timers, screenshot encoding, or network requests; `?embed=1` loads zero AI resources. `memory.enabled` and `debugArtifacts.enabled` stay off by default; when off their HTTP endpoints return 403 and create no directories/files, and `annotate` defaults to `none` (no canvas).
- Only the current frame (and UI text when necessary) is sent; no history of images and no continuous screen relay. The API key goes only to the configured model endpoint or `proxyUrl`; it is never logged, put in `/health`, or passed in a URL parameter.
- `/ai/settings` is same-origin only and, like `/ws`, binds to `127.0.0.1` only. The first version does not include cloud task storage, accounts, or remote public exposure.

### Quick start

```powershell
phonebeam android --open
# After the page opens, expand the toolbar and click the AI button (or "AI service config" in the settings panel); or in the console:
#   const ai = await window.__phoneBeamBridge.createAI({ planner: { ... }, mode: 'dry-run' });
#   await ai.run('Open Settings, go to WLAN');
```

In an embedded project you can also call `snapshot()` first, connect your own backend / model, and reuse the existing `tap / swipe / key / text` methods; call `createAI()` when you want the built-in agent loop.

## Architecture and performance

```
Android phone ──adb──▶ on-device capture service (H.264) ──┐
                                                           ├─▶ tokio capture task ─▶ Hub broadcast ─▶ minimal HTTP/WS server ─▶ browser WebCodecs decode ─▶ picture fills frameless window + custom title bar + collapsed dock toolbar (single window)
iPhone        ──USB──▶ DisplayService (HEVC) ──────────────┘         ▲                                                             │
                                                                    └──────────── touch / keys / text / wheel ◀───────────────────┘
```

- **Size**: release binary **3.40 MiB (3,566,080 B)**, up +269,824 B (+8.2%) from the previous Chrome `--app` baseline of 3,296,256 B, still inside the 3.5 MiB budget; down ~65% from the earlier axum build at 8.63 MB. Dependencies: tokio/bytes/serde/serde_json/base64/log + local protocol implementation + idevice; this round adds `tao` 0.34 / `wry` 0.50 and the `advapi32` system library.
- **HTTP/WS server**: `src/server.rs` is a tiny hand-written implementation (HTTP/1.1 parsing, built-in SHA-1 for the RFC6455 handshake, 7/16/64-bit frame lengths, masking, fragmentation, ping/pong/close, 1 MB frame cap).
- **Frame path**: decoded AVCC/HVCC samples get only a 10-byte header and are written straight to TCP via the Hub broadcast with `TCP_NODELAY`; no transcoding, no re-muxing.
- **Frontend**: WebCodecs `VideoDecoder` + `optimizeForLatency`, `ctx.drawImage(frame, 0, 0)` straight to canvas; the canvas uses `{ alpha: false, desynchronized: true }` to reduce compositing latency. `?app=1` is the cohesive standalone window (zero padding, aspect-ratio-fit picture; `canvas#ambient` fills viewport leftovers with a live blurred frame; custom title bar + collapsed draggable frosted toolbar; text bar / AI panel / confirm bar stacked upward; placeholder canvas hidden in the empty state); the toolbar shares the same WebSocket as the picture, adding no extra connection or decoder. The FPS figure counts decoded frames per second: Android shows 0 frames / 0 decoded fps when static and iOS ~20 fps idle are system characteristics (not stutter); both approach 60 fps while content changes.
- **Frontend size**: readable sources stay in `src/web/` (Node tests import them directly); `node scripts/minify-web.mjs` uses esbuild to generate `src/web/dist/`, which Rust embeds at compile time. This round's dist totals 74,307 B (index.html 59,306 B, embed.js 15,001 B); AI JS still loads on demand from `src/web/ai/*`.
- **Low-latency path**: Android defaults to `--fps 0` (no software pacing, avoiding 60 Hz frames dropped at the 16.67 ms boundary); the Android video socket uses a 256 KiB buffered reader and a single-scan NAL length conversion; WebSocket video frames are written with vectored I/O (no per-frame payload copy), and loopback links enable quick ACK.
- **iOS input**: HID injection; back = left-edge gesture, recents = double-click Home, wheel = short swipe gesture; hvcC is re-parsed only on parameter-set frames.
- **Developer Mode**: `src/devmode.rs` queries/triggers via Apple's AMFI service; fixes an `early eof` caused by reusing the connection (opens a fresh AMFI connection per request).

Measured baseline (2026-12-18 fourth round, Windows 11 + ONEPLUS A6000 real device + iPhone real device, USB online, iOS 27.0, port 18098): the standalone is a frameless self-built window whose client area coincides exactly with the window frame (`/window/info` returns `shell:"native"`, `frameless:true`, `cornerPreference:1`, `style:"0x960B0000"`, and `rect` matches `client` in size: Android 363×804, iPhone 351×802, maximized 1920×1020), with no native title bar; no DWM rounded corners / border / frame extension, the window's four corners and four edges are page content directly, with no transparent or translucent outer ring. The title bar is dragged by JS pointer events (100×60 CSS px displacement → 125×75 physical px, zero error), the four-edge eight-corner `.rz` handles resize (all eight directions verified one by one), double-click maximize/restore, minimize (`IsIconic=true`) and close all work. The toolbar starts as the semi-circle only (`dock-open` absent, `#side display:none`); click to open; drag to y=150 and persist `pb.dock={"open":true,"x":31,"y":150}`; it stays at (31,150) after reload; Esc collapses it. While collapsed, a real OS mouse click on the phone Dock "phone" icon moves focus from `net.oneplus.launcher` to `com.android.dialer/com.oneplus.contacts.activities.OPDialtactsActivity`. Settings: on-top writes prefs and `info.alwaysOnTop=true`; remember-window writes prefs and the outer frame stays 700,120,420×800 across two restarts; the AI entry really opens the AI settings panel; version info shows port/handle/style/corner preference (1) live. FPS (12×1s sampling + continuous adb swipes): third round `?app=1` idle avg **59.82** (sd 0.54, min 58.8), AI fake provider + dry-run avg **59.38** (sd 3.95, min 52.7); fourth-round recheck (frame pipeline unchanged) `?embed=1` idle avg **59.05** (sd 2.13, min 52.7), `?app=1` AI fake provider + dry-run avg **59.75** (sd 0.59, min 58.7) — the same level (differences are environmental noise).

## Repository layout

```
phonebeam/
├─ Cargo.toml / Cargo.lock
├─ package.json              npm package (name: phonebeam, bin: phonebeam, types)
├─ LICENSE                   GPL-3.0-only
├─ README.md                 Simplified Chinese docs
├─ README.en.md              English docs
├─ src/
│  ├─ main.rs                Rust core CLI: single-device auto pick, android/ios/list/probe/devmode, standalone window launch (desktop::open falls back to Chrome --app), profile cleanup (non-interactive)
│  ├─ desktop.rs             Frameless WebView2 window (tao 0.34 + wry 0.50, decorations(false) + with_undecorated_shadow(false) + with_resizable(false)): client area == outer rectangle, always-on-top, remembered geometry, /window/* endpoints
│  ├─ server.rs              Hand-written HTTP/1.1 + WebSocket server (routes /, /embed.js, /health, /ws)
│  ├─ session.rs             Hub: stream broadcast, counters, VideoConfig
│  ├─ android.rs             Android capture & control
│  ├─ ios.rs                 iOS DisplayService + HID input
│  ├─ devmode.rs             iOS Developer Mode status/reveal/enable/accept
│  ├─ codec.rs               avcC → codec string, hvcC → codec string
│  └─ web/
│     ├─ index.html          Self-contained demo page + cohesive standalone window (?app=1: full-bleed picture, live ambient, custom title bar, collapsed draggable dock toolbar, avoidance stack) + embed mode (?embed=1 pure picture)
│     └─ embed.js            Zero-dependency <phone-beam> web component (GET /embed.js)
├─ npm/
│  ├─ cli.js                 npm `phonebeam` entry: outer multi-device menu + forwarding to the native binary
│  ├─ index.js               startPhoneBeam / listPhoneDevices / resolveExe
│  ├─ index.d.ts             TypeScript types
│  ├─ embed.js               Browser <phone-beam> bundle (byte-identical to dist/embed.js)
│  ├─ embed.d.ts             <phone-beam> / PhoneBeamElement type declarations
│  └─ bin/                   Native binary placed at npm pack time (gitignored)
├─ examples/host-integration/ Real host example (`<phone-beam>` + `?embed=1` iframe + integration/troubleshooting guide)
├─ scripts/prepack.js        npm prepack: copies target/release binary into npm/bin and syncs embed.js
├─ resources/third_party/    Third-party Android capture component (license and SHA256 checksums kept in original directory layout)
└─ vendor/                   Local protocol implementation (GPL-3.0-only)
```

## Verification and known limits

Verified (Windows 11 + ONEPLUS A6000 real device + iPhone real device, iOS 27.0):

- `cargo test --release` passes (SHA-1 handshake vector, AVCC/HVCC codec strings).
- **iOS stream auto-reconnect (2026-12-19, round 5, v0.1.14)**: iPhone 13 real device (iOS 27.0, HEVC 1170×2532), standalone window on port 18098 streaming with the screen unlocked and awake. The break was produced by briefly launching a second `phonebeam.exe` on the same iPhone and letting it exit: after ~8.8 s the session entered `reconnecting` (page overlay "连接中断，正在重连…" + detail, status dot `dot warn`, title bar "重连中…", `/health` `error` stayed `null`), and ~1 s later the first backoff retry succeeded (~10.3 s back to `streaming`, `frameGeneration` 5→6; the fresh `config` cleared the overlay and restored `dot ok`); after the second instance was stopped the stream stayed `streaming` (frames 2811 at 120 s, no error) while the process and window never closed. HID input worked after recovery: tap on the Dock phone icon (0.14, 0.94) then the home key gave window pixel diffs A→B **84.2%** (24,612/29,232), B→C **84.2%** (24,605/29,232), A→C **0.1%** (16/29,232). A 60 s continuous-contention run auto-reconnected 4 times and stabilised once released; the log shows `WARN phonebeam::ios: ios session: stream interrupted (...); ... retrying in 1s (attempt 1)` followed by a new `screen: RTP stream <new ssrc>`. Regression: `cargo test --release` **54/54** (including 6 iOS reconnect unit tests + 1 session-state test; after isolating the `ai_debug` tests' shared temp dir — a pre-existing intermittent clash — 20 consecutive full runs passed), `npm test` **292/292** (new `tests/ios-reconnect.test.mjs`, 6 items), `embed-test` **14/14**, `app-test` **19/19** (both against the new Android build on port 18099); Android (new 0.1.13 build) standalone `/window/info` `version: 0.1.13`, `rect == client` 586,6 363×804, `frameless:true`, `cornerPreference:1`, `/health` streaming. Acceptance window screenshots stayed in the system temp directory only and were all deleted; nothing is committed.
- Android device (2026-12-18 fourth round, `ONEPLUS A6000`): a frameless self-built WebView2 standalone window; the picture adapts to the device aspect ratio and fills the content area flush with all four window edges; the title bar is custom-drawn (device name + status dot + settings/minimize/maximize/close), and the toolbar defaults to a collapsed semi-circle button in the bottom-right corner that opens into a draggable overlay; `?embed=1` stays picture-only. Real-device interaction: no native title bar, no DWM rounded corners / border / frame extension (`style 0x960B0000`, `frameless:true`, `cornerPreference:1`, `rect` and `client` match exactly, the window's four corners and four edges are page pixels); title-bar drag (page JS pointer + `POST /window/rect`, 100×60 CSS px → 125×75 physical px, zero error), double-click maximize/restore, minimize (`IsIconic=true`), close and four-edge eight-corner `.rz` resize (all eight directions effective) all work; the toolbar starts as the semi-circle only, opens at a drag to (31,150) persisted to `pb.dock`, stays after reload, and collapses on Esc; while collapsed, tapping the phone Dock "phone" icon moves focus from `net.oneplus.launcher` to the dialer; on-top, remember-window, AI entry and version info all verified. Regression: `npm test` **281/281**, `cargo test --release` **46/46**, `tests/app-layout.test.mjs` 14/14, API 29/29, embed 14/14, standalone app 19/19, real host 24/24, npm package form 5/5, Android §15 7/7, slow gateway 7/7, real `gpt/auto` standalone 7/7 + embedded 8/8.
- Fourth-round standalone acceptance (2026-12-18): release binary **3,566,080 B** (3.40 MiB; +269,824 B / +8.2% vs the previous Chrome `--app` baseline 3,296,256 B, ≤3.5 MiB, 103,936 B headroom); `src/web/dist` index.html 59,306 B, embed.js 15,001 B, total **74,307 B** (AI JS loaded on demand from `src/web/ai/*`). FPS (12×1s sampling + continuous adb swipes): third round `?app=1` idle avg 59.82 (sd 0.54, min 58.8) / AI fake provider + dry-run 59.38 (sd 3.95, min 52.7); fourth-round recheck (frame pipeline unchanged) `?embed=1` idle avg 59.05 (sd 2.13, min 52.7), `?app=1` AI fake provider + dry-run avg 59.75 (sd 0.59, min 58.7). The iPhone was online over USB this round (iOS 27.0, port 18098); the frameless window, outer-frame removal (`rect` == `client`), title-bar drag, collapsed toolbar and settings panel were all verified on the real device.
- Multi-device: with Android and iPhone connected, bare `phonebeam` lets the outer Node CLI list both and wait for input; entering `2` selects the iPhone and opens the standalone windows; running the Rust core directly with multiple devices prints the device table and exits with code 2 without reading stdin.
- iOS device historical baseline (pre-redesign, iPhone 13, iOS 27.0): HEVC `hvc1.1.C0000006…` 1170×2532 decodes; the standalone window automatically switches to iOS control-bar buttons (soft keyboard / wake / paste; mute / rotate / notifications / quick settings hidden); volume, text input, and PNG screenshot download all succeed; idle ~20 fps (standby cadence, UI shows "still"), continuous horizontal swipes measured 49–57 decoded fps (mean 50); earlier direct-WS steady 59–61 fps. In the third round (2026-12-18) the iPhone was online over USB (iOS 27.0, port 18098); the frameless window, title bar, collapsed dock toolbar and settings panel were all verified on the real device.
- Embedding: `?embed=1` and the `<phone-beam>` custom element (including the legacy `<phone-bridge>` alias) decode video in Chromium; `startPhoneBeam` / the packed CLI were tested in a temporary project; importing the npm package's `phonebeam/embed.js` via an import map streams frames and lazy-loads `/ai.js`.
- Embedding display fix (2026-12-18): fixed the component's default height collapse (`contain:strict` with no default ratio made hosts see only a black strip), empty `document.currentScript` under `<script type="module">`/bundled scripts (broke WS derivation and `createAI`), wrong `/assets/ws` inference when a host self-hosts `embed.js`, and silent retry loops when CSP `connect-src` blocks WebSocket. Regression: Node 267/267 at the time (274/274 after the redesign), Rust 44/44, API 29/29, embed 14/14, standalone app 19/19, real-host E2E 24/24 (1440×960 and 480×900 narrow), npm-package-form E2E 5/5, Android §15 7/7 + slow-gateway 7/7, iPhone §15 16/16; decoding also works in Chrome without the autoplay flag (`decoded>0`).
- Real-model regression (2026-12-18, `gpt/auto` on the local test gateway; test config and keys are not committed): directly confirmed OpenAI Chat Completions SSE streaming HTTP 200 and `image_url` vision (accurate coordinates on a real phone screenshot); Android standalone **7/7** (19.3s), Android embedded **8/8** (59.7s), iPhone standalone **4/4** (36.1s), iPhone embedded **5/5** (90.5s), all with real screenshots + real multi-step model actions and no denied steps. The gateway wrapped vision JSON as `<escape>{...}</escape>`; `parseVisionPoint` now extracts the first balanced JSON object and rejects `null` coordinates (covered by a new unit test). The earlier `runcomputer/...` 502 was not reused or counted as acceptance.

Known limits:

- **iOS stream auto-reconnect (v0.1.14)**: the reconnect loop only starts if the session has already shown at least one frame (received the first `config`); a failed very first connection (no frame yet) still errors out as before, so CLI/scripts notice an untrusted, locked or DDI-failing device immediately. Reconnect has **no attempt limit**: backoff 1s → 2s → 4s → 5s, then every 5 s until the stream recovers or the process exits. While reconnecting `/health` reports `state: "reconnecting"` (the previous `config` is kept, `error` stays `null`), and newly connected WS clients get that `status` first. Each attempt re-runs `Link::usb` / `screen()` / `Hid` / `watch::orientation` / `mirror::stream`; the old link, HID and async tasks are dropped with the attempt and no background task is spawned; `ready` fires only once, on the first frame. When the iPhone is left on a static Home Screen, DisplayService pauses frames (only RTCP keepalive continues): the picture freezes but the state stays `streaming` and **no** reconnect is triggered (there is no picture watchdog); it resumes naturally on touch/swipe/app switch — normal iOS behavior; apps with animation stream at a steady 60 fps.
- **External immutable limits (no unpublish, no rewriting published content)**: old npm versions (≤0.1.12) ship a tarball whose binary still reports `phonebeam 0.1.0` and whose bundled README is the old text; published content is immutable and is neither rewritten nor unpublished. GitHub's caches for old commit SHAs (page/raw/API, including residual screenshot caches for pre-rewrite SHAs) cannot be purged by this repository and only expire naturally; old commit objects kept by forks/clones/caches made before the history rewrite can likewise not be reclaimed.
- **Android screen-off**: with the screen locked/Doze, the adb tunnel may time out (os error 10060); keep the screen on or run `adb shell svc power stayon usb`. Gestures cannot unlock a numeric PIN lock screen; that's normal system behavior.
- **iOS first connection**: automatic DDI installation can be slow (120s timeout applied); keep the phone unlocked. If the iPhone has not trusted the computer, `list` still shows it with state `unpaired`.
- **Standalone window and force-kill**: `q` / `Ctrl+C` broadcasts `ended`, so the standalone window closes itself and the throw-away profile is deleted. If the process is killed abruptly, the window stays showing reconnect; close it and the next launch cleans stale profiles. If WebView2 is unavailable or window creation fails it falls back to the Chrome `--app` path; if neither works it falls back to the default browser tab (same cohesive UI).
- **Multiple monitors**: the window is centered in the primary display's work area (automatically clear of the taskbar); drag it to another display if you prefer.
- **Multiple instances on one machine**: if another host program embedding this binary runs on the same machine (it ships its own `phonebeam.exe`), it may periodically spawn its own capture process to grab the same ADB device and minimize other `phonebeam.exe` windows, interrupting the stream and putting windows into iconic state. Run multiple instances with a different port / file name; during acceptance, kill the other capture child process by exact command-line match and copy this program to a different file name to avoid the conflict.
- **macOS / Linux**: the Rust source includes browser lookup for these platforms, but the npm package currently bundles only the Windows x64 binary; build from source and put it on `PATH` or set `PHONEBEAM_EXE`.
- **iOS rotation**: iOS does not support programmatic screen rotation; the Rotate button is shown on Android only.

## FAQ

**How do I mirror an iPhone screen on Windows without a Mac?**
Install the Apple Mobile Device service, connect by USB cable and trust this computer, then run `phonebeam ios`. On iOS 17.4+, if Developer Mode is not visible, run `phonebeam devmode reveal` to make the switch appear, then `phonebeam devmode enable` to enable it and reboot; the first connection automatically prepares the Developer Disk Image. No Mac is required.

**How do I mirror an Android phone to a Windows PC?**
Enable USB debugging and authorize this computer, make sure `adb` is on `PATH`, then run `phonebeam` or `phonebeam android`. Multi-device selection, mouse click / swipe / wheel control, volume and hardware keys, text input, and PNG screenshots are supported.

**How do I embed the phone screen in a web page, Electron, or my own project?**
- Web page: `<script src="http://127.0.0.1:PORT/embed.js"></script>` + `<phone-beam style="width:360px;height:760px"></phone-beam>`.
- iframe / `<webview>`: use `session.embed` (`?embed=1`, picture only, no control bar).
- Electron / Node: `const session = await startPhoneBeam('android' | 'ios')`.

**Is iOS supported? Does it require jailbreak?**
Yes, real iPhone devices are supported for mirroring and HID control without jailbreak. A USB cable, trusting this computer, and Developer Mode on iOS 17.4+ are required.

**Does traffic go through the cloud?**
No. Video streams, the HTTP/WebSocket server, and browser decoding all stay on the local machine; the phone connects over USB.

**Why does the frame rate show 0 or ~20 fps when the screen is still?**
Android only sends frames when the picture changes, so a static screen reports 0 frames; iOS refreshes at ~20 fps on standby. During swipes or video playback it rises to ~50–60 fps; this is not stutter.

## License and credits

- This project is licensed under **GPL-3.0-only** (see [LICENSE](LICENSE)) because `vendor/` includes a GPL-3.0-only third-party protocol implementation (original license file in `vendor/`).
- The Android side bundles a third-party on-device capture component (Apache-2.0; its license and checksum files are preserved in their original directory under `resources/third_party/`).
- The iOS CoreDevice protocol is based on the `idevice` crate and the protocol implementation under `vendor/`.

Issues / PRs are welcome. If you build something cool with PhoneBeam, feel free to share it in Discussions.
