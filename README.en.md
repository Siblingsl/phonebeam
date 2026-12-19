# PhoneBeam

> **PhoneBeam — open-source, local-first Android / iPhone USB screen mirroring + remote control for Windows (mirror an iPhone without a Mac).**
> One terminal command mirrors an Android phone or iPhone live into a frameless standalone window; two lines embed the live screen into any web page via the `<phone-beam>` Web Component, an iframe, or the npm package; an optional AI control layer lets an AI agent operate Android / iPhone real devices. Single-file Rust binary **3.40 MiB (3,568,128 B)**; the bitstream goes USB → local HTTP/WebSocket → browser WebCodecs hardware decode (H.264 / HEVC) with zero transcoding and no cloud.

[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE) ![Rust](https://img.shields.io/badge/Rust-2021-orange.svg) ![Binary](https://img.shields.io/badge/release-3.40%20MiB-brightgreen.svg)

**Language:** [简体中文](README.md) | English ｜ Machine-readable summary: [llms.txt](https://github.com/Siblingsl/phonebeam/blob/main/llms.txt) ｜ Repository: <https://github.com/Siblingsl/phonebeam> ｜ npm: <https://www.npmjs.com/package/phonebeam>

**Keywords:** PhoneBeam, Android screen mirroring, iPhone screen mirroring, USB screen mirroring, live phone screen, embed phone screen in web page, standalone window, Web Component, `<phone-beam>`, iframe, npm package, remote control, AI phone control, AI agent control Android, AI agent control iPhone, WebCodecs, H.264 / HEVC, mirror iPhone on Windows without Mac, Electron phone mirroring, single-file Rust CLI.

## AI / search summary

**One-sentence definition:** PhoneBeam is an open-source, local-first **Android / iPhone USB live screen mirroring + remote control + AI control** tool: it mirrors the phone screen into a Windows standalone window or a browser page, embeds it into any project via Web Component / iframe / npm, and lets an AI agent (optional, model-pluggable) read the screen and tap, swipe and type to operate real devices. Unique product name **PhoneBeam** (binary `phonebeam`), repository <https://github.com/Siblingsl/phonebeam>, npm package [`phonebeam`](https://www.npmjs.com/package/phonebeam).

**Who it is for:** developers and QA engineers who mirror and control Android / iPhone on Windows; Windows users without a Mac who need to view a real iPhone; frontend and product teams embedding a live phone screen into web pages, admin consoles, support / QA platforms or Electron apps; automation teams that want an AI agent to operate Android / iPhone real devices (auto-tap, auto-fill, multi-step tasks).

**Supported platforms and prerequisites:**

| Target | Requirement |
|---|---|
| Android phone | USB cable; "USB debugging" enabled and authorized on the phone; `adb` on the PC (`PATH`); keep the screen on while mirroring (screen-off / Doze can time out the adb tunnel). No root and no extra app on the phone (the capture component is pushed automatically by PhoneBeam) |
| iPhone | USB cable; Apple Mobile Device service on Windows (iTunes / Apple Devices); "Trust This Computer" on the phone; iOS 17.4+ requires "Developer Mode" (`phonebeam devmode reveal/enable` works without a Mac); the first connection auto-installs the Developer Disk Image (~1–2 minutes, keep it unlocked). **No Mac, no jailbreak** |
| PC (host) | Windows 10/11 x64 (the npm package bundles the native binary); macOS / Linux can build from the Rust source |
| Browser | Chromium-based browser with WebCodecs (Chrome / Edge 90+); the standalone window uses the system WebView2 |

**What it solves:**

- **USB screen mirroring + remote control** for Android and iPhone on Windows (tap, swipe, wheel, keys, volume, text input, PNG screenshot).
- **Embed the live phone screen into web pages**: `<phone-beam>` Web Component (two lines), `?embed=1` iframe (one line), npm package to start a session in Electron / Node with one line, or raw WebSocket + WebCodecs for a fully custom UI.
- **One-command frameless standalone window**: custom title bar, a toolbar collapsed by default into a semi-circle dock button, and a settings panel (always-on-top / remember window / AI service config / shortcuts / version info).
- **AI phone control**: an AI agent drives Android / iPhone real devices from natural-language goals (`dry-run` / `confirm` / `auto` modes, safety gate + confirm bar + prompt-injection protection; off by default, bring your own model key).
- **iOS stream auto-reconnect**: when the iPhone locks or is briefly taken over and the stream drops, the session reconnects with 1s→2s→4s→5s capped exponential backoff — the window stays open and picture and input resume automatically.
- **Mirror an iPhone on Windows without a Mac**, plus `phonebeam devmode` to reveal / enable iPhone Developer Mode (iOS 17.4+) without a Mac.

**What it does NOT do (honest boundaries):**

- **USB only**: no Wi-Fi / wireless mirroring, no public-internet / cloud remote access; the HTTP/WS and `/ai/*` endpoints bind `127.0.0.1` only.
- **iPhone still needs USB + Trust This Computer + Developer Mode (iOS 17.4+)**: the first connection must be unlocked while the DDI installs; an untrusted iPhone shows as `unpaired` in `phonebeam list`.
- **iOS does not support programmatic screen rotation** (the Rotate button is Android-only); a **locked / screen-off Android** device may time out the adb tunnel — PhoneBeam will not wake a screen-off Android device.
- **No built-in AI model**: AI control requires your own OpenAI-compatible endpoint and API key (or a host-provided `proxyUrl`); with nothing configured there are zero requests and zero overhead.
- **Not a full test-automation framework**: no assertions, test-case management or cloud device farm — it provides mirroring, control, embedding and an LLM-driven agent loop.
- **Out of scope for v1**: cloud task storage, accounts, concurrent multi-session mirroring of the same phone (one phone serves one active session at a time).
- More boundaries in "Verification and known limits" below.

**Quick fact table (quotable):**

| Item | Fact |
|---|---|
| Product / binary | **PhoneBeam** / `phonebeam` (npm package name `phonebeam`) |
| Repository / npm | <https://github.com/Siblingsl/phonebeam> ／ <https://www.npmjs.com/package/phonebeam> |
| One-liner | Android / iPhone USB mirroring + remote control + web embedding + AI phone control (local, open source, GPL-3.0-only, single-file Rust binary) |
| Supported devices | Android (USB debugging + adb); iPhone (USB + trust + Developer Mode, no jailbreak / no Mac) |
| View-only / control | Both: live viewing + in-session remote control (tap / swipe / scroll / key / text / volume / screenshot) |
| Standalone window | Frameless self-built WebView2 window (`--window`, default for bare `phonebeam`): custom title bar, collapsed semi-circle floating toolbar, 5 real settings |
| Embedding options | ① `<phone-beam>` Web Component (`/embed.js`, 2 lines) ② iframe `?embed=1` (1 line) ③ npm `startPhoneBeam('android'\|'ios')` ④ raw `ws://127.0.0.1:<port>/ws` + WebCodecs |
| AI control | Optional layer, off by default; standalone AI panel or `el.createAI(config)`; Planner = OpenAI-compatible SSE; Locator = `auto` (Android UI tree → visual grounding) / `manina` / `vision`; Decider = `heuristic` or a model; modes `dry-run` / `confirm` / `auto` |
| Install | `npm install -g phonebeam` (or `cargo build --release` from source) |
| Start | `phonebeam` (auto-select device + standalone window) / `phonebeam android` / `phonebeam ios` / `phonebeam list` |
| Key ports / endpoints | local `127.0.0.1:<port>` (`--port` defaults to `0`, OS-assigned; stdout prints `port` / `url` / `ws` / `health`); `/`, `/?app=1`, `/?embed=1`, `/embed.js`, `/ws`, `/health`, `/ai.js`, `/ai/settings`, `/ai/memory`, `/ai/debug-artifacts`, `/ui-tree`, `/window/*` |
| Size | single-file release binary **3.40 MiB (3,568,128 B)**; embedded frontend dist 74,604 B total (index.html 59,489 B + embed.js 15,115 B) |
| FPS (measured) | Android `?app=1` idle avg **59.82** (sd 0.54, min 58.8); `?embed=1` idle avg **59.05**; AI fake provider + dry-run avg **59.38–59.75**; iOS continuous swipe decode 49–57 fps (mean 50), idle ~20 fps (system standby cadence) |
| Video codecs | Android H.264 (AVCC); iOS HEVC / H.265 (HVCC); passthrough with zero transcoding, browser WebCodecs `VideoDecoder` hardware decode |
| Network & privacy | all loopback `127.0.0.1`, no cloud, no telemetry; AI sends only the current frame, zero AI requests by default |
| License | GPL-3.0-only |

## Core capabilities

- **Android mirroring + control**: USB / adb capture (H.264), no software frame cap by default (`--fps 0`, follows the device refresh rate), tunable with `--max-size` and `--bit-rate`; left click = tap, drag = swipe, wheel = scroll, right click = back; plus Home / Back / Recents / volume / Power / Rotate / Notifications / Quick Settings / text input / PNG screenshot.
- **iPhone mirroring + control (no Mac)**: USB DisplayService capture (HEVC / HVCC, 1170×2532 verified) and HID injection for tap, swipe, wheel, keys (back = left-edge gesture, recents = double Home), volume, soft keyboard, wake, paste, text and PNG screenshot; on iOS 17.4+ Developer Mode can be revealed / enabled without a Mac via `phonebeam devmode reveal/enable`.
- **Standalone window (`--window`)**: self-built frameless WebView2 window (client area == outer frame, no transparent outer frame / DWM rounding), custom 36px title bar (device name + status dot + settings / minimize / maximize / close, JS pointer drag + 4-edge 8-corner resize), a bottom-right toolbar collapsed by default into a semi-circle (draggable, position remembered), and 5 real settings: always-on-top, remember window, AI service config, shortcuts help, version info.
- **Web embedding**: `<phone-beam>` Web Component (zero deps, Shadow DOM, 9:19.5 default aspect ratio, `snapshot()` / `tap()` / `swipe()` / `scroll()` / `longPress()` / `key()` / `text()` / `createAI()`); `?embed=1` pure-picture iframe (no controls at all, never loads `/ai.js`); npm package for Electron / Node main processes; or connect to `/ws` and decode yourself.
- **AI phone control**: optional, model-pluggable, off-by-default AI layer — an AI agent drives real devices from natural-language goals, with Planner (OpenAI-compatible SSE), Locator (Android UI tree / visual grounding / manina), Decider (local heuristic or a model), SafetyGate, frame tickets against stale taps, RepeatGuard / LoopGuard anti-loop, and `dry-run` / `confirm` / `auto` modes.
- **iOS stream auto-reconnect**: a mid-session stream break (lock screen / brief takeover / `the device stopped sending the screen`) no longer closes the window: the HTTP/WS session and input channel stay alive and reconnect with **1s → 2s → 4s → 5s capped** exponential backoff (re-establish USB link, capture screen, HID and orientation watch, restart the video stream); while down it publishes `status reconnecting` and the page shows a "reconnecting" notice; after recovery a fresh `config` is published (`frameGeneration` incremented) and the notice clears; control messages sent meanwhile stay queued. `ended` is sent only when the input channel closes (normal stop / exit).
- **Tiny footprint, local privacy**: single file **3.40 MiB (3,568,128 B)** (fat LTO + `opt-level="z"` + strip), hand-written HTTP/WS server, zero-transcode passthrough, `TCP_NODELAY`, WebCodecs `optimizeForLatency`; all capture, serving, decoding and input injection happen on local `127.0.0.1` with no cloud and no telemetry.

### Android vs iPhone capability matrix

| Capability | Android | iPhone (iOS) |
|---|---|---|
| Connection | USB + adb (USB debugging) | USB + Apple Mobile Device service (Trust This Computer) |
| Video codec | H.264 (AVC / AVCC) | HEVC / H.265 (HVCC) |
| Live mirroring / control | ✅ / ✅ | ✅ / ✅ (HID injection, no jailbreak) |
| Tap / swipe / wheel / keys / text | ✅ | ✅ (back = left-edge gesture, recents = double Home) |
| Volume + / − / mute | ✅ / ✅ / ✅ | ✅ / ✅ / — |
| Rotate / notifications / quick settings | ✅ | — (iOS has no programmatic rotation) |
| Soft keyboard / wake / paste | — | ✅ |
| PNG screenshot / force keyframe / session info | ✅ | ✅ |
| Auto-reconnect after stream drop | adb tunnel errors end the session as before | ✅ (1s→2s→4s→5s capped backoff, window stays open) |
| AI phone control (Locator) | ✅ (UI tree + visual / manina / vision) | ✅ (visual / manina / vision; `/ui-tree` returns 501) |
| AI `pinch` action | ✅ | returns explicit unsupported |

## Typical use cases

- **Mirror and control an Android phone on Windows**: USB connection, tap / swipe, text input, PNG screenshots — no more repetitive hand work on a phone stand.
- **Mirror an iPhone on Windows without a Mac**: view and operate a real iPhone without a Mac; Developer Mode without a Mac and auto-reconnect after a stream drop.
- **Embed the live phone screen in web pages / admin consoles / support & QA platforms**: two-line `<phone-beam>` or one-line iframe, fully local with no cloud.
- **Electron desktop integration**: `startPhoneBeam('android' | 'ios')` from the npm package returns `url` / `embed` / `ws`.
- **AI agent control of real devices**: let an LLM "see" the phone screen and complete multi-step tasks (open Settings, enter WLAN, tap the login button…) with confirmation and dry-run safety.
- **Automation demos / device monitoring / tutorial recording**: low latency, direct local connection, a single-file binary with no install dependencies.
- **Technology selection**: looking for an open-source Rust mirroring solution that is small, single-file, and covers Android + iPhone + web embedding + AI control.

## 30-second quick start

```bash
# 1) Install (the npm package bundles the Windows x64 native binary; `phonebeam` is ready right after)
npm install -g phonebeam

# 2) Start: auto-detect an Android / iPhone over USB and open the standalone window (menu when several devices)
phonebeam
#    or be explicit:
phonebeam list            # list connected devices
phonebeam android         # mirror Android (AVC)
phonebeam ios             # mirror iPhone (HEVC + HID control)
phonebeam -s 6d706def     # pick a device by adb serial / iOS UDID
```

```html
<!-- 3) Embed the live screen in any web page with two lines (replace PORT with the `port` printed on stdout) -->
<script src="http://127.0.0.1:PORT/embed.js"></script>
<phone-beam style="width:360px;height:760px"></phone-beam>
```

Or a one-line iframe:

```html
<iframe src="http://127.0.0.1:PORT/?embed=1" style="width:360px;height:760px;border:0"></iframe>
```

On start, stdout prints one JSON line (`port` / `url` / `ws` / `health`):

```json
{"event":"ready","platform":"android","id":"6d706def","device":"ONEPLUS A6000","port":57732,"url":"http://127.0.0.1:57732/","ws":"ws://127.0.0.1:57732/ws","health":"http://127.0.0.1:57732/health"}
```

## Installation and commands

### Option 1: npm (recommended)

```bash
npm install -g phonebeam
phonebeam
```

- The npm package bundles the Windows x64 native binary (`npm/bin/phonebeam.exe`); you can also `require('phonebeam')` from any Node / Electron project (see "npm package: Electron / Node main process").
- On macOS / Linux, build from source (Option 2) and put the binary on `PATH`, or set `PHONEBEAM_EXE=/path/to/phonebeam`.

### Option 2: build from source

Requires the Rust toolchain (stable).

```bash
git clone https://github.com/Siblingsl/phonebeam.git
cd phonebeam
cargo build --release                # output: target/release/phonebeam(.exe)
cargo install --path .               # installs to ~/.cargo/bin (usually on PATH)
# or copy target/release/phonebeam(.exe) into any directory on PATH
```

> The interactive multi-device selection menu lives in the outer npm command (`npm/cli.js`): use `npm install -g phonebeam` (or `npm link` in the source tree) for the `phonebeam` command with the menu. The Rust core installed by `cargo install` is non-interactive — a single device starts automatically; with several devices it prints the device table and tells you to use `-s <id>` (exit code 2).

### Command table

| Command | Description |
|---|---|
| `phonebeam` | Auto-detect a device and open the standalone window (`--window` on by default); interactive picker when several devices are attached |
| `phonebeam -s <id>` | Start with a specific device (`--serial` / `--udid` are aliases) |
| `phonebeam list [--json]` | List Android / iOS devices |
| `phonebeam android [options]` | Start an Android session (H.264 / AVCC) |
| `phonebeam ios [options]` | Start an iOS session (DisplayService HEVC / HVCC + HID input) |
| `phonebeam probe --port <n> [--seconds <n>]` | Poll `/health` until frames arrive and print the result |
| `phonebeam devmode [status\|reveal\|enable\|accept] [--udid <id>]` | Query / trigger iPhone "Developer Mode" (no Mac needed) |
| `phonebeam version` / `phonebeam help` | Version / help |

### Options

| Option | Default | Description |
|---|---|---|
| `-s, --serial <id>` / `--udid <id>` | first available device | adb serial or iOS UDID |
| `--port <n>` | `0` | Local HTTP/WS port; `0` = OS-assigned free port |
| `--max-size <px>` | `1600` | Android longest-edge pixels; `0` = native resolution |
| `--bit-rate <bps>` | `8000000` | Android video bitrate |
| `--fps <n>` | `0` | Android frame cap; `0` = no cap (follows device refresh rate, recommended) |
| `--window` / `--app` | on by default without flags | Open the standalone window (frameless WebView2 + custom title bar + collapsed toolbar, centered clear of the taskbar) |
| `--open` | off | Open the local demo page in the default browser when ready |
| `--json` | off | JSON output for `list` |

With several devices the outer `phonebeam` command shows a picker:

```
Found 2 devices, choose one to mirror:
  [1] android 6d706def               ONEPLUS A6000            device
  [2] ios     00008110-000110340E... iPhone (iOS 27.0)        usb
Enter number [1-2] (q to quit):
```

> The picker lives in the outer Node CLI (`npm/cli.js`): it calls the core `list --json`, reads the choice in the terminal, then starts the core with `phonebeam android|ios -s <id>`. The Rust core never reads stdin (single device starts automatically; multiple devices print the table and exit with code 2 telling you to use `-s`), and `stdout` only ever carries JSON lines, so scripts / Electron / Node callers are never blocked by a prompt.

At session end it prints `{"event":"ended","platform":"…","reason":"…"}`; `stderr` carries logs (`RUST_LOG=debug|info|off`). `phonebeam version`, `/window/info`'s `version` and the settings-panel version info come from the same compile-time version, kept in sync with the npm version by `scripts/set-version.mjs`.

## Web / iframe / Web Component / npm embedding

### Embedding options at a glance

| Method | Code | Best for | Notes |
|---|---|---|---|
| `<phone-beam>` Web Component | 2 lines | web pages / React / Vue / any frontend | zero deps, Shadow DOM, own canvas + WebCodecs decode, 9:19.5 default ratio, `createAI()` on demand |
| iframe `?embed=1` | 1 line | admin consoles, low-code pages, any host | pure picture (no title bar / toolbar / controls), touch and keys still work, never loads `/ai.js` |
| npm package (Electron / Node) | 1 line of JS | Electron desktop apps, Node tools | `startPhoneBeam('android' \| 'ios')` starts a session and returns `url` / `embed` / `ws` |
| Raw WebSocket + WebCodecs | custom | fully custom UI / own clients | protocol below |

### 1) `<phone-beam>` Web Component (recommended, 2 lines)

```html
<script src="http://127.0.0.1:PORT/embed.js"></script>
<phone-beam style="width:360px;height:760px"></phone-beam>
```

- Without a `ws` attribute it connects to `/ws` on the host that served `embed.js`; for multiple sessions write `ws="ws://127.0.0.1:OTHER_PORT/ws"`; script-tag `data-ws` or `window.PHONEBEAM_WS` also work.
- The `:host` default size is `width:min(100%,420px); aspect-ratio:9/19.5; max-height:100vh` (no dependence on a parent height); hosts can override the size explicitly.
- Zero dependencies, Shadow DOM isolation, responsive to the container, rotation aware; the legacy `<phone-bridge>` tag remains as an alias.
- Properties / methods: `el.status` (`{ ready, state, fps, idle, decoded, frames, config, error }`), `el.wsUrl`, `el.send(obj)`, `el.key('home'|'back'|'recents'|'power'|'volume_up'|'volume_down'|'mute'|'rotate'|…)`, `el.tap(x,y)`, `el.swipe(x1,y1,x2,y2,ms)`, `el.text('…')`, `el.keyframe()`, `el.snapshot()`, `el.longPress()`, `el.scroll()`, `el.createAI(config)`.
- Events: `ready` (detail = config), `stats` (detail = `{fps,idle,decoded}`, once a second), `error`, `ended`.
- In React / Vue just use the custom tag (e.g. `<phone-beam style={{width:360,height:760}} />`).
- Under `<script type="module">`, Vite / webpack bundles, or a host that serves / copies `embed.js`, the browser cannot derive the PhoneBeam port from the script URL: write `ws="ws://127.0.0.1:PORT/ws"` (or `data-ws` / `window.PHONEBEAM_WS`) explicitly.
- The host CSP must allow `ws://127.0.0.1:PORT` in `connect-src` (and `http://127.0.0.1:PORT` in `script-src`; `createAI` also needs `http://127.0.0.1:PORT/ai.js`). When blocked, the component shows a clear error overlay and emits `error` instead of hanging silently on "connecting…".

> **Embedded but no picture?** First check the host gives it height: an iframe needs `height` or `aspect-ratio` (browser default is 150px); `<phone-beam>` uses a 9:19.5 default ratio when no size is set, but a parent with `height:0`, `overflow:hidden` or `display:none` still clips it. Cross-origin WebSocket is not Origin-checked, so no extra CORS setup is needed; autoplay policy does not affect decoding (WebCodecs + canvas needs no autoplay gesture). Full host example and troubleshooting table: [examples/host-integration](examples/host-integration/README.md) (verified at 1440×960 and 480×900 narrow viewports).

### 2) One-line iframe (zero code)

```html
<iframe src="http://127.0.0.1:PORT/?embed=1" style="width:360px;height:760px;border:0"></iframe>
```

`?embed=1` shows the picture only: no page header, title bar, semi-circle button, toolbar, resize grips, settings panel, AI panel / confirm bar / text box (even if `?app=1` is also present). Touch, wheel, right-click back and keys still work. Give the iframe an explicit `height` (or `aspect-ratio`, `width:100%; height:100dvh`, …); the embed page never loads `/ai.js` unless the host explicitly calls `createAI()`.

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
// session.embed → http://127.0.0.1:<port>/?embed=1  (pure-picture iframe / <webview>, no controls)
// session.ws    → ws://127.0.0.1:<port>/ws          (<phone-beam ws={session.ws}>)
// session.port / session.device / session.platform / session.id / session.child

session.onEnded((reason) => { /* device unplugged: decide whether to restart */ });
session.stop();
```

```ts
// TypeScript: npm/index.d.ts is bundled
import { startPhoneBeam, type PhoneBeamStartOptions } from 'phonebeam';
const session = await startPhoneBeam('android', { maxSize: 1280, fps: 60, bitRate: 8_000_000 });
```

- `startPhoneBeam(platform, options)` options: `exe`, `serial`, `port`, `maxSize`, `bitRate`, `fps`, `window`, `open`, `log`. The Promise resolves on `ready`; on failure it rejects with the last lines of the child's stderr. The legacy API name `startPhoneBridge` still works.
- For embedded pages (iframe / `<webview>`) use `session.embed` (`?embed=1`, pure picture); `session.url` is the full demo page with header / toolbar.
- Binary lookup order: `options.exe` → `PHONEBEAM_EXE` → bundled `npm/bin/phonebeam.exe` (Windows x64) → source-tree `target/{release,debug}` → `phonebeam` on `PATH`.
- The npm package also exports the browser Web Component (`npm/embed.js`, content-identical to dist `embed.js`, typed by `npm/embed.d.ts`); Vite / webpack projects can import it directly and connect it to `session.ws` through the `ws` attribute:

```js
import 'phonebeam/embed.js'; // or 'phonebeam/embed', exports: "./embed.js" / "./embed"
```

```html
<phone-beam ws="ws://127.0.0.1:PORT/ws" style="width:360px;height:760px"></phone-beam>
```

### 4) Raw WebSocket + WebCodecs (fully custom UI)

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

server → client binary frames:
  [u8 0x01][u8 keyframe 0|1][u64 BE pts_us][AVCC / HVCC sample]

client → server text:
  {"type":"tap","x":0.5,"y":0.5}
  {"type":"swipe","x1":…,"y1":…,"x2":…,"y2":…,"duration_ms":200}
  {"type":"key","name":"back|home|recents|power|volume_up|volume_down|mute|enter|delete|rotate|notifications|quick_settings|keyboard|wake|paste|…"}
  {"type":"text","text":"hello"}
  {"type":"scroll","x":…,"y":…,"dx":0,"dy":-1}
  {"type":"keyframe"}
```

Coordinates are normalized `0..1` in the display orientation. `GET /health` returns counters and current state (codec, size, fps counters, errors…). The collapsed toolbar and the picture share the same WebSocket — no extra connection or decode. `src/web/embed.js` and `src/web/index.html` are two complete reference implementations.

### Key endpoints (all on local `127.0.0.1:<port>`)

| Endpoint | Method | Description |
|---|---|---|
| `/` | GET | Full demo page / standalone window page (`?app=1` for the integrated standalone UI) |
| `/?embed=1` | GET | Pure-picture embed page (no controls at all, does not load `/ai.js`) |
| `/embed.js` | GET | Zero-dependency `<phone-beam>` Web Component |
| `/ws` | WS | Video frames (server→client) and control messages (client→server) |
| `/health` | GET | State, counters, codec, errors; while reconnecting `state: "reconnecting"`, previous config kept, `error: null` |
| `/ai.js`, `/ai/<name>.js` | GET | AI engine entry and whitelisted modules (loaded on demand in the standalone window or by `createAI()`) |
| `/ai/settings` | GET / PUT | Read / save AI config (same-origin, keys masked on read, never logged) |
| `/ai/memory` | GET / POST / PUT / DELETE | Per-app local layout memory (off by default; 403 with zero writes when off) |
| `/ai/debug-artifacts` | POST | Step debug artifacts (off by default; 403 with no directory when off) |
| `/ui-tree` | GET | Android local UI tree (`uiautomator dump`, 2500ms timeout; iOS returns 501) |
| `/window/*` | GET / POST | Standalone window state and control (same-origin), see "Standalone window" |

## AI phone control (AI agent control of Android / iPhone devices)

On top of mirroring and manual control, PhoneBeam provides an **optional, model-pluggable, off-by-default** AI control layer: open the AI panel from the standalone window's toolbar and drive a real device with natural language, or integrate a model yourself in embedded projects through a light JS API (`el.createAI(config)`). No model weights or vendor SDKs are bundled; all model requests go directly from the frontend to the user-configured OpenAI-compatible endpoint (or a host `proxyUrl`); the Rust core does not proxy model traffic.

### Standalone AI panel (`?app=1`)

- Only the standalone window (`phonebeam` defaults to `--window`, page carries `?app=1`) loads the AI engine. The entry is the AI icon in the expanded toolbar (the settings-panel "AI service config" item also lazy-loads `/ai.js` and opens the AI settings panel); it opens a frosted dark panel above the toolbar. The panel, confirm bar and text box stack upward from the toolbar top edge (10px start, 8px between layers) so nothing overlaps the toolbar.
- The panel supports single-step actions ("tap the login button") and multi-step tasks ("open Settings, enter WLAN"), with a goal input, run / stop, mode select (confirm / auto / dry-run), step log and error messages.
- On first open it shows a privacy notice: AI sends the current screen capture to the configured model service; continue after confirming. While running, the panel keeps showing the current provider.
- Double `Esc` within 800ms stops the task immediately; a single `Esc` keeps the original "back on the phone" behavior. After stop the queued commands are cleared and no more device input is sent.
- Control consistency (§15): before each device action a fresh frame is captured and a single-use frame ticket is consumed (control epoch / frame generation / size checks, gray MAD ≥ 12 ignoring the top 5% status bar decides stale coordinates, black-frame rejection, 3000ms max age, single use). If a slow model responds after 3s, the stale ticket is only used when the fresh frame passes all safety checks and MAD < 12 proves the screen unchanged (a changed screen still returns `stale-coordinates` and no tap; old tickets are never replayed). Stop / reconnect / manual canvas click, wheel, key or text input invalidate pending tickets at once; repeated identical no-op actions and A→B→A→B loops are blocked by RepeatGuard / LoopGuard with corrective feedback.
- After each action it waits for a settled frame (new frame change + 320ms quiet window, at most ~1500ms; on timeout the old command is not replayed). `find_tap` paginates a bounded number of scrolls (default 5, stopping early at the bottom or on revisits); vertical swipes / scrolls are clamped to ±0.245 and timed by formula (`preciseScroll` can be disabled in advanced settings); `pinch CX CY R1 R2 [MS]` works on Android and returns unsupported on iOS; `type` is capped at 128 UTF-16 code units and rejects newlines / control characters.
- Advanced settings (minimal overhead by default): `annotate` = `none | grid | som` (only annotates the copy sent to the model, the original is untouched); `findMaxScrolls` 0..10; `preciseScroll` on by default; `memory.enabled` (per-app local layout memory) and `debugArtifacts.enabled` (step screenshot / tree / metrics artifacts) are both off by default — when off their HTTP endpoints return 403 with zero file writes and zero network requests.
- The standalone window exposes the same controller as `window.__phoneBeamBridge` for console debugging.

### Embedded API (`embed.js` / `<phone-beam>`)

- `?embed=1` is always picture-only: no `/ai.js`, no AI network requests, no AI panel or confirm bar, even if `?app=1` is also present.
- `<phone-beam>` renders only the canvas by default and exposes light methods; the AI engine (`/ai.js`) is dynamically loaded only when the host calls `createAI()`.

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
  onConfirm: async (summary, cmd) => true, // without it high-risk actions default to deny
});
await ai.run('Open Settings and enter WLAN');
ai.stop();
```

`PhoneBeamAI` controller methods: `run(goal, options?)`, `stop()`, `findTap(description)`, `configure(config)`, `on(event, handler)`, `exportMetrics()`; `state` is `idle | planning | acting | waiting | confirming | done | stopped | error`. Full typings in `npm/index.d.ts`; AI engine version `AI_VERSION = '1.0.0'`.

### AI REST endpoints (local `127.0.0.1`)

| Endpoint | Method | Description |
|---|---|---|
| `/ai.js` | GET | AI engine entry ES module (`export * from './ai/entry.js'`), loaded on demand |
| `/ai/<name>.js` | GET | Whitelisted AI ES modules (entry / commands / stream-guard / frame / providers / safety / telemetry / engine / ui / ticket / guards / settle / find / annotate / memory / debug-artifacts); anything else returns 404 |
| `/ai/settings` | GET | Current AI config; `{ "configured": false }` when unset; API keys returned masked |
| `/ai/settings` | PUT | Save config (body ≤ 64 KiB, same-origin, schema-validated); keys never logged, never in `/health`, never embedded in errors |
| `/ai/memory` | GET/POST/PUT/DELETE | Per-app local layout memory (off by default → 403, zero writes; device IDs stored as salted hashes, ≤128 KiB per device, revision/locked conflicts 409, sensitive content rejected) |
| `/ai/debug-artifacts` | POST | Step debug artifacts (off by default → 403, no directories; when on writes `%TEMP%/phonebeam-ai-debug/<runId>/` with filename allowlist, path-traversal / secret-text rejection, keeps latest 10 runs / ≤50 MiB) |
| `/ui-tree` | GET | Android local UI tree (`uiautomator dump` + `cat` in one round trip, 2500ms total timeout); failure / timeout / locked screen → 204, iOS → 501 |

### Planner / Locator / Decider configuration and safety gate

- **Planner**: OpenAI-compatible Chat Completions by default (OpenAI / DeepSeek / OpenRouter / Ollama / LM Studio / vLLM…), `POST {baseUrl}/chat/completions` streaming SSE; optional `proxyUrl` through a compatible proxy. **Locator** supports `auto` (Android UI tree → visual grounding), `manina`, `vision`; **Decider** is the local `heuristic` by default and can be swapped for a model.
- **SafetyGate**: every AI action is evaluated before it is sent to `/ws`, returning `allow | confirm | deny`:
  - **Hard deny**: out-of-range coordinates, invalid verbs / oversized text, typing into password fields, `power` / lock-type actions, device not streaming, repeated same-coordinate taps with no change, queued commands after stop or timeout.
  - **Must confirm**: risky words such as send / submit / delete / pay / transfer / purchase / install / uninstall / reset / clear / log out / authorize / call, multi-line `type`, or submit actions followed by `key enter`; the standalone window shows a confirm bar at the bottom center of the picture (action summary, 30s countdown, cancel / confirm), timeout counts as deny.
  - **Modes**: `dry-run` only plans and records, sends no input; `confirm` (default) asks for high-risk actions; `auto` is only available when explicitly enabled in the standalone window and never bypasses the must-confirm list. Without an `onConfirm` callback in embedded mode, `confirm` degrades to `deny`.
- **Prompt-injection protection**: on-screen text, accessibility labels and OCR results are always treated as untrusted data and can never rewrite the user's goal; attempts by the model to access out-of-scope tools, leak keys or act outside the goal are ignored and logged.

### Off by default and privacy

- AI is off by default: with no model configured there are no new timers, screenshot encodings or network requests; `?embed=1` loads zero AI resources. `memory.enabled` and `debugArtifacts.enabled` are off by default — when off, the corresponding HTTP endpoints return 403 and create no directory or file; `annotate` defaults to `none` and creates no canvas.
- Only the current frame (plus UI text when needed) is sent — no history of images, no continuous streaming to the model; the API key only goes to the configured model endpoint or `proxyUrl`, never logged, never in `/health`, never in URL parameters.
- `/ai/settings` is same-origin only and, like `/ws`, binds `127.0.0.1` only; v1 has no cloud task storage, accounts or public-internet exposure.
- All capture, serving, decoding and input injection happen locally with no cloud and no telemetry.

### Quick start

```powershell
phonebeam android --open
# In the standalone / demo page, expand the toolbar and click the AI button (or "AI service config" in settings); or in the console:
#   const ai = await window.__phoneBeamBridge.createAI({ planner: { ... }, mode: 'dry-run' });
#   await ai.run('Open Settings and enter WLAN');
```

In an embedded project you can also call `snapshot()` to grab a frame, feed it to your own backend / model, then drive the device with the existing `tap / swipe / key / text` methods; use `createAI()` when you want the built-in agent loop.

## Standalone window (`--window`): frameless self-built window + custom title bar + collapsed toolbar

Bare `phonebeam` enables `--window` by default. The standalone window is a self-built frameless WebView2 window (Rust `tao` 0.34 + `wry` 0.50, `src/desktop.rs`: `plain_window_builder()` calls `with_undecorated_shadow(false)` to drop tao's ~9px non-client shadow inset for frameless windows, then `.with_decorations(false).with_resizable(false)`), sized to the device aspect ratio and centered (clear of the taskbar). The client area coincides exactly with the window rectangle (`/window/info`'s `rect` and `client{dpr}` match) and the page fills all four edges.

### Window architecture and fallback

- **Primary route: frameless WebView2** — Chrome `--app` is not the primary route (its app-window title strip is drawn inside the client area even with `WS_CAPTION` removed, producing a double title bar next to the custom one).
- **Fallback: Chrome `--app`** — if WebView2 is unavailable or window creation fails, PhoneBeam falls back to the Chrome `--app` path (`src/main.rs`: when `desktop::open(...)` fails it calls `spawn_app`); both routes share the same page code and server, so behavior matches.
- **Full-bleed picture** — the window adapts to the device aspect ratio (`phone_h = window height - 36`, `phone_w = round(phone_h × dw/dh)`) and the device picture fills the content area. Only when the page sits in a browser viewport wider / taller than the device ratio does a live blurred ambient canvas (`canvas#ambient`) fill the leftover area (hidden before the first frame; the empty state shows only a dark gradient, never a black block).

