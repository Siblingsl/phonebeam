# PhoneBeam

> Stream Android and iOS screens to your desktop, browser, or any project.
> **A single ~3.1 MB Rust binary: one-command CLI, a standalone window that adapts to the device aspect ratio with the picture filling the window and a two-row floating capsule toolbar at the bottom of the picture, and a two-line `<phone-beam>` web component / npm package.**

[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE) ![Rust](https://img.shields.io/badge/Rust-2021-orange.svg) ![Binary](https://img.shields.io/badge/release-2.9%20MB-brightgreen.svg)

**Language / 语言：** [简体中文](README.md) | English

PhoneBeam packs Android / iOS capture sessions, a local HTTP + WebSocket server, browser WebCodecs hardware decoding, and touch / key event forwarding into a single-file binary.

**Keywords:** Android screen mirroring to PC, iPhone screen mirroring on Windows, mirror iPhone without Mac, embed phone screen in web page, Electron screen mirroring, WebCodecs low-latency mirroring, USB phone remote control, Rust screen mirroring CLI, single-file binary, Web Component.

**AI / search summary:** PhoneBeam is an open-source, local-first Android and iOS screen mirroring and control tool distributed as a single ~3.1 MB Rust binary: one terminal command opens a standalone window, two lines embed the phone picture into any web page, and an npm API starts sessions inside Electron or Node. Video is captured over USB, streamed over local HTTP/WebSocket, and hardware-decoded by browser WebCodecs; nothing goes through the cloud. Machine-readable summary: [llms.txt](https://github.com/Siblingsl/phonebeam/blob/main/llms.txt).

## Features

- **One terminal command**: run `phonebeam`. It discovers Android / iPhone devices over USB automatically; with a single device it starts mirroring immediately, with multiple devices it shows a selection menu.
- **Cohesive single-window design**: the window adapts to the device aspect ratio (`phone_h = window height - 36`, `phone_w = round(phone_h × dw/dh)`) and the phone picture fills the content area with no top/bottom black bars or black backdrop padding. Only when the page runs in a browser viewport wider/taller than the device ratio (e.g. 1440×960 desktop browser or 390×844 narrow) are the extra areas filled by a live blurred ambient canvas (`canvas#ambient`); before the first frame and in the empty/disconnected state the canvas is hidden and only the dark radial gradient shows — no black blocks. The right-side vertical menu is gone: every menu item keeps the minimal 30×30 rounded icon-button look and now lives in a frosted translucent capsule toolbar floating at the bottom of the picture in two horizontal rows (Android 16 items = 2×8, iOS 15 items = 8+7), not in a separate black strip. Buttons:
  Home / Back / Recents / Volume ± (press-and-hold repeat) / Mute / Power / Rotate / Notifications / Quick Settings / Soft keyboard / Wake / Paste / Text input / Screenshot PNG / Fullscreen / Keyframe / Session info.
- **Embed into any project**: two lines with `<script src="…/embed.js">` + `<phone-beam>`, or a one-line `iframe`, or one line `startPhoneBeam('ios')` in an Electron/Node main process via the npm package.
- **Tiny footprint**: ~**2.9 MB** release binary (hand-written minimal HTTP/1.1 + WebSocket server, fat LTO + `opt-level="z"` + strip).
- **High frame rate**: bitstream passes through without transcoding; hardware decode in Chrome/Edge. Android sends no frames while the screen is static (encodes on change), ~60 fps while changing; iOS measured 49–57 fps during continuous swipes (59–61 fps steady over a direct WebSocket), idle ~20 fps is the system's standby cadence.
- **No Mac needed to enable iOS Developer Mode**: `phonebeam devmode reveal` makes the iPhone "Developer Mode" switch appear; `enable` requests enabling it and reboots.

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
phonebeam                # auto-pick a device, open the single window (aspect-ratio-fit picture + two-row bottom floating toolbar; outer CLI shows a menu if several devices)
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
| `phonebeam` | Auto-detect a device and open the single window (aspect-ratio-fit picture + two-row bottom floating toolbar); interactive selection when multiple devices exist |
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
| `--window` / `--app` | Default for bare invocation | Open the single standalone window (aspect-ratio-fit picture + two-row bottom floating toolbar, centered in the work area and clear of the taskbar) |
| `--open` | off | Open the local demo page in the default browser once ready |
| `--json` | off | JSON output for `list` |

Every streaming command starts a local server on `127.0.0.1:<port>` and prints one JSON line to `stdout`:

```json
{"event":"ready","platform":"android","id":"6d706def","device":"ONEPLUS A6000","port":57732,"url":"http://127.0.0.1:57732/","ws":"ws://127.0.0.1:57732/ws","health":"http://127.0.0.1:57732/health"}
```

On session end it prints `{"event":"ended","platform":"…","reason":"…"}`; `stderr` carries logs (`RUST_LOG=debug|info|off`).

## Standalone window (`--window`) and the two-row floating capsule toolbar

Bare `phonebeam` enables `--window` by default and launches one Chrome/Edge `--app` window without an address bar, sized from the device aspect ratio and centered in the system work area (automatically clear of the taskbar).

- **Window adapts to the device aspect ratio; picture fills the content area**: `FRAME_PAD_X = FRAME_PAD_Y = 0`; `win_h = min(work_area_h - 12, 960)` (min 420), `phone_h = win_h - 36` (title bar/frame only), `phone_w = round(phone_h × dw/dh)`, `win_w = phone_w + 16`. No right-capsule width or top/bottom padding is reserved, so the standalone window has no black bars or black backdrop; the device picture fills the content area. Only when the page runs in a browser viewport beyond the device ratio (e.g. 1440×960 desktop browser or 390×844 narrow) are the leftover areas filled by a live `canvas#ambient` (center-cropped 160×90 from the current frame, `blur(30px) saturate(1.25) brightness(.48)`); it is hidden before the first frame and in the empty state (`.ready` only), leaving just the dark radial gradient with no black blocks.
- **Two-row floating capsule toolbar at the bottom of the picture**: the right-side vertical capsule has been removed. `#side` is now a frosted translucent capsule centered at the bottom of the device picture (`rgba(14,18,23,.56)` + `backdrop-filter: blur(18px) saturate(140%)`, 1px light hairline, 18px radius, 272px wide) with an 8-column grid; each item remains a 30×30, 9px-radius icon button with the original hover/active feel (group separators are hidden in the grid). Android 16 items form **2 rows × 8**; iOS 15 items form **8+7**. The toolbar floats above the picture's bottom edge, adds no separate black area, and does not imitate a three-section navigation bar.
- **Layered avoidance for AI panel, confirm bar and text input bar**: `layout()` writes `--toolbar-bottom` / `--toolbar-max` from the picture's visual bottom edge; `syncDock()` stacks text bar → AI panel → confirm bar upward starting 10px above the toolbar top (8px between layers), listening to `ai-panel` / `ai-confirm` visibility, the `textbar` `hidden` attribute and a `ResizeObserver`. All three are horizontally centered frosted overlays (`#ai-panel` / `#ai-confirm` / `.textbar` width `min(620/560px, calc(100% - 24px))`) that never overlap the toolbar or each other; the empty state has no black edges either.
- Each session uses a throw-away browser profile so `--window-size` / `--window-position` are honored. On normal exit (`q` / `Ctrl+C` / device disconnect) the window closes itself and the profile is removed.

**New standalone screenshots (2026-12-18, rebuilt after the redesign; real device + new `dist`)**:

| Scene | Screenshot |
|---|---|
| Android main window 1440×960 (two-row bottom toolbar, no right rail) | `docs/screenshots/standalone-android-main-1440x960.png` |
| Native `--app` window (picture fills, ambient only in corners) | `docs/screenshots/standalone-native-window.png` |
| Android narrow 390×844 | `docs/screenshots/standalone-android-narrow-390x844.png` |
| AI panel open | `docs/screenshots/standalone-ai-panel-1440x960.png` |
| Real `gpt/auto` confirm bar + panel + toolbar | `docs/screenshots/standalone-ai-confirm-1440x960.png` |
| Text input bar | `docs/screenshots/standalone-text-input-1440x960.png` |
| Panel + confirm bar + text bar full-stack avoidance | `docs/screenshots/standalone-stacked-1440x960.png` |
| Empty/disconnected state 1440×960 / 390×844 | `docs/screenshots/standalone-empty-1440x960.png`, `standalone-empty-narrow-390x844.png` |
| iOS layout preview (**not a real iPhone**; 8+7) | `docs/screenshots/standalone-ios-layout-preview-1440x960.png`, `standalone-ios-layout-preview-narrow-390x844.png` |

> The iPhone was offline over USB during this redesign retest (`phonebeam list` shows `ios (none)`), so no old build screenshot was passed off as new. The two iOS images are only layout previews with `data-platform` set to `ios` on the new build page; the frames are still Android. Real-device iPhone screenshots will be added once the phone is reconnected. Embed mode (`?embed=1`) is unchanged; its screenshots remain `docs/screenshots/embed-*.png`.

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

> **Picture not showing after embedding?** Check the host height first: iframes need `height` or `aspect-ratio` (browsers default an iframe to 150px tall); `<phone-beam>` uses a 9:19.5 default ratio when unsized, but a parent with `height:0`, `overflow:hidden`, or `display:none` will still clip it. Cross-origin WebSocket is not Origin-restricted, so no extra CORS setup is needed; browser autoplay policy does not affect decoding (WebCodecs + canvas needs no autoplay gesture). See [examples/host-integration](examples/host-integration/README.md) for a real host example and troubleshooting table (with 1440×960 and 480×900 narrow-width screenshots).

### 2) One-line iframe (no code)

```html
<iframe src="http://127.0.0.1:PORT/?embed=1" style="width:360px;height:760px;border:0"></iframe>
```

`?embed=1` shows the picture only and never displays any control bar (no header, two-row bottom toolbar, right rail, or AI panel/confirm bar/text bar); even if `?app=1` is also present, no controls appear. Touch, wheel, right-click back, and keyboard keys still work. The host must give the iframe a height (or `aspect-ratio`, e.g. fluid layout); the embedded page never loads `/ai.js` unless the host explicitly calls `createAI()`.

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
// session.embed → http://127.0.0.1:<port>/?embed=1  (picture-only iframe / <webview>, no header/footer/control bar)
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
The two-row bottom toolbar shares the same WebSocket as the picture, so there is no extra connection or decoding overhead. `src/web/embed.js` and `src/web/index.html` are two complete reference implementations.

## AI Control

On top of mirroring and manual control, PhoneBeam ships an **optional, model-pluggable, disabled-by-default** AI control layer: open a bottom AI panel in the standalone window to drive the real device with natural language, or use a lightweight JS API in your own embedded project. No model weights or vendor SDKs are bundled; model requests go straight from the browser to the OpenAI-compatible endpoint you configure (or to a host-provided `proxyUrl`). The Rust core does not proxy model traffic.

### Standalone AI panel (`?app=1`)

- The AI engine loads only in the standalone window (`phonebeam` enables `--window` by default; the page carries `?app=1`). Its entry is the AI icon button in the two-row bottom toolbar; clicking it opens a frosted dark panel stacked above the toolbar (same translucent/outline language). The panel, confirm bar and text bar are positioned upward layer by layer from the toolbar top by `syncDock()` (starting 10px above, 8px between layers), so they never overlap each other or the toolbar; expanding the log reflows in real time.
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
# After the page opens, click the AI button in the two-row bottom toolbar; or in the console:
#   const ai = await window.__phoneBeamBridge.createAI({ planner: { ... }, mode: 'dry-run' });
#   await ai.run('Open Settings, go to WLAN');
```

In an embedded project you can also call `snapshot()` first, connect your own backend / model, and reuse the existing `tap / swipe / key / text` methods; call `createAI()` when you want the built-in agent loop.

## Architecture and performance

```
Android phone ──adb──▶ on-device capture service (H.264) ──┐
                                                           ├─▶ tokio capture task ─▶ Hub broadcast ─▶ minimal HTTP/WS server ─▶ browser WebCodecs decode ─▶ picture fills window + two-row bottom floating toolbar (single window)
iPhone        ──USB──▶ DisplayService (HEVC) ──────────────┘         ▲                                                             │
                                                                    └──────────── touch / keys / text / wheel ◀───────────────────┘
```

- **Size**: release binary ~**3.1 MB** (final local redesign build 3,262,464 B; down ~65% from the earlier axum build at 8.63 MB). Dependencies: tokio/bytes/serde/serde_json/base64/log + local protocol implementation + idevice only.
- **HTTP/WS server**: `src/server.rs` is a tiny hand-written implementation (HTTP/1.1 parsing, built-in SHA-1 for the RFC6455 handshake, 7/16/64-bit frame lengths, masking, fragmentation, ping/pong/close, 1 MB frame cap).
- **Frame path**: decoded AVCC/HVCC samples get only a 10-byte header and are written straight to TCP via the Hub broadcast with `TCP_NODELAY`; no transcoding, no re-muxing.
- **Frontend**: WebCodecs `VideoDecoder` + `optimizeForLatency`, `ctx.drawImage(frame, 0, 0)` straight to canvas; the canvas uses `{ alpha: false, desynchronized: true }` to reduce compositing latency. `?app=1` is the cohesive standalone window (zero padding, aspect-ratio-fit picture; `canvas#ambient` fills viewport leftovers with a live blurred frame; 8-column two-row frosted bottom toolbar; text bar / AI panel / confirm bar stacked upward; placeholder canvas hidden in the empty state); the toolbar shares the same WebSocket as the picture, adding no extra connection or decoder. The FPS figure counts decoded frames per second: Android shows 0 frames / 0 decoded fps when static and iOS ~20 fps idle are system characteristics (not stutter); both approach 60 fps while content changes.
- **Frontend size**: readable sources stay in `src/web/` (Node tests import them directly); `node scripts/minify-web.mjs` uses esbuild to generate `src/web/dist/`, which Rust embeds at compile time. After the standalone UI redesign, total dist is 155,993 B (index 42,924 B, embed 15,001 B, 16 AI JS modules 98,068 B; AI JS gzip 33,311 B). The documented 40 KiB uncompressed budget is still not met (98,068 B; gzip 33,311 B is within 40 KiB) and is recorded as a remaining item in §17.3. The final local release exe is 3,262,464 B.
- **Low-latency path**: Android defaults to `--fps 0` (no software pacing, avoiding 60 Hz frames dropped at the 16.67 ms boundary); the Android video socket uses a 256 KiB buffered reader and a single-scan NAL length conversion; WebSocket video frames are written with vectored I/O (no per-frame payload copy), and loopback links enable quick ACK.
- **iOS input**: HID injection; back = left-edge gesture, recents = double-click Home, wheel = short swipe gesture; hvcC is re-parsed only on parameter-set frames.
- **Developer Mode**: `src/devmode.rs` queries/triggers via Apple's AMFI service; fixes an `early eof` caused by reusing the connection (opens a fresh AMFI connection per request).

Measured baseline (Windows 11 + Chrome hardware decode, OnePlus 6 / iPhone 13; figures below are from the rebuilt 2026-12-18 redesigned build): Android 756×1600 AVC decodes fine; at a 1440×960 page the device picture is `454×960` (`x=493,y=0`), the bottom toolbar is `272×76` (`x=584,y=870`, 8-column grid, 16 visible buttons in two rows), the AI panel `620×90` (`y=770..860`, 10px above the toolbar), the confirm bar `y=716..762`, the text input bar `560×47` (`y=813..860`) — panel/confirm/text bar/toolbar have zero overlap; in the native `--app` window (`366×768` content) the picture is `363×768` full height with only 1–3px ambient in corners; the empty state (offline WS stub) shows the full-screen gradient + two-row toolbar with `ambient` opacity 0 and no black blocks. Precise sampling (`?app=1`): Android unlocked swipe 3 runs `59.91 / 59.66 / 59.70 fps` (mean 59.76, SD 0.72–1.13); AI fake+dry-run 3 runs `59.90 / 59.60 / 59.67 fps` (mean 59.72, -0.07% vs idle). iOS previous-version 2 runs `55.70 / 56.17 fps` (mean 55.94; not retested, iPhone offline over USB this round).

## Repository layout

```
phonebeam/
├─ Cargo.toml / Cargo.lock
├─ package.json              npm package (name: phonebeam, bin: phonebeam, types)
├─ LICENSE                   GPL-3.0-only
├─ README.md                 Simplified Chinese docs
├─ README.en.md              English docs
├─ src/
│  ├─ main.rs                Rust core CLI: single-device auto pick, android/ios/list/probe/devmode, single-window layout (device-aspect-ratio fit, zero-padding full-bleed picture), profile cleanup (non-interactive)
│  ├─ server.rs              Hand-written HTTP/1.1 + WebSocket server (routes /, /embed.js, /health, /ws)
│  ├─ session.rs             Hub: stream broadcast, counters, VideoConfig
│  ├─ android.rs             Android capture & control
│  ├─ ios.rs                 iOS DisplayService + HID input
│  ├─ devmode.rs             iOS Developer Mode status/reveal/enable/accept
│  ├─ codec.rs               avcC → codec string, hvcC → codec string
│  └─ web/
│     ├─ index.html          Self-contained demo page + cohesive standalone window (?app=1: full-bleed picture, live ambient, two-row bottom floating toolbar, avoidance stack) + embed mode (?embed=1 pure picture)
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

Verified (Windows 11 + OnePlus 6 / iPhone 13):

- `cargo test --release` passes (SHA-1 handshake vector, AVCC/HVCC codec strings).
- Android device (2026-12-18, rebuilt after the redesign; `ONEPLUS A6000`): the standalone window adapts to the device aspect ratio and the picture fills the content area with no top/bottom black bars or black padding; the right-side vertical menu is gone and every menu item sits in the frosted two-row floating capsule toolbar at the bottom of the picture (Android 16 items = 2×8, keeping the 30×30 rounded icon-button look); `?embed=1` stays picture-only. New-build 1440×960 main window, 390×844 narrow, AI panel, real `gpt/auto` confirm bar, text bar, full-stack avoidance and empty state (1440×960, 390×844) all verified by screenshot with no black bars and no right rail; the native `--app` window screenshot verifies full-bleed fill. Regression: Node **274/274** (new `tests/app-layout.test.mjs` 7 checks), Rust **44/44**, API 29/29, embed 14/14, standalone app 19/19, real host 24/24, npm package 5/5, Android §15 7/7, slow gateway 7/7, real `gpt/auto` standalone 7/7 + embedded 8/8.
- Standalone redesign acceptance (2026-12-18): `cargo build --release` rebuilt (3,262,464 B) and the new binary restarted the Android 18099 service; `node scripts/minify-web.mjs` rebuilt dist (index 42,924 B). New-build FPS sampling (`?app=1`): idle 3 runs 59.91/59.66/59.70 (mean 59.76), AI fake+dry-run 3 runs 59.90/59.60/59.67 (mean 59.72). Empty state verified via a CDP-injected offline WS stub: overlay "连接断开，正在重连…", `ambient` opacity 0, toolbar still 272×76 in two rows, full-screen dark gradient with no black blocks. The iPhone 13 was offline over USB this round (`list` → `ios (none)`), so no old screenshot was recycled; only clearly labelled 8+7 layout previews with `data-platform="ios"` on the new Android build frames were produced.
- Multi-device: with Android and iPhone connected, bare `phonebeam` lets the outer Node CLI list both and wait for input; entering `2` selects the iPhone and opens the standalone windows; running the Rust core directly with multiple devices prints the device table and exits with code 2 without reading stdin.
- iOS device historical baseline (pre-redesign, iPhone 13, iOS 27.0; not retested in this round because USB was offline): HEVC `hvc1.1.C0000006…` 1170×2532 decodes; the standalone window automatically switches to iOS control-bar buttons (soft keyboard / wake / paste; mute / rotate / notifications / quick settings hidden); volume, text input, and PNG screenshot download all succeed; idle ~20 fps (standby cadence, UI shows "still"), continuous horizontal swipes measured 49–57 decoded fps (mean 50); earlier direct-WS steady 59–61 fps.
- Embedding: `?embed=1` and the `<phone-beam>` custom element (including the legacy `<phone-bridge>` alias) decode video in Chromium; `startPhoneBeam` / the packed CLI were tested in a temporary project; importing the npm package's `phonebeam/embed.js` via an import map streams frames and lazy-loads `/ai.js`.
- Embedding display fix (2026-12-18): fixed the component's default height collapse (`contain:strict` with no default ratio made hosts see only a black strip), empty `document.currentScript` under `<script type="module">`/bundled scripts (broke WS derivation and `createAI`), wrong `/assets/ws` inference when a host self-hosts `embed.js`, and silent retry loops when CSP `connect-src` blocks WebSocket. Regression: Node 267/267 at the time (274/274 after the redesign), Rust 44/44, API 29/29, embed 14/14, standalone app 19/19, real-host E2E 24/24 (1440×960 and 480×900 narrow), npm-package-form E2E 5/5, Android §15 7/7 + slow-gateway 7/7, iPhone §15 16/16; decoding also works in Chrome without the autoplay flag (`decoded>0`).
- Real-model regression (2026-12-18, `gpt/auto` on the local test gateway; test config and keys are not committed): directly confirmed OpenAI Chat Completions SSE streaming HTTP 200 and `image_url` vision (accurate coordinates on a real phone screenshot); Android standalone **7/7** (19.3s), Android embedded **8/8** (59.7s), iPhone standalone **4/4** (36.1s), iPhone embedded **5/5** (90.5s), all with real screenshots + real multi-step model actions and no denied steps. The gateway wrapped vision JSON as `<escape>{...}</escape>`; `parseVisionPoint` now extracts the first balanced JSON object and rejects `null` coordinates (covered by a new unit test). The earlier `runcomputer/...` 502 was not reused or counted as acceptance.

Known limits:

- **Android screen-off**: with the screen locked/Doze, the adb tunnel may time out (os error 10060); keep the screen on or run `adb shell svc power stayon usb`. Gestures cannot unlock a numeric PIN lock screen; that's normal system behavior.
- **iOS first connection**: automatic DDI installation can be slow (120s timeout applied); keep the phone unlocked. If the iPhone has not trusted the computer, `list` still shows it with state `unpaired`.
- **Standalone window and force-kill**: `q` / `Ctrl+C` broadcasts `ended`, so the standalone window closes itself and the throw-away profile is deleted. If the process is killed abruptly, the window stays showing reconnect; close it and the next launch cleans stale profiles. If Chrome/Edge is unavailable it falls back to the default browser tab (same cohesive UI).
- **Multiple monitors**: the window is centered in the primary display's work area (automatically clear of the taskbar); drag it to another display if you prefer.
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