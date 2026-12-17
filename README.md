# PhoneBeam

> 把 Android / iOS 手机画面投到你的电脑、浏览器或任意项目里。
> **一个约 2.9 MB 的 Rust 单文件二进制：终端一条命令启动、深色氛围底 + 圆角手机画面 + 悬浮胶囊控制栏的单窗口、以及两行接入的 `<phone-beam>` Web Component / npm 包。**

[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE) ![Rust](https://img.shields.io/badge/Rust-2021-orange.svg) ![Binary](https://img.shields.io/badge/release-2.9%20MB-brightgreen.svg)

**语言 / Language：** 简体中文 | [English](README.en.md)

PhoneBeam 把 Android / iOS 采集会话、本地 HTTP + WebSocket 服务、浏览器 WebCodecs 硬解和触控 / 按键回传整合进一个单文件二进制。

**关键词：** Android 投屏到电脑、iPhone 投屏到 Windows、无需 Mac 投屏 iPhone、手机画面嵌入网页、Electron 手机投屏、WebCodecs 低延迟投屏、USB 手机反控、Rust 投屏工具、单文件 CLI、Web Component。

**AI / 搜索摘要：** PhoneBeam 是一个开源、本地运行、单文件约 2.9 MB 的 Android / iOS 投屏与反控工具：终端一条命令打开独立窗口，两行代码把手机画面嵌入任意网页，或通过 npm 在 Electron / Node 中启动会话；画面经 USB 采集、本机 HTTP/WebSocket 传输、浏览器 WebCodecs 硬件解码，不经过云端。完整机器可读摘要见 [llms.txt](https://github.com/Siblingsl/phonebeam/blob/main/llms.txt)。

## 特性

- **终端一条命令启动**：直接输入 `phonebeam`，自动发现 USB 上的 Android / iPhone；只有一台直接投屏，有多台时列出菜单让你选。
- **一体化独立单窗口**：深色渐变氛围底上居中放置圆角手机画面框（14px 圆角、细描边、柔和阴影），上下左右留白一致；窗口内部右侧悬浮一条 42px 宽的玻璃质感胶囊控制栏，垂直居中、不贴边、不遮挡画面。控制栏包含：
  主页 / 返回 / 多任务 / 音量 ±（长按连续）/ 静音 / 电源 / 旋转 / 通知栏 / 快捷设置 / 软键盘 / 唤醒 / 粘贴 / 文本输入 / 截图 PNG / 全屏 / 关键帧 / 会话信息。
- **内嵌到任何项目**：`<script src="…/embed.js">` + `<phone-beam>` 两行接入，或一行 `iframe`，或 npm 包在 Electron/Node 主进程一行 `startPhoneBeam('ios')`。
- **极致体积**：release 单文件约 **2.9 MB**（手写极简 HTTP/1.1 + WebSocket 服务，fat LTO + `opt-level="z"` + strip）。
- **高帧率**：码流零转码直通，Chrome/Edge 硬件解码；Android 静止不发帧（按变化编码），画面变化时 ~60 fps；iOS 连续滑动实测 49–57 fps（WS 直连稳态 59–61 fps），静止约 20 fps 属于系统待机节拍。
- **无需 Mac 开 iOS 开发者模式**：`phonebeam devmode reveal` 让 iPhone 的「开发者模式」开关显形，`enable` 请求开启并重启。

## 适用场景

- 在 Windows 上投屏并反控 Android 手机（USB / adb，无需在手机上安装额外 App）。
- 没有 Mac 的情况下，在 Windows 上查看并操作 iPhone 画面。
- 在 Electron 桌面端、网页管理后台、客服 / 测试平台或任意前端项目中嵌入实时手机画面。
- 自动化演示、设备监控、教程录制等需要低延迟、本机直连、无云端依赖的场景。
- 寻找 Rust 编写、单文件小体积、同时支持 Android + iOS + Web 嵌入的开源投屏方案。

## 环境要求

| 平台 | 要求 |
|---|---|
| Android | 已安装 `adb`（在 `PATH` 中）；手机开启「USB 调试」并授权此电脑；投屏时保持亮屏（息屏/Doze 会导致 adb 隧道超时） |
| iOS | Windows 安装 Apple Mobile Device 服务（iTunes / Apple Devices）；数据线连接并「信任此电脑」；iOS 17.4+ 需开启「开发者模式」。首次连接会自动安装 Developer Disk Image（可能需 1–2 分钟并保持解锁） |
| 浏览器 | 支持 WebCodecs 的 Chromium 内核浏览器（Chrome / Edge 90+） |

## 安装

### 方式一：npm（推荐）

```bash
npm install -g phonebeam
phonebeam            # 直接启动
```

npm 包内置 Windows x64 原生二进制，安装后即得 `phonebeam` 命令；也可以在任意 Node / Electron 项目里 `require('phonebeam')`（见下文「内嵌」）。
macOS / Linux 请用方式二构建后把二进制放到 `PATH`，或设置 `PHONEBEAM_EXE=/path/to/phonebeam`。

### 方式二：从源码构建

需要 Rust 工具链（stable）。

```bash
git clone <your-repo-url> phonebeam
cd phonebeam
cargo build --release                # 产物：target/release/phonebeam(.exe)

# 让终端可以直接输入 phonebeam：
cargo install --path .               # 安装到 ~/.cargo/bin（默认在 PATH 中）
# 或手动把 target/release/phonebeam(.exe) 复制到任意 PATH 目录
```

> 交互式多设备选择菜单位于外层 npm 命令（`npm/cli.js`）：请使用 `npm install -g phonebeam`（或源码目录 `npm link`）来获得带菜单的 `phonebeam` 命令；
> `cargo install` 安装的 Rust 核心是非交互的——单设备自动启动，多设备时打印设备表并提示用 `-s <id>`。

## 快速开始

```powershell
phonebeam                # 自动选择设备并弹出独立窗口（圆角画面 + 悬浮胶囊控制栏；多台设备时由外层 CLI 显示选择菜单）
phonebeam list           # 查看已连接设备
phonebeam -s 6d706def    # 指定 adb serial / iOS UDID 启动
phonebeam android --open # 投 Android，在浏览器标签页打开（带完整演示页头尾）
phonebeam ios            # 明确投 iOS
```

多设备时的交互选择（由外层 `phonebeam` 命令，即 `npm/cli.js` 显示；选完后才启动 Rust 核心）：

```
发现 2 台设备，选择要投屏的一台：
  [1] android 6d706def               ONEPLUS A6000            device
  [2] ios     00008110-000110340E... iPhone (iOS 27.0)        usb
输入序号 [1-2]（q 退出）：
```

> 多设备选择菜单放在外层 Node CLI（`npm/cli.js`）：它先调用核心 `list --json`，在终端让用户输入序号，再以 `phonebeam android|ios -s <id>` 启动核心。
> Rust 核心本身完全不读 stdin（单设备自动启动；多设备直接打印设备表并以退出码 2 结束，提示使用 `-s`），`stdout` 始终只输出 JSON 行，脚本/Electron/Node 调用不会被交互提示阻塞。

### 命令表

| 命令 | 说明 |
|---|---|
| `phonebeam` | 自动探测设备并启动独立窗口（圆角画面 + 窗内悬浮胶囊控制栏）；多设备时交互选择 |
| `phonebeam -s <id>` | 指定设备启动（`--serial` / `--udid` 同义） |
| `phonebeam list [--json]` | 列出 Android / iOS 设备 |
| `phonebeam android [options]` | 启动 Android 会话（AVC/AVCC） |
| `phonebeam ios [options]` | 启动 iOS 会话（CoreDevice DisplayService，HEVC/HVCC + HID 输入） |
| `phonebeam probe --port <n> [--seconds <n>]` | 轮询 `/health` 直到有帧并打印 |
| `phonebeam devmode [status\|reveal\|enable\|accept] [--udid <id>]` | 查询/触发 iPhone「开发者模式」（无需 Mac） |
| `phonebeam version` / `phonebeam help` | 版本 / 帮助 |

### 选项

| 选项 | 默认 | 说明 |
|---|---|---|
| `-s, --serial <id>` / `--udid <id>` | 第一台可用设备 | 指定 adb serial 或 iOS UDID |
| `--port <n>` | `0` | 本地 HTTP/WS 端口，0 = 系统分配空闲端口 |
| `--max-size <px>` | `1600` | Android 最长边像素，0 = 原生分辨率 |
| `--bit-rate <bps>` | `8000000` | Android 视频码率 |
| `--fps <n>` | `60` | Android 帧率上限 |
| `--window` / `--app` | 无参数启动时默认开启 | 弹出独立窗口（圆角手机画面 + 窗内悬浮胶囊控制栏，自动避开任务栏居中） |
| `--open` | 关 | 就绪后在默认浏览器打开本地演示页 |
| `--json` | 关 | `list` 输出 JSON |

每条推流命令都会在 `127.0.0.1:<port>` 启动本地服务，并在 `stdout` 打印一行 JSON：

```json
{"event":"ready","platform":"android","id":"6d706def","device":"ONEPLUS A6000","port":57732,"url":"http://127.0.0.1:57732/","ws":"ws://127.0.0.1:57732/ws","health":"http://127.0.0.1:57732/health"}
```

会话结束时打印 `{"event":"ended","platform":"…","reason":"…"}`；`stderr` 为日志（`RUST_LOG=debug|info|off`）。

## 独立窗口（`--window`）与悬浮胶囊控制栏

无参数 `phonebeam` 默认启用 `--window`：启动单个 Chrome/Edge `--app` 无地址栏窗口，按系统工作区（自动避开任务栏）居中放置。

- **暗色氛围背景 + 圆角画面框**：窗口背景为低对比度深色径向渐变；手机画面按比例适配并带 14px 圆角、1px 高光描边与柔和投影，上下左右保留 12px 呼吸留白。
- **窗内悬浮胶囊控制栏**：位于窗口内部右侧 10px、垂直居中；42px 宽的圆角玻璃胶囊（半透明渐变、细边框、轻模糊），内置 32px 图标按钮，按 Android / iOS 自动显示可用按钮。胶囊不贴边、不遮挡画面，按钮总数较少时自动居中收紧。
- 每个会话使用一次性浏览器 profile，保证 `--window-size` / `--window-position` 生效；正常结束（`q` / `Ctrl+C` / 设备断开）时窗口自动关闭并清理 profile。

控制栏按钮（按设备平台自动显示/隐藏）：

| 分组 | 按钮 |
|---|---|
| 导航 | 主页、返回、多任务 |
| 音量 | 音量 +（长按连续）、音量 −（长按连续）、静音（Android） |
| 设备 | 电源键、旋转屏幕（Android）、下拉通知栏（Android）、快捷设置（Android）、切换软键盘（iOS）、唤醒屏幕（iOS）、粘贴（iOS） |
| 工具 | 输入文本（主窗口弹出浮动输入框，回车发送）、截图保存 PNG（按当前旋转方向合成）、全屏（主窗口全屏）、强制关键帧、会话信息与快捷键（主窗口弹出） |

鼠标/键盘：左键点击=点按、左键拖拽=滑动、滚轮=滚动、右键=返回；`Esc` 返回、`Enter` 回车、`Backspace` 删除。

> iOS 没有系统返回键，`back` 映射为左边缘返回手势；`recents` 映射为双击 Home。iOS 未知按键会静默忽略。

## 内嵌到任意项目

### 1) `<phone-beam>` Web Component（推荐，2 行）

```html
<script src="http://127.0.0.1:PORT/embed.js"></script>
<phone-beam style="width:360px;height:760px"></phone-beam>
```

- 不写 `ws` 属性时自动连接 `embed.js` 所在主机的 `/ws`；多会话可写 `ws="ws://127.0.0.1:OTHER_PORT/ws"`。
- 零依赖、Shadow DOM 隔离、自适应容器尺寸、支持旋转；旧标签 `<phone-bridge>` 作为兼容别名保留。
- 属性/方法：`el.status`（`{ ready, state, fps, idle, decoded, frames, config, error }`）、`el.wsUrl`、`el.send(obj)`、
  `el.key('home'|'back'|'recents'|'power'|'volume_up'|'volume_down'|'mute'|'rotate'|…)`、`el.tap(x,y)`、`el.swipe(x1,y1,x2,y2,ms)`、`el.text('…')`、`el.keyframe()`。
- 事件：`ready`（detail = config）、`stats`（detail = `{fps,idle,decoded}`，每秒）、`error`、`ended`。
- React/Vue 中直接使用自定义标签即可（如 `<phone-beam style={{width:360,height:760}} />`）。

### 2) 一行 iframe（零代码）

```html
<iframe src="http://127.0.0.1:PORT/?embed=1" style="width:360px;height:760px;border:0"></iframe>
```

`?embed=1` 只显示纯画面，不展示任何控制栏（页头、底部工具栏、右侧胶囊均无）；即使同时带 `?app=1` 也不会显示控制栏。触控、滚轮、右键返回与按键仍可用。

### 3) npm 包：Electron / Node 主进程调用

```bash
npm install phonebeam
```

```js
// CommonJS
const { startPhoneBeam, listPhoneDevices } = require('phonebeam');

const devices = await listPhoneDevices();          // { devices: [{ platform, id, name, state }] }

const session = await startPhoneBeam('ios');       // 或 'android'
// session.url   → http://127.0.0.1:<port>/          （浏览器演示页）
// session.embed → http://127.0.0.1:<port>/?embed=1  （iframe / <webview> 纯画面，无页头/底栏/控制栏）
// session.ws    → ws://127.0.0.1:<port>/ws          （<phone-beam ws={session.ws}>）
// session.port / session.device / session.platform / session.id / session.child

session.onEnded((reason) => { /* 设备断开，决定是否重启 */ });
session.stop();
```

```ts
// TypeScript：包内自带 npm/index.d.ts
import { startPhoneBeam, type PhoneBeamStartOptions } from 'phonebeam';
const session = await startPhoneBeam('android', { maxSize: 1280, fps: 60, bitRate: 8_000_000 });
```

`startPhoneBeam(platform, options)` 可选参数：`exe`、`serial`、`port`、`maxSize`、`bitRate`、`fps`、`window`、`open`、`log`。
返回的 Promise 在收到 `ready` 后 resolve；失败时 reject 并附带子进程 stderr 末尾几行。旧 API 名 `startPhoneBridge` 仍可用。
嵌入页面（iframe / `<webview>`）请使用 `session.embed`（即 `?embed=1` 纯画面、无任何控制栏）；`session.url` 是带演示页头/工具栏的完整演示页。
二进制查找顺序：`options.exe` → 环境变量 `PHONEBEAM_EXE` → 包内 `npm/bin/phonebeam.exe`（Windows x64）→ 源码仓库 `target/{release,debug}` → `PATH` 中的 `phonebeam`。

### 4) 直接连 WebSocket + WebCodecs（完全自定义 UI）

连接 `ws://127.0.0.1:<port>/ws`：

```
server → client 文本:
  {"type":"config","platform":"android|ios","device":"…","codec":"avc1.640020|hvc1.…","mime":"video/avc|video/hevc",
   "description":"<base64 avcC/hvcC>","width":606,"height":1280,"rotation":0}
  {"type":"size","width":…,"height":…}
  {"type":"rotation","degrees":90}
  {"type":"status","state":"…","detail":"…"}
  {"type":"error","message":"…"}
  {"type":"ended","reason":"…"}

server → client 二进制帧:
  [u8 0x01][u8 keyframe 0|1][u64 BE pts_us][AVCC / HVCC 样本]

client → server 文本:
  {"type":"tap","x":0.5,"y":0.5}
  {"type":"swipe","x1":…,"y1":…,"x2":…,"y2":…,"duration_ms":200}
  {"type":"key","name":"back|home|recents|power|volume_up|volume_down|mute|enter|delete|rotate|notifications|quick_settings|keyboard|wake|paste|…"}
  {"type":"text","text":"你好"}
  {"type":"scroll","x":…,"y":…,"dx":0,"dy":-1}
  {"type":"keyframe"}
```

坐标均为“显示方向”上的归一化 `0..1`。`GET /health` 返回计数与当前状态（codec、宽高、fps 计数、错误等）。
独立窗口内的胶囊控制栏与画面共用同一条 WebSocket，不增加额外连接或解码开销。`src/web/embed.js` 与 `src/web/index.html` 是两份完整参考实现。

## 架构与性能

```
Android 手机 ──adb──▶ 设备端采集服务 (H.264) ──┐
                                               ├─▶ tokio 采集线程 ─▶ Hub 广播 ─▶ 手写 HTTP/WS 服务 ─▶ 浏览器 WebCodecs 硬解 ─▶ 圆角画面 + 悬浮胶囊控制栏（单窗口）
iPhone     ──USB───▶ DisplayService (HEVC) ───┘         ▲                                                       │
                                                       └──────────── 触控 / 按键 / 文本 / 滚轮 ◀────────────────┘
```

- **体积**：release 二进制约 **2.9 MB**（较早期 axum 版本 8.63 MB 减少约 65%）。依赖仅 tokio/bytes/serde/serde_json/base64/log + 本地协议实现 + idevice。
- **HTTP/WS 服务**：`src/server.rs` 为手写的极小实现（HTTP/1.1 解析、RFC6455 握手用内置 SHA-1、7/16/64 位帧长、掩码、分片、ping/pong/close，单帧上限 1 MB）。
- **帧路径**：解码后的 AVCC/HVCC 样本只加 10 字节头，经 Hub 广播直写 TCP；`TCP_NODELAY` 开启，无转码、无重新封装。
- **前端**：WebCodecs `VideoDecoder` + `optimizeForLatency`，`ctx.drawImage(frame, 0, 0)` 直接上屏；`?app=1` 为一体化独立窗口（氛围背景 + 圆角画面框 + 窗内悬浮胶囊控制栏），控制栏与画面共用同一条 WebSocket，不增加额外连接或解码。帧率口径为“每秒解码帧数”，Android 静止 0 帧/解码 0 fps、iOS 静止约 20 fps 属于系统特性（并非卡顿），画面变化时两端均 ~60 fps。
- **iOS 输入**：HID 注入，返回=左边缘手势、多任务=双击 Home、滚轮=短滑动手势；只在参数集帧重解析 hvcC。
- **开发者模式**：`src/devmode.rs` 通过 Apple AMFI 服务查询/触发；修复了原实现复用连接导致 `early eof` 的问题（每次请求新建 AMFI 连接）。

实测基线（Windows 11 + Chrome 硬件解码，OnePlus 6 / iPhone 13）：Android 756×1600 AVC 解码正常，独立窗口 443×805（1536×864 工作区居中、不压任务栏），窗内圆角画面 + 悬浮胶囊栏 15 个 Android 按钮完整显示无滚动；iOS 1170×2532 HEVC 独立窗口 435×805，胶囊自动收紧为 iOS 按钮并垂直居中，拖动 42–59 fps；WS 直连稳态 59–61 fps（iOS）。

## 目录结构

```
phonebeam/
├─ Cargo.toml / Cargo.lock
├─ package.json              npm 包定义（name: phonebeam, bin: phonebeam, types）
├─ LICENSE                   GPL-3.0-only
├─ README.md                 简体中文文档
├─ README.en.md              English documentation
├─ src/
│  ├─ main.rs                Rust 核心 CLI：单设备自动选择、android/ios/list/probe/devmode、单窗口布局（工作区居中/圆角画面/胶囊留白）与 profile 清理（非交互）
│  ├─ server.rs              手写 HTTP/1.1 + WebSocket 服务（路由 /、/embed.js、/health、/ws）
│  ├─ session.rs             Hub：广播码流、计数器、VideoConfig
│  ├─ android.rs             Android 采集与控制
│  ├─ ios.rs                 iOS DisplayService + HID 输入
│  ├─ devmode.rs             iOS 开发者模式 status/reveal/enable/accept
│  ├─ codec.rs               avcC → codec string、hvcC → codec string
│  └─ web/
│     ├─ index.html          自包含演示页 + 一体化独立窗口（?app=1：氛围底 + 圆角画面 + 悬浮胶囊控制栏）+ 内嵌模式（?embed=1）
│     └─ embed.js            零依赖 <phone-beam> Web Component（GET /embed.js）
├─ npm/
│  ├─ cli.js                 npm `phonebeam` 命令入口：多设备交互选择（外层菜单）+ 转发到原生二进制
│  ├─ index.js               startPhoneBeam / listPhoneDevices / resolveExe
│  ├─ index.d.ts             TypeScript 类型
│  └─ bin/                   npm pack 时自动放入的原生二进制（gitignore）
├─ scripts/prepack.js        npm prepack：把 target/release 二进制复制进 npm/bin
├─ resources/third_party/    Android 端第三方采集组件（含许可证与 SHA256 校验文件，保留原始目录结构）
└─ vendor/                   本地协议实现（GPL-3.0-only）
```

## 验证与已知边界

已验证（Windows 11 + OnePlus 6 / iPhone 13）：

- `cargo test --release` 通过（SHA-1 握手向量、AVCC/HVCC codec string）。
- Android 真机：`phonebeam` 自动探测并弹出单个独立窗口（443×805，避开任务栏居中）——深色氛围底、圆角手机画面框（四周留白一致）、窗内右侧悬浮玻璃胶囊控制栏（42px 宽、垂直居中、不遮挡画面）；15 个 Android 按钮完整显示且无滚动条；Playwright 验证文本框与胶囊位置不重叠；WebCodecs 硬件解码 AVC 正常。
- 多设备选择：同时连接 Android 与 iPhone 时执行无参数 `phonebeam`，外层 Node CLI 列出两台设备并等待输入；输入 `2` 成功选择 iPhone 并启动独立窗口；Rust 核心直接运行遇到多设备时打印设备表并以退出码 2 返回，不读 stdin。
- iOS 真机（iPhone 13，iOS 27.0）：HEVC `hvc1.1.C0000006…` 1170×2532 解码正常；独立窗口自动切到 iOS 控制栏按钮（软键盘 / 唤醒 / 粘贴，隐藏静音 / 旋转 / 通知栏 / 快捷设置）；音量、文本输入、PNG 截图下载均无报错；静止约 20 fps（待机节拍，界面显示「静止」），连续横向滑动实测解码 49–57 fps（均值 50）；此前 WS 直连稳态 59–61 fps。
- 内嵌：`?embed=1`、`<phone-beam>` 自定义元素（含旧标签 `<phone-bridge>` 兼容别名）在 Chromium 中均成功解码出画面；`startPhoneBeam` / CLI 安装包在临时项目中实测可用。

已知边界：

- **Android 息屏**：手机锁屏休眠（Doze）时 adb 隧道可能超时（os error 10060），请保持亮屏或 `adb shell svc power stayon usb`；测试时如停在数字密码锁屏，滑动手势不会解锁属于正常系统行为。
- **iOS 首次连接**：自动安装 DDI 可能较慢（已加 120s 超时）；需保持解锁。iPhone 未信任电脑时 `list` 仍会列出但状态为 `unpaired`。
- **独立窗口与强杀**：`q` / `Ctrl+C` 会广播 `ended` 让独立窗口自行关闭并删除一次性 profile；若直接强杀进程，窗口会停留并显示重连，关闭该窗口后下次启动会自动清理残留 profile。找不到 Chrome/Edge 时回退到默认浏览器标签页（页面仍使用同一套一体化界面）。
- **多显示器**：窗口默认按主显示器工作区居中（自动避开任务栏）；需要放到其他显示器时手动拖动窗口即可。
- **macOS / Linux**：Rust 源码包含对应平台的浏览器查找逻辑，但 npm 包目前只内置 Windows x64 二进制；其他平台请自行构建并放入 `PATH` 或设置 `PHONEBEAM_EXE`。
- **iOS 旋转**：iOS 侧不支持程序化旋转屏幕，控制栏的旋转按钮仅在 Android 显示。

## 常见问题（FAQ）

**Windows 上如何投屏 iPhone？没有 Mac 可以用吗？**
可以。安装 Apple Mobile Device 服务，用数据线连接并信任电脑，运行 `phonebeam ios`。iOS 17.4+ 如未显示开发者模式，可运行 `phonebeam devmode reveal` 让开关显形，再运行 `phonebeam devmode enable` 开启并重启；首次连接会自动处理 Developer Disk Image，全程不需要 Mac。

**Android 手机怎么投屏到 Windows 电脑？**
手机开启 USB 调试并授权电脑，确保 `adb` 可用，运行 `phonebeam` 或 `phonebeam android`。支持多设备选择、鼠标点击 / 滑动 / 滚轮反控、音量与按键、文本输入和 PNG 截图。

**怎么把手机画面嵌入网页、Electron 或自己的项目？**
- 网页：`<script src="http://127.0.0.1:PORT/embed.js"></script>` + `<phone-beam style="width:360px;height:760px"></phone-beam>`。
- iframe / `<webview>`：使用 `session.embed`（即 `?embed=1` 纯画面，无任何控制栏）。
- Electron / Node：`const session = await startPhoneBeam('android' | 'ios')`。

**支持 iOS 吗？需要越狱吗？**
支持 iPhone 真机投屏和 HID 反控，不需要越狱；需要数据线、信任此电脑，iOS 17.4+ 需要开发者模式。

**数据会经过云端吗？**
不会。视频码流、HTTP/WebSocket 服务与浏览器解码都在本机完成，手机通过 USB 连接。

**帧率为什么静止时显示 0 或约 20 fps？**
Android 只在画面变化时发送新帧，静止时为 0 帧；iOS 静止时约 20 fps 是系统待机刷新节拍；滑动或播放视频时会升到约 50–60 fps，并非卡顿。

## 许可证与致谢

- 本项目采用 **GPL-3.0-only**（见 [LICENSE](LICENSE)），因为 `vendor/` 中包含 GPL-3.0-only 的第三方协议实现（原许可证见 `vendor/` 内许可证文件）。
- Android 端集成了第三方设备端采集组件（Apache-2.0；许可证与校验文件保存在 `resources/third_party/` 内原始目录中）。
- iOS CoreDevice 协议基于 `idevice` crate 与本地 `vendor/` 中的协议实现。

欢迎 Issue / PR；如果你基于 PhoneBeam 做了酷东西，欢迎在 Discussions 里分享。