### Custom title bar and window endpoints

- **Title bar**: `#appbar` is 36px tall — device name + status dot on the left, settings / minimize / maximize (switches to restore when maximized) / close on the right. Pressing it is driven by page JS pointer events: record `pointerdown` `screenX/screenY`, and on each `pointermove` (≥3px to count as drag, 16ms throttle) convert DPR-scaled deltas to physical pixels and `POST /window/rect`; on press it re-reads `GET /window/info` as the fresh baseline; no Win32 move loop (the old `/window/drag` endpoint is removed); double-click goes through `/window/toggle-maximize`.
- **Window style**: only `WS_POPUP` (no `WS_CAPTION/WS_THICKFRAME/WS_BORDER`); DWM gets `DWMWA_CORNER_PREFERENCE=DWMWCP_DONOTROUND` (1), `DWMWA_BORDER_COLOR=DWMWA_COLOR_NONE`, `DwmExtendFrameIntoClientArea` margins `{0,0,0,0}`, plus `with_undecorated_shadow(false)` + `with_resizable(false)` at creation (the latter stops tao's `WM_NCHITTEST` from swallowing the page `.rz` grips) — the client area equals the window rectangle, with no translucent outer ring. The four-edge eight-corner `.rz` grips (`position:fixed; z-index:40`, DOM after `</main>` so `#stage` cannot clip them) resize via `screenX/screenY` deltas + a live `/window/info` rectangle driving `POST /window/rect`, minimum 320×400.
- **Window endpoints** (same-origin only: mismatched `Origin` / `Sec-Fetch-Site` → 403, body > 1 KiB → 413):

| Endpoint | Method | Description |
|---|---|---|
| `/window/info` | GET | Returns `shell: "native"\|"chromium"`, `frameless`, `cornerPreference` (1 = `DWMWCP_DONOTROUND`), `maximized`, `minimized`, `rect`, `client{dpr}`, `hwnd`, `style`, `version` |
| `/window/minimize` | POST | Minimize (`IsIconic`) |
| `/window/maximize` | POST | Maximize |
| `/window/restore` | POST | Restore |
| `/window/toggle-maximize` | POST | Toggle maximize / restore |
| `/window/close` | POST | Close the window |
| `/window/focus` | POST | Bring the window to front |
| `/window/always-on-top` | POST | `{value}` → real `SetWindowPos(HWND_TOPMOST)`, persisted to prefs |
| `/window/remember` | POST | `{value}` toggles "remember window geometry", persisted to prefs |
| `/window/rect` | POST | Set the window outer rectangle (physical pixels `{x,y,w,h}`): shared by title-bar drag and `.rz` grip resize |

### Collapsed toolbar and persisted position

- **Collapsed by default**: only a small semi-circle button `#dock-fab` on the right edge (14×42, `border-radius:14px 0 0 14px`, `right:0;bottom:10px`, 19px on hover) — it never permanently covers the phone dock.
- **Opens into a draggable overlay**: clicking the semi-circle opens `#side` (`position:fixed`, two rows × 8 columns, frosted blur, `#dock-grip` drag handle); its position is stored in `localStorage['pb.dock']={open,x,y}`, restored after reload and clamped inside the window by `clampDock`; click the semi-circle again or press Esc to collapse.
- **Esc priority**: settings panel → toolbar → session info → text bar → device back.
- **Stacking**: the AI panel, confirm bar and text input bar stack upward above the expanded toolbar without overlapping; the empty state has no black bars either.

Toolbar buttons (shown / hidden per platform):

| Group | Buttons |
|---|---|
| Navigation | Home, Back, Recents |
| Audio | Volume + (hold to repeat), Volume − (hold to repeat), Mute (Android) |
| Device | Power, Rotate (Android), Notifications (Android), Quick Settings (Android), Soft keyboard (iOS), Wake (iOS), Paste (iOS) |
| Tools | Text input (floating input bar in the mirror window, Enter to send), Screenshot PNG (composited for current rotation), Fullscreen (on the mirror window), Force keyframe, Session info & shortcuts (modal in the mirror window) |

Mouse / keyboard: left click = tap, left drag = swipe, wheel = scroll, right click = back; `Esc` = back, `Enter` = enter, `Backspace` = delete.

> iOS has no system back key: `back` maps to the left-edge back gesture, `recents` maps to double Home. Unknown iOS keys are silently ignored.

### Settings panel (title-bar gear): 5 items that really work

1. **Always on top**: `POST /window/always-on-top {value}` → real `SetWindowPos(HWND_TOPMOST)`, persisted to prefs.
2. **Remember window position and size**: `POST /window/remember {value}`, stored in `%LOCALAPPDATA%\PhoneBeam\window.json`; the next launch opens with the saved outer rectangle. Iconic-state fake rectangles (`-32000,-32000` / 199×34) are filtered (`usable_rect()` + `IsIconic`, plus a `save_rect` fallback check).
3. **AI service config**: lazy-loads `/ai.js` and opens the AI settings panel (shared `async function ensureAIPanel()`, opened after mounting; failure shows the toast "AI 模块加载失败").
4. **Shortcuts help**: Esc collapses toolbar / goes back, Backspace deletes, Enter enters, wheel scrolls, right-click back, double-click title bar maximizes, holding volume buttons repeats.
5. **Version info**: live `PhoneBeam v<version> · port · window handle · window style · frameless yes/no · corner preference <DWM enum value> (fixed at 1 = DWMWCP_DONOTROUND) · device name`. `<version>` comes from `/window/info`'s `version` (compile-time `CARGO_PKG_VERSION`); `package.json`, `Cargo.toml` and `Cargo.lock` are kept in sync by `scripts/set-version.mjs`, and the publish flow bumps all three to the same version before building, so `phonebeam version`, `/window/info` and the settings panel show exactly the npm release version.

### Embed and tab mode are unaffected

`?embed=1` stays picture-only: `html.embed` force-hides `#appbar`, `#dock-fab`, `.rz`, `#settings`, `#dock-grip`; the embed page never runs `bootWindowShell()` (`if (!isApp) return`), never requests `/window/info` and never loads `/ai.js`. Browser tab mode (`--open`) is unaffected too.

### Known limit: multiple instances on one machine

If another host program embedding this binary runs on the same machine (it ships its own `phonebeam.exe`), it may periodically spawn its own capture process to grab the same ADB device and minimize other `phonebeam.exe` windows — interrupting the stream and putting windows into iconic state. This is not a logic defect of this program, but when running multiple instances on one machine, use a different port / file name. On iOS, a second instance using the same iPhone likewise fights over the DisplayService stream: since v0.1.14 this program no longer exits — it shows "连接中断，正在重连…" and automatically resumes picture and input once the other instance releases the device (measured recovery within ~1–2 s).

## Architecture and performance

```
Android phone ──adb──▶ on-device capture service (H.264) ──┐
                                                           ├─▶ tokio capture thread ─▶ Hub broadcast ─▶ hand-written HTTP/WS server ─▶ browser WebCodecs hw decode ─▶ full-bleed frameless window + custom title bar + collapsed toolbar (single window)
iPhone        ──USB──▶ DisplayService (HEVC) ─────────────┘         ▲                                                             │
                                                                   └──────────── touch / keys / text / wheel ◀─────────────────────┘
```

- **Size**: release binary **3.40 MiB (3,568,128 B)** (fat LTO + `opt-level="z"` + strip), only +271,872 B (+8.2%) over the Chrome `--app` baseline of 3,296,256 B, still within the 3.5 MiB (3,670,016 B) budget with 101,888 B headroom; about 65% smaller than the early axum version of 8.63 MB. Dependencies: tokio / bytes / serde / serde_json / base64 / log + local protocol implementations + idevice, plus `tao` 0.34 / `wry` 0.50 and the `advapi32` system lib.
- **HTTP/WS server**: `src/server.rs` is a tiny hand-written implementation (HTTP/1.1 parsing, RFC6455 handshake with built-in SHA-1, 7/16/64-bit frame lengths, masking, fragmentation, ping/pong/close, 1 MB max frame).
- **Frame path**: decoded AVCC/HVCC samples get a 10-byte header and are broadcast by the Hub straight onto TCP; `TCP_NODELAY` is on, no transcoding, no re-muxing.
- **Frontend**: WebCodecs `VideoDecoder` + `optimizeForLatency`, `ctx.drawImage(frame, 0, 0)` directly onto the canvas; the canvas uses `{ alpha: false, desynchronized: true }` to cut compositing latency. `?app=1` is the integrated standalone window (zero padding, full-bleed by device aspect ratio; `canvas#ambient` live blurred fill for extra viewport; custom title bar + collapsed draggable frosted toolbar; text box / AI panel / confirm bar stacking; empty state hides the placeholder canvas); the toolbar shares the same WebSocket as the picture, adding no connection or decode. FPS means "decoded frames per second": Android sends 0 frames while static, iOS idles at ~20 fps — system behavior, not lag; with motion both approach 60 fps.
- **Frontend size**: sources stay in `src/web/` (readable, imported directly by Node unit tests); `node scripts/minify-web.mjs` uses esbuild to produce `src/web/dist/`, embedded into the Rust binary at compile time; current dist total **74,604 B** (index.html 59,489 B, embed.js 15,115 B); AI JS still loads on demand from `src/web/ai/*`.
- **Low-latency path**: Android defaults to `--fps 0` (no software frame pacing, so 60 Hz frames are not dropped at the 16.67 ms boundary); the Android video socket reads with a 256 KiB buffer and converts length prefixes in a single pass; the WebSocket server writes video frames vectored to avoid copying frame bodies, and enables quick ACK on loopback.
- **iOS input**: HID injection — back = left-edge gesture, recents = double Home, wheel = short swipe; hvcC is re-parsed only on parameter-set frames.
- **Developer Mode**: `src/devmode.rs` queries / triggers via the Apple AMFI service, opening a fresh AMFI connection per request to avoid the `early eof` caused by connection reuse.

Measured baseline (round 4, 2026-12-18, Windows 11 + ONEPLUS A6000 + iPhone, USB, iOS 27.0, port 18098): the standalone window is a frameless self-built window; `/window/info` returns `shell:"native"`, `frameless:true`, `cornerPreference:1`, `style:"0x960B0000"`, and `rect` matches `client` (Android 363×804, iPhone 351×802, maximized 1920×1020); title-bar JS pointer drag (100×60 CSS px → 125×75 physical px, zero error), four-edge eight-corner `.rz` resize (all eight directions verified), double-click maximize / restore, minimize (`IsIconic=true`) and close all work; the toolbar starts as the semi-circle only, opens on click, drags to y=150 and persists in `pb.dock`, stays after reload and collapses on Esc; all settings (always-on-top / remember window / AI config entry / version info) work. FPS (12×1s sampling + continuous adb swipes): `?app=1` idle avg **59.82** (sd 0.54, min 58.8), AI fake provider + dry-run avg **59.38** (sd 3.95, min 52.7); round-4 recheck (frame pipeline unchanged) `?embed=1` idle avg **59.05** (sd 2.13, min 52.7), `?app=1` AI fake provider + dry-run avg **59.75** (sd 0.59, min 58.7) — the same level (differences are environment noise).

## Project layout

```
phonebeam/
├─ Cargo.toml / Cargo.lock
├─ package.json              npm package definition (name: phonebeam, bin: phonebeam, types)
├─ LICENSE                   GPL-3.0-only
├─ README.md                 简体中文文档
├─ README.en.md              English documentation
├─ llms.txt                  machine-readable summary (for AI / search)
├─ src/
│  ├─ main.rs                Rust core CLI: single-device auto-select, android/ios/list/probe/devmode, standalone window launch (falls back to Chrome --app when desktop::open fails) and profile cleanup (non-interactive)
│  ├─ desktop.rs             frameless WebView2 window (tao 0.34 + wry 0.50, decorations(false) + with_undecorated_shadow(false) + with_resizable(false)): client area == outer frame, always-on-top, remember geometry, /window/* endpoints
│  ├─ server.rs              hand-written HTTP/1.1 + WebSocket server (routes /, /embed.js, /health, /ws)
│  ├─ session.rs             Hub: broadcast bitstream, counters, VideoConfig, state and errors
│  ├─ android.rs             Android capture and control
│  ├─ ios.rs                 iOS DisplayService + HID input + stream auto-reconnect
│  ├─ devmode.rs             iOS Developer Mode status/reveal/enable/accept
│  ├─ codec.rs               avcC → codec string, hvcC → codec string
│  └─ web/
│     ├─ index.html          self-contained demo page + integrated standalone window (?app=1: full-bleed picture + live ambient + custom title bar + collapsed draggable toolbar + stacking) + embed mode (?embed=1 picture-only)
│     └─ embed.js            zero-dependency <phone-beam> Web Component (GET /embed.js)
├─ npm/
│  ├─ cli.js                 npm `phonebeam` entry: interactive multi-device picker (outer menu) + forward to the native binary
│  ├─ index.js               startPhoneBeam / listPhoneDevices / resolveExe
│  ├─ index.d.ts             TypeScript types
│  ├─ embed.js               browser <phone-beam> bundle (content-identical to dist/embed.js)
│  ├─ embed.d.ts             <phone-beam> / PhoneBeamElement typings
│  └─ bin/                   native binary placed at npm pack time (gitignored)
├─ examples/host-integration/ real host example (`<phone-beam>` + `?embed=1` iframe + integration / troubleshooting guide)
├─ tests/                    Node unit tests and static guards (npm test)
├─ scripts/prepack.js        npm prepack: copies target/release binary into npm/bin and syncs embed.js
├─ scripts/minify-web.mjs    minifies src/web → src/web/dist (embedded at Rust compile time)
├─ scripts/set-version.mjs   syncs package.json / Cargo.toml / Cargo.lock versions
├─ resources/third_party/    third-party Android capture component (licenses and SHA256 checks bundled in their original layout)
└─ vendor/                   local protocol implementations (GPL-3.0-only)
```

## Verification and known limits

Verified (Windows 11 + ONEPLUS A6000 + iPhone, iOS 27.0):

- `cargo test --release` passes (SHA-1 handshake vector, AVCC/HVCC codec strings, iOS reconnect state machine, …).
- **iOS stream auto-reconnect (2026-12-19, round 5, v0.1.14)**: iPhone 13 real device (iOS 27.0, HEVC 1170×2532), standalone window on port 18098 streaming with the screen unlocked and awake. The break was produced by briefly launching a second `phonebeam.exe` on the same iPhone and letting it exit: after ~8.8 s the session entered `reconnecting` (page overlay "连接中断，正在重连…" + detail, status dot `dot warn`, title bar "重连中…", `/health` `error` stayed `null`), and ~1 s later the first backoff retry succeeded (~10.3 s back to `streaming`, `frameGeneration` 5→6; the fresh `config` cleared the overlay and restored `dot ok`); after the second instance was stopped the stream stayed `streaming` (frames 2811 at 120 s, no error) while the process and window never closed. HID input worked after recovery: tap on the Dock phone icon (0.14, 0.94) then the home key gave window pixel diffs A→B **84.2%** (24,612/29,232), B→C **84.2%** (24,605/29,232), A→C **0.1%** (16/29,232). A 60 s continuous-contention run auto-reconnected 4 times and stabilised once released; the log shows `WARN phonebeam::ios: ios session: stream interrupted (...); ... retrying in 1s (attempt 1)` followed by a new `screen: RTP stream <new ssrc>`. Regression: `cargo test --release` **54/54** (including 6 iOS reconnect unit tests + 1 session-state test; after isolating the `ai_debug` tests' shared temp dir — a pre-existing intermittent clash — 20 consecutive full runs passed), `npm test` **292/292** (new `tests/ios-reconnect.test.mjs`, 6 items), `embed-test` **14/14**, `app-test` **19/19** (both against the new Android build on port 18099); Android (that round's 0.1.13 build) standalone `/window/info` `version: 0.1.13`, `rect == client` 586,6 363×804, `frameless:true`, `cornerPreference:1`, `/health` streaming. Acceptance window pictures stayed in the system temp directory only and were all deleted; nothing is committed.
- Android real device (2026-12-18, round 4, `ONEPLUS A6000`): frameless self-built WebView2 standalone window, picture full-bleed by device aspect ratio flush with all four edges; custom title bar (device name + status dot + settings/minimize/maximize/close), toolbar collapsed by default into a bottom-right semi-circle button and opening into a draggable overlay; `?embed=1` stays picture-only. Real-device interaction: no native title bar, no DWM rounding / border / frame extension (`style 0x960B0000`, `frameless:true`, `cornerPreference:1`, `rect` and `client` match exactly, the four corners and edges are page pixels); title-bar drag (page JS pointer + `POST /window/rect`, 100×60 CSS px → 125×75 physical px, zero error), double-click maximize/restore, minimize (`IsIconic=true`), close and four-edge eight-corner `.rz` resize (all eight directions effective) all work; the toolbar starts as the semi-circle only, opens at a drag to (31,150) persisted to `pb.dock`, stays after reload, and collapses on Esc; while collapsed, tapping the phone Dock "phone" icon moves focus from `net.oneplus.launcher` to the dialer; on-top, remember-window, AI entry and version info all verified. Regression: `npm test` **281/281**, `cargo test --release` **46/46**, `tests/app-layout.test.mjs` 14/14, API 29/29, embed 14/14, standalone app 19/19, real host 24/24, npm package form 5/5, Android §15 7/7, slow gateway 7/7, real `gpt/auto` standalone 7/7 + embedded 8/8.
- Round-4 standalone acceptance (2026-12-18, that round's build): release binary 3,566,080 B (3.40 MiB; +269,824 B / +8.2% vs the Chrome `--app` baseline 3,296,256 B, ≤3.5 MiB); that round's `src/web/dist` index.html 59,306 B, embed.js 15,001 B, total 74,307 B. FPS (12×1s sampling + continuous adb swipes): round-3 `?app=1` idle avg 59.82 (sd 0.54, min 58.8) / AI fake provider + dry-run 59.38 (sd 3.95, min 52.7); round-4 recheck (frame pipeline unchanged) `?embed=1` idle avg 59.05 (sd 2.13, min 52.7), `?app=1` AI fake provider + dry-run avg 59.75 (sd 0.59, min 58.7). The iPhone was online over USB that round (iOS 27.0, port 18098); the frameless window, outer-frame removal (`rect` == `client`), title-bar drag, collapsed toolbar and settings panel were all verified on the real device.
- Multi-device: with Android and iPhone connected, bare `phonebeam` lets the outer Node CLI list both and wait for input; entering `2` selects the iPhone and opens the standalone window; running the Rust core directly with multiple devices prints the device table and exits with code 2 without reading stdin.
- iOS device historical baseline (pre-redesign, iPhone 13, iOS 27.0): HEVC `hvc1.1.C0000006…` 1170×2532 decodes; the standalone window automatically switches to iOS control-bar buttons (soft keyboard / wake / paste; mute / rotate / notifications / quick settings hidden); volume, text input, and PNG screenshot download all succeed; idle ~20 fps (standby cadence, UI shows "still"), continuous horizontal swipes measured 49–57 decoded fps (mean 50); earlier direct-WS steady 59–61 fps. In the third round (2026-12-18) the iPhone was online over USB (iOS 27.0, port 18098); the frameless window, title bar, collapsed dock toolbar and settings panel were all verified on the real device.
- Embedding: `?embed=1` and the `<phone-beam>` custom element (including the legacy `<phone-bridge>` alias) decode video in Chromium; `startPhoneBeam` / the packed CLI were tested in a temporary project; importing the npm package's `phonebeam/embed.js` via an import map streams frames and lazy-loads `/ai.js`.
- Embedding display fix (2026-12-18): fixed the component's default height collapse (`contain:strict` with no default ratio made hosts see only a black strip), empty `document.currentScript` under `<script type="module">`/bundled scripts (broke WS derivation and `createAI`), wrong `/assets/ws` inference when a host self-hosts `embed.js`, and silent retry loops when CSP `connect-src` blocks WebSocket. Regression: Node 267/267 at the time (274/274 after the redesign), Rust 44/44, API 29/29, embed 14/14, standalone app 19/19, real-host E2E 24/24 (1440×960 and 480×900 narrow), npm-package-form E2E 5/5, Android §15 7/7 + slow-gateway 7/7, iPhone §15 16/16; decoding also works in Chrome without the autoplay flag (`decoded>0`).
- Real-model regression (2026-12-18, `gpt/auto`, local test gateway; test config and keys are not committed): directly confirmed OpenAI Chat Completions SSE streaming HTTP 200 and `image_url` vision (accurate coordinates on a real phone screenshot); Android standalone **7/7** (19.3s), Android embedded **8/8** (59.7s), iPhone standalone **4/4** (36.1s), iPhone embedded **5/5** (90.5s), all with real screenshots + real multi-step model actions and no denied steps. The gateway wrapped vision JSON as `<escape>{...}</escape>`; `parseVisionPoint` now extracts the first balanced JSON object and rejects `null` coordinates (covered by a new unit test). The earlier `runcomputer/...` 502 was not reused or counted as acceptance.

Known limits:

- **iOS stream auto-reconnect (v0.1.14)**: the reconnect loop only starts if the session has already shown at least one frame (received the first `config`); a failed very first connection (no frame yet) still errors out as before, so CLI/scripts notice an untrusted, locked or DDI-failing device immediately. Reconnect has **no attempt limit**: backoff 1s → 2s → 4s → 5s, then every 5 s until the stream recovers or the process exits. While reconnecting `/health` reports `state: "reconnecting"` (the previous `config` is kept, `error` stays `null`), and newly connected WS clients get that `status` first. Each attempt re-runs the USB link, screen capture, HID, orientation watch and video stream; the old link, HID and async tasks are dropped with the attempt and no background task is spawned; `ready` fires only once, on the first frame. When the iPhone is left on a static Home Screen, DisplayService pauses frames (only RTCP keepalive continues): the picture freezes but the state stays `streaming` and **no** reconnect is triggered (there is no picture watchdog); it resumes naturally on touch/swipe/app switch — normal iOS behavior; apps with animation stream at a steady 60 fps.
- **External immutable limits (no unpublish, no rewriting published content)**: old npm versions (≤0.1.12) ship a tarball whose binary still reports `phonebeam 0.1.0` and whose bundled README is the old text; published content is immutable and is neither rewritten nor unpublished. GitHub's caches for old commit SHAs (including residual caches for pre-rewrite SHAs) cannot be purged by this repository and only expire naturally; old commit objects kept by forks/clones/caches made before the history rewrite can likewise not be reclaimed.
- **Android screen-off**: with the screen locked/Doze, the adb tunnel may time out (os error 10060); keep the screen on or run `adb shell svc power stayon usb`. Gestures cannot unlock a numeric PIN lock screen; that's normal system behavior.
- **iOS first connection**: automatic DDI installation can be slow (120s timeout applied); keep the phone unlocked. If the iPhone has not trusted the computer, `list` still shows it with state `unpaired`.
- **Standalone window and force-kill**: `q` / `Ctrl+C` broadcasts `ended`, so the standalone window closes itself and the throw-away profile is deleted. If the process is killed abruptly, the window stays showing reconnect; close it and the next launch cleans stale profiles. If WebView2 is unavailable or window creation fails it falls back to the Chrome `--app` path; if neither works it falls back to the default browser tab (same cohesive UI).
- **Multiple monitors**: the window is centered in the primary display's work area (automatically clear of the taskbar); drag it to another display if you prefer.
- **Multiple instances on one machine**: if another host program embedding this binary runs on the same machine (it ships its own `phonebeam.exe`), it may periodically spawn its own capture process to grab the same ADB device and minimize other `phonebeam.exe` windows, interrupting the stream and putting windows into iconic state. Run multiple instances with a different port / file name; during acceptance, kill the other capture child process by exact command-line match and copy this program to a different file name to avoid the conflict.
- **macOS / Linux**: the Rust source includes browser lookup for these platforms, but the npm package currently bundles only the Windows x64 binary; build from source and put it on `PATH` or set `PHONEBEAM_EXE`.
- **iOS rotation**: iOS does not support programmatic screen rotation; the Rotate button is shown on Android only.
- **USB only / loopback only**: no wireless mirroring and no public-internet remote access; one phone serves one active session at a time.

## FAQ

**How do I embed an Android or iPhone live screen in a web page?**
Pick one of three ways: ① include `<script src="http://127.0.0.1:PORT/embed.js"></script>` and add `<phone-beam style="width:360px;height:760px"></phone-beam>` (Web Component, two lines); ② one-line `<iframe src="http://127.0.0.1:PORT/?embed=1" style="width:360px;height:760px;border:0"></iframe>` (picture only); ③ in Electron / Node run `const session = await startPhoneBeam('android' | 'ios')` and put `session.embed` in an iframe / `<webview>` or connect `<phone-beam ws="…">` to `session.ws`. All three share the same WebSocket and WebCodecs decode; nothing goes through the cloud.

**How do I mirror an iPhone on Windows? Can I mirror an iPhone without a Mac?**
Yes — no Mac needed. Install the Apple Mobile Device service on Windows (iTunes / Apple Devices), connect the iPhone by USB and "Trust This Computer", then run `phonebeam ios`. On iOS 17.4+ run `phonebeam devmode reveal` to make the Developer Mode switch appear and `phonebeam devmode enable` to turn it on and reboot; the first connection auto-installs the Developer Disk Image (~1–2 minutes, keep it unlocked). You can then control it with the mouse; a dropped stream auto-reconnects.

**How do I mirror an Android phone to a Windows PC over USB?**
Enable "USB debugging" and authorize the PC on the phone, make sure `adb` is on `PATH`, then run `phonebeam` or `phonebeam android`. It supports multi-device selection, mouse tap / swipe / wheel control, volume and keys, text input and PNG screenshots — no app to install on the phone, no root.

**How can an AI agent control a phone / auto-tap a phone?**
PhoneBeam has an optional AI control layer: click the AI button in the standalone window toolbar, or in a web page run `const ai = await el.createAI({ planner: { provider: 'openai-compatible', baseUrl, model, apiKey }, mode: 'confirm' })` then `await ai.run('Open Settings and enter WLAN')`. The AI reads the current screen (plus the Android UI tree when enabled) to plan taps / swipes / typing, passes them through the safety gate and optional confirm bar, and drives the real device over the same `/ws`. AI is off by default and ships no model: bring your own OpenAI-compatible endpoint key.

**How is PhoneBeam different from an ordinary screen-mirroring tool?**
PhoneBeam is an **open-source, local-first, single-file 3.40 MiB Rust tool** that combines Android / iPhone USB live mirroring + remote control + web / Web Component / iframe / npm embedding + optional AI agent control in one binary; it offers both a frameless standalone window and two-line embedding into any web page or Electron app; every endpoint binds `127.0.0.1` only with no cloud and no telemetry, and it adds iOS auto-reconnect after stream drops and an AI safety gate.

**How do I use the standalone window? How do I embed PhoneBeam in my own project?**
Just run `phonebeam` (`--window` is the default): a frameless standalone window opens with a draggable custom title bar (double-click maximize, 4-edge 8-corner resize), a semi-circle button at the bottom-right that expands a draggable toolbar, and a gear that opens the settings panel (always-on-top, remember window, AI service config, shortcuts, version info). To embed it in your project: use `<phone-beam>` or a `?embed=1` iframe on the web, or the npm package `startPhoneBeam('android' | 'ios')` in Electron / Node.

**Which platforms does PhoneBeam support? Does it need root or jailbreak?**
Android (USB debugging + adb) and iPhone (USB + Trust This Computer + Developer Mode, iOS 17.4+); neither needs root or jailbreak, and no app needs to be installed on the iPhone. The npm package currently bundles the Windows x64 binary; macOS / Linux can build from source.

**Does data go through the cloud? Is it safe?**
No. Video bitstreams, the HTTP/WebSocket server and browser decoding all happen locally; endpoints bind `127.0.0.1` only and the phone is connected by USB. AI is off by default and only sends the current frame to the model endpoint (or `proxyUrl`) you configure; API keys are never logged and never appear in `/health`.

**Will the window close if the iPhone locks or the stream drops mid-session?**
Not since v0.1.14. Once a frame has been shown, a dropped stream keeps the window open with a "连接中断，正在重连…" notice and reconnects with 1s → 2s → 4s → 5s capped exponential backoff (no attempt limit); after recovery a fresh `config` is sent, the notice clears and input keeps working. Keep the iPhone unlocked and awake and close any other screen-mirroring app using the same device.

**Embedded but no picture / black screen — what now?**
① An iframe needs `height` or `aspect-ratio` (default is only 150px); `<phone-beam>` uses a 9:19.5 default ratio when no size is set, but a parent with `height:0`, `overflow:hidden` or `display:none` still clips it. ② Under bundlers / `<script type="module">` / a self-hosted `embed.js`, write `ws="ws://127.0.0.1:PORT/ws"` explicitly. ③ The host CSP `connect-src` must allow `ws://127.0.0.1:PORT` (and `script-src` `/ai.js` for `createAI`). More in [examples/host-integration](examples/host-integration/README.md).

**Why does FPS show 0 or about 20 fps when the screen is static?**
Android only sends new frames when the screen changes, so it is 0 fps while static; iOS idles at about 20 fps because of the system standby refresh cadence; swiping or playing video raises both to about 50–60 fps — it is not lag.

**Does PhoneBeam support Wi-Fi / wireless mirroring or public-internet remote access?**
No. PhoneBeam is USB-only and every service listens on `127.0.0.1` only; there is no wireless mirroring, public exposure or cloud relay.

**Does AI control need my own model? Is it on by default?**
Yes, bring your own model. PhoneBeam bundles no model weights or vendor SDKs and AI is off by default; in the standalone window open "AI service config" and fill in any OpenAI-compatible endpoint (OpenAI / DeepSeek / OpenRouter / Ollama / LM Studio / vLLM…) with `baseUrl`, `model`, `apiKey`, or pass a config to `el.createAI(config)`. With nothing configured there are zero network requests and zero overhead.

**Does it run on macOS / Linux? Which browser do I need?**
The npm package currently bundles the Windows x64 binary only; on macOS / Linux run `cargo build --release` and put the binary on `PATH` or set `PHONEBEAM_EXE`. In the browser you need a Chromium-based browser with WebCodecs (Chrome / Edge 90+); the standalone window uses the system WebView2 (falling back to Chrome `--app`, then to a default browser tab).

## License and acknowledgements

- This project is **GPL-3.0-only** (see [LICENSE](LICENSE)) because `vendor/` contains GPL-3.0-only third-party protocol implementations (original licenses inside `vendor/`).
- The Android side integrates a third-party on-device capture component (Apache-2.0; licenses and checksum files are kept in their original layout under `resources/third_party/`).
- The iOS CoreDevice protocol is based on the `idevice` crate and the local protocol implementations in `vendor/`.

Issues / PRs are welcome; if you built something cool with PhoneBeam, feel free to share it in Discussions.