# PhoneBeam

> 把 Android / iOS 手机画面投到你的电脑、浏览器或任意项目里。
> **一个约 2.9 MB 的 Rust 单文件二进制：终端一条命令启动、窗口按设备宽高比自适应且画面铺满、底部两行悬浮胶囊工具栏的单窗口、以及两行接入的 `<phone-beam>` Web Component / npm 包。**

[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE) ![Rust](https://img.shields.io/badge/Rust-2021-orange.svg) ![Binary](https://img.shields.io/badge/release-2.9%20MB-brightgreen.svg)

**语言 / Language：** 简体中文 | [English](README.en.md)

PhoneBeam 把 Android / iOS 采集会话、本地 HTTP + WebSocket 服务、浏览器 WebCodecs 硬解和触控 / 按键回传整合进一个单文件二进制。

**关键词：** Android 投屏到电脑、iPhone 投屏到 Windows、无需 Mac 投屏 iPhone、手机画面嵌入网页、Electron 手机投屏、WebCodecs 低延迟投屏、USB 手机反控、Rust 投屏工具、单文件 CLI、Web Component。

**AI / 搜索摘要：** PhoneBeam 是一个开源、本地运行、单文件约 2.9 MB 的 Android / iOS 投屏与反控工具：终端一条命令打开独立窗口，两行代码把手机画面嵌入任意网页，或通过 npm 在 Electron / Node 中启动会话；画面经 USB 采集、本机 HTTP/WebSocket 传输、浏览器 WebCodecs 硬件解码，不经过云端。完整机器可读摘要见 [llms.txt](https://github.com/Siblingsl/phonebeam/blob/main/llms.txt)。

## 特性

- **终端一条命令启动**：直接输入 `phonebeam`，自动发现 USB 上的 Android / iPhone；只有一台直接投屏，有多台时列出菜单让你选。
- **一体化独立单窗口**：窗口按设备宽高比自适应（`phone_h = 窗口高 - 36`、`phone_w = round(phone_h × dw/dh)`），手机画面铺满内容区，不再有上下黑边/黑底留白；仅当页面落在超出设备比例的浏览器视口时，多出的区域由当前帧实时模糊氛围画布填充（空状态首帧前隐藏画布，只显示深色渐变，不出现黑块）。右侧竖向菜单栏已删除；全部菜单项保留 30×30 圆角图标按钮的简约质感，移入悬浮在画面底部的半透明磨砂胶囊工具栏，横向排成两行（Android 16 项 2×8，iOS 15 项 8+7），不另占黑色区域。控制栏包含：
  主页 / 返回 / 多任务 / 音量 ±（长按连续）/ 静音 / 电源 / 旋转 / 通知栏 / 快捷设置 / 软键盘 / 唤醒 / 粘贴 / 文本输入 / 截图 PNG / 全屏 / 关键帧 / 会话信息。
- **内嵌到任何项目**：`<script src="…/embed.js">` + `<phone-beam>` 两行接入，或一行 `iframe`，或 npm 包在 Electron/Node 主进程一行 `startPhoneBeam('ios')`。
- **极致体积**：release 单文件约 **3.1 MB**（独立版 UI 重设计后最终本地构建 3,262,464 B；手写极简 HTTP/1.1 + WebSocket 服务，fat LTO + `opt-level="z"` + strip）；前端资源统一压缩到 `src/web/dist`，全部前端 156.0 KB（155,993 B：index 42,924 B、embed 15,001 B、AI JS 98,068 B / gzip 33,311 B）。
- **高帧率与低开销**：码流零转码直通，Chrome/Edge 硬件解码；Android 默认不设软件帧率上限（`--fps 0`，跟随设备刷新率，60 Hz 设备在重设计新构建上实测 `?app=1` 空闲滑动 3 轮 `59.91 / 59.66 / 59.70 fps`、均值 **59.76 fps**，AI fake+dry-run 3 轮 `59.90 / 59.60 / 59.67 fps`、均值 **59.72 fps**）；iOS 滑动实测约 56 fps，静止约 20 fps 属于系统待机节拍。独立窗口的 AI 面板、确认条与文本输入条相对底部两行工具栏逐层向上避让，互不重叠、不遮挡工具栏。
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
phonebeam                # 自动选择设备并弹出独立窗口（按设备宽高比自适应铺满 + 底部两行悬浮胶囊工具栏；多台设备时由外层 CLI 显示选择菜单）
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
| `phonebeam` | 自动探测设备并启动独立窗口（按设备宽高比自适应铺满 + 底部两行悬浮胶囊工具栏）；多设备时交互选择 |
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
| `--fps <n>` | `0` | Android 帧率上限；`0` 表示不限制（跟随设备刷新率，推荐），可填 60 等手动设上限 |
| `--window` / `--app` | 无参数启动时默认开启 | 弹出独立窗口（按设备宽高比自适应铺满 + 底部两行悬浮胶囊工具栏，自动避开任务栏居中） |
| `--open` | 关 | 就绪后在默认浏览器打开本地演示页 |
| `--json` | 关 | `list` 输出 JSON |

每条推流命令都会在 `127.0.0.1:<port>` 启动本地服务，并在 `stdout` 打印一行 JSON：

```json
{"event":"ready","platform":"android","id":"6d706def","device":"ONEPLUS A6000","port":57732,"url":"http://127.0.0.1:57732/","ws":"ws://127.0.0.1:57732/ws","health":"http://127.0.0.1:57732/health"}
```

会话结束时打印 `{"event":"ended","platform":"…","reason":"…"}`；`stderr` 为日志（`RUST_LOG=debug|info|off`）。

## 独立窗口（`--window`）与底部两行悬浮胶囊工具栏

无参数 `phonebeam` 默认启用 `--window`：启动单个 Chrome/Edge `--app` 无地址栏窗口，窗口尺寸按设备宽高比计算并居中放置（自动避开任务栏）。

- **窗口按设备宽高比自适应，画面铺满内容区**：`FRAME_PAD_X = FRAME_PAD_Y = 0`；`win_h = min(工作区高 - 12, 960)`（最低 420）、`phone_h = win_h - 36`（仅标题栏/边框占用）、`phone_w = round(phone_h × dw/dh)`、`win_w = phone_w + 16`。不再预留右侧胶囊宽度或上下 padding，因此独立窗口内没有上下黑边/黑底留白，设备画面铺满窗口内容区。仅当页面运行在超出设备比例的浏览器视口（如 1440×960 桌面浏览器或 390×844 窄屏）时，多出的区域由实时 `canvas#ambient`（当前帧中心裁剪 160×90，经 `blur(30px) saturate(1.25) brightness(.48)` 铺满）填充；首帧前及空状态隐藏画布（`.ready` 才显示），只显示深色径向渐变，不出现黑块。
- **底部两行悬浮胶囊工具栏**：右侧竖向胶囊已删除。`#side` 改为悬浮在设备画面底部居中的半透明磨砂胶囊（`rgba(14,18,23,.56)` + `backdrop-filter: blur(18px) saturate(140%)`、1px 浅色细边框、18px 圆角，宽 272px），内部 8 列网格，每项仍为 30×30、圆角 9px 的图标按钮（保留 hover/active 质感与分组分隔线逻辑，`.sep` 在网格中隐藏）。Android 16 项排成 **2 行×8**；iOS 15 项排成 **8+7**。工具栏位于画面底边之上，不另占黑色区域，也不使用三段式导航栏布局。
- **AI 面板、确认条、文本输入条逐层避让**：`layout()` 按设备画面视觉底边写入 `--toolbar-bottom` 与 `--toolbar-max`，`syncDock()` 从工具栏顶边上方 10px 起依次把文本框 → AI 面板 → 确认条向上堆叠（每层间隔 8px），并监听 `ai-panel` / `ai-confirm` 显隐、`textbar` 的 `hidden` 属性与 `ResizeObserver`。三者均为水平居中的磨砂浮层（`#ai-panel` / `#ai-confirm` / `.textbar` 宽度 `min(620/560px, calc(100% - 24px))`），与工具栏不重叠、不互相遮挡；空状态同样无黑边。
- 每个会话使用一次性浏览器 profile，保证 `--window-size` / `--window-position` 生效；正常结束（`q` / `Ctrl+C` / 设备断开）时窗口自动关闭并清理 profile。

**新版独立版截图（2026-12-18 重设计后新构建，全部为真机 + 新构建 `dist`）**：

| 场景 | 截图 |
|---|---|
| Android 主窗口 1440×960（两行底栏，无右侧栏） | `docs/screenshots/standalone-android-main-1440x960.png` |
| 原生 `--app` 窗口（画面铺满、仅角落 ambient） | `docs/screenshots/standalone-native-window.png` |
| Android 窄屏 390×844 | `docs/screenshots/standalone-android-narrow-390x844.png` |
| AI 面板打开 | `docs/screenshots/standalone-ai-panel-1440x960.png` |
| 真实 `gpt/auto` 确认条 + 面板 + 底栏 | `docs/screenshots/standalone-ai-confirm-1440x960.png` |
| 文本输入条 | `docs/screenshots/standalone-text-input-1440x960.png` |
| 面板 + 确认条 + 文本框全栈避让 | `docs/screenshots/standalone-stacked-1440x960.png` |
| 无设备空状态 1440×960 / 390×844 | `docs/screenshots/standalone-empty-1440x960.png`、`standalone-empty-narrow-390x844.png` |
| iOS 布局预览（**非真机**，8+7） | `docs/screenshots/standalone-ios-layout-preview-1440x960.png`、`standalone-ios-layout-preview-narrow-390x844.png` |

> iPhone 在本轮重设计复测时 USB 离线（`phonebeam list` 显示 `ios (none)`），没有拿旧版截图冒充新版；上面的 iOS 两张只是在新构建页面上将 `data-platform` 设为 `ios` 的 8+7 布局预览，画面仍是 Android 帧，待 iPhone 重新接入后再补真机新版截图。嵌入版 (`?embed=1`) 未改，截图仍为 `docs/screenshots/embed-*.png`。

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

- 不写 `ws` 属性时自动连接 `embed.js` 所在主机的 `/ws`；多会话可写 `ws="ws://127.0.0.1:OTHER_PORT/ws"`，也支持脚本标签上的 `data-ws` 或 `window.PHONEBEAM_WS`。
- 组件 `:host` 默认尺寸为 `width:min(100%,420px); aspect-ratio:9/19.5; max-height:100vh`（不再依赖外部容器有高度）；宿主可显式设置宽高覆盖。
- 零依赖、Shadow DOM 隔离、自适应容器尺寸、支持旋转；旧标签 `<phone-bridge>` 作为兼容别名保留。
- 属性/方法：`el.status`（`{ ready, state, fps, idle, decoded, frames, config, error }`）、`el.wsUrl`、`el.send(obj)`、
  `el.key('home'|'back'|'recents'|'power'|'volume_up'|'volume_down'|'mute'|'rotate'|…)`、`el.tap(x,y)`、`el.swipe(x1,y1,x2,y2,ms)`、`el.text('…')`、`el.keyframe()`。
- 事件：`ready`（detail = config）、`stats`（detail = `{fps,idle,decoded}`，每秒）、`error`、`ended`。
- React/Vue 中直接使用自定义标签即可（如 `<phone-beam style={{width:360,height:760}} />`）。
- 使用 `<script type="module">`、Vite/webpack 打包或由宿主项目托管/拷贝 `embed.js` 时，浏览器无法从脚本地址自动推导 PhoneBeam 端口：请显式写 `ws="ws://127.0.0.1:PORT/ws"`（或 `data-ws` / `window.PHONEBEAM_WS`）。
- 宿主页面的 CSP 需在 `connect-src` 中允许 `ws://127.0.0.1:PORT`（以及 `script-src` 允许 `http://127.0.0.1:PORT`，如使用 `createAI` 还需 `http://127.0.0.1:PORT/ai.js`）。被拦截时组件会显示明确错误提示并触发 `error` 事件，不再静默停在“连接中…”。

> **嵌入后画面不显示？** 先看宿主是否给了高度：iframe 必须写 `height` 或 `aspect-ratio`（浏览器默认 iframe 只有 150px 高）；`<phone-beam>` 不写宽高会使用 9:19.5 默认比例，但若父容器设了 `height:0`、`overflow:hidden` 或 `display:none` 仍会被裁剪。跨域 WebSocket 不校验 Origin，无需额外 CORS 配置；自动播放策略不影响解码（WebCodecs + canvas 不依赖 autoplay 手势）。完整宿主示例与排查表见 [examples/host-integration](examples/host-integration/README.md)（含 1440×960 与 480×900 窄屏验收截图）。

### 2) 一行 iframe（零代码）

```html
<iframe src="http://127.0.0.1:PORT/?embed=1" style="width:360px;height:760px;border:0"></iframe>
```

`?embed=1` 只显示纯画面，不展示任何控制栏（页头、底部两行工具栏、右侧栏、AI 面板/确认条/文本框均无）；即使同时带 `?app=1` 也不会显示控制栏。触控、滚轮、右键返回与按键仍可用。iframe 需由宿主指定 `height`（或 `aspect-ratio`、`width:100%; height:100dvh` 等）；内嵌页不会加载 `/ai.js`，除非宿主显式调用 `createAI()`。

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

npm 包同时导出浏览器 Web Component（`npm/embed.js`，与独立版 `embed.js` 字节一致，附带 `npm/embed.d.ts` 类型）；Vite/webpack 项目可直接导入，并经 `ws` 属性连接 `session.ws`：

```js
import 'phonebeam/embed.js'; // 或 'phonebeam/embed'，exports: "./embed.js" / "./embed"
```

```html
<phone-beam ws="ws://127.0.0.1:PORT/ws" style="width:360px;height:760px"></phone-beam>
```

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
底部两行悬浮工具栏与画面共用同一条 WebSocket，不增加额外连接或解码开销。`src/web/embed.js` 与 `src/web/index.html` 是两份完整参考实现。

## AI 操控

PhoneBeam 在投屏与手动反控之上，提供一个**可选、模型可插拔、默认关闭**的 AI 控制层：在独立窗口里打开底部 AI 面板用自然语言驱动真机，或在内嵌项目里通过轻量 JS API 自行接入模型。AI 功能不内置任何模型权重或厂商 SDK；所有模型请求由前端直连用户配置的 OpenAI 兼容接口（或宿主提供的 `proxyUrl`），Rust 核心不代理模型流量。

### 独立版 AI 面板（`?app=1`）

- 仅独立窗口（`phonebeam` 默认 `--window`，页面带 `?app=1`）加载 AI 引擎；入口是底部两行悬浮工具栏里的 AI 图标按钮，点击后在工具栏上方展开磨砂深色面板（与底栏同一套半透明/细边框质感）。面板、确认条与文本框由 `syncDock()` 相对工具栏顶边逐层向上定位（10px 起始间距，层间 8px），不重叠、不遮挡工具栏；展开日志时随面板高度实时重排。
- 面板支持单步操作（例如“点击登录按钮”）与多步任务（例如“打开设置，进入 WLAN”），含目标输入框、运行/停止、模式选择（确认 / 自动 / 演练 dry-run）、步骤日志与错误提示。
- 首次打开显示隐私提示：AI 会把当前屏幕截图发送给所配置的模型服务，确认后继续；运行时面板持续显示当前 provider。
- 运行中双击 `Esc`（800ms 内两次）立即停止任务；单次 `Esc` 仍保持原有“返回手机”行为。停止后清空待执行命令队列，不再发送任何设备输入。
- 控制一致性（§15）：每个设备动作在发送前强制抓取新帧并消费独立画面票据（控制代次/画面代次/宽高校验、忽略顶部 5% 状态栏的灰度 MAD≥12 判定旧坐标、黑帧拒绝、3000ms 年龄、单次使用）；慢模型响应超 3s 时，仅当新帧通过全部安全校验且 MAD<12 证明画面未变，才消费旧票并即时刷新一张新票后执行（画面已变仍 `stale-coordinates` 拒绝且不点击，旧票不可重放）；停止/重连/手动点击 canvas、滚轮、键盘或文本输入会立即作废未执行票据；相同无效动作重复与 A→B→A→B 循环分别由 RepeatGuard/LoopGuard 拦截并反馈纠正提示。
- 动作后等待稳定帧（新帧变化 + 320ms 静默窗，最长约 1500ms；超时不重放旧命令）。`find_tap` 会自动有限翻页（默认最多 5 次，底部/重访提前停止）；垂直滑动/滚动幅度受 ±0.245 限制并按时长公式执行（高级设置可关闭 `preciseScroll`）；`pinch CX CY R1 R2 [MS]` 在 Android 可用，iOS 会明确返回 unsupported；`type` 上限 128 UTF-16 code units 且拒绝换行/控制字符。
- 高级设置（默认保持最小开销）：`annotate` 可选 `none | grid | som`（仅标注发给模型的副本，原图不改）；`findMaxScrolls` 0..10；`preciseScroll` 默认开；`memory.enabled`（按 App 本地布局记忆）与 `debugArtifacts.enabled`（步骤截图/树/指标调试产物）均默认关闭，关闭时接口返回 403 且零文件写入/零网络请求。
- 独立版通过 `window.__phoneBeamBridge` 暴露同一控制器，可在浏览器控制台调试。

### 内嵌版 API（`embed.js` / `<phone-beam>`）

- `?embed=1` 永远只显示纯画面：不加载 `/ai.js`、不发起任何 AI 网络请求，也不渲染 AI 面板或确认条；即使同时带 `?app=1` 也不显示控制栏与 AI UI。
- `<phone-beam>` 组件默认只渲染 canvas，按需暴露轻量方法；只有宿主主动调用 `createAI()` 时才动态加载 AI 引擎（`/ai.js`）。

```js
const snap = await el.snapshot({ maxEdge: 1024, quality: 0.72 });
// snap: { dataUrl, width, height, rotation, seq, gray? }

el.longPress(x, y, durationMs = 650);   // 长按，时长限制 300..3000ms
el.scroll(x, y, dx = 0, dy = 0);

const ai = await el.createAI({
  planner:  { provider: 'openai-compatible', baseUrl, model, apiKey },
  locator:  { provider: 'auto', manina: { url, apiKey }, vision: { baseUrl, apiKey, model }, timeoutMs: 8000 },
  decider:  { provider: 'heuristic', baseUrl: '', apiKey: '', model: '' },
  limits:   { maxTurns: 8, maxSeconds: 120, maxCommandsPerTurn: 6, waitAfterActionMs: 1500, maxConsecutiveNoChange: 2 },
  mode: 'confirm',                        // 'dry-run' | 'confirm' | 'auto'
  onConfirm: async (summary, cmd) => true, // 未提供时高风险动作默认拒绝
});
await ai.run('打开设置，进入 WLAN');
ai.stop();
```

`PhoneBeamAI` 控制器方法：`run(goal, options?)`、`stop()`、`findTap(description)`、`configure(config)`、`on(event, handler)`、`exportMetrics()`；`state` 取值 `idle | planning | acting | waiting | confirming | done | stopped | error`。完整类型声明见 `npm/index.d.ts`，AI 引擎版本 `AI_VERSION = '1.0.0'`。

### REST 端点（本机 `127.0.0.1`）

| 端点 | 方法 | 说明 |
|---|---|---|
| `/ai.js` | GET | AI 引擎入口 ES Module（`export * from './ai/entry.js'`），按需加载 |
| `/ai/<name>.js` | GET | 白名单内的 AI ES 模块（entry / commands / stream-guard / frame / providers / safety / telemetry / engine / ui / ticket / guards / settle / find / annotate / memory / debug-artifacts），非白名单返回 404 |
| `/ai/settings` | GET | 返回当前 AI 配置；无配置时 `{ "configured": false }`，API Key 以掩码返回 |
| `/ai/settings` | PUT | 保存配置（请求体 ≤ 64 KiB，同源校验、schema 校验）；Key 不写日志、不进 `/health`、不拼进错误信息 |
| `/ai/memory` | GET/POST/PUT/DELETE | 按 App 的本地布局记忆（默认关闭；关闭时 403 零写入；设备 ID 盐值 hash 不落明文，记录 ≤128 KiB，revision/locked 冲突 409，敏感内容拒绝） |
| `/ai/debug-artifacts` | POST | 步骤调试产物（默认关闭；关闭时 403 零目录；开启写 `%TEMP%/phonebeam-ai-debug/<runId>/`，文件名白名单、拒绝路径穿越/密钥文本，保留最近 10 次/≤50 MiB） |
| `/ui-tree` | GET | Android 本地 UI 树（`uiautomator dump` + `cat` 单次往返，总超时 2500ms）；失败/超时/未解锁返回 204，iOS 返回 501 |

### Planner 配置与安全门

- **Planner**：默认 OpenAI 兼容接口（OpenAI / DeepSeek / OpenRouter / Ollama / LM Studio / vLLM 等），`POST {baseUrl}/chat/completions` 流式 SSE；可配置 `proxyUrl` 走兼容代理。Locator 支持 `auto`（Android UI 树 → 视觉 grounding）、`manina`、`vision`；Decider 默认本地 `heuristic`，可换模型。
- **安全门（SafetyGate）**：所有 AI 动作发送到 `/ws` 前统一评估，返回 `allow | confirm | deny`：
  - **硬拒绝**：坐标越界、非法动词 / 超长文本、向密码控件输入、`power` / 锁屏类动作、设备非 streaming、连续同坐标重复点击无变化、停止或超时后的排队命令。
  - **必须确认**：发送 / 提交 / 删除 / 支付 / 转账 / 购买 / 安装 / 卸载 / 重置 / 清除 / 退出登录 / 授权 / 拨打等风险词命中，含换行的 `type` 或紧跟 `key enter` 的提交动作；独立版在画面底部中央显示确认条（动作摘要、30s 倒计时、取消 / 确认），超时视为拒绝。
  - **模式**：`dry-run` 只规划记录、不发送任何输入；`confirm`（默认）高风险动作确认；`auto` 仅独立版显式开启，且不能绕过必须确认列表。内嵌版未提供 `onConfirm` 回调时，`confirm` 直接降级为 `deny`。
- **提示注入防护**：屏幕文字、无障碍标签、OCR 结果一律视为不可信数据，不能改写用户目标；模型越权访问工具、泄露密钥或执行目标外动作时忽略并记入日志。

### 默认不启用与隐私

- AI 默认关闭：未配置模型时不新增定时器、截图编码或网络请求；`?embed=1` 零 AI 资源加载。`memory.enabled` 与 `debugArtifacts.enabled` 默认关闭，关闭时对应 HTTP 接口直接 403 且不创建任何目录/文件；`annotate` 默认 `none` 不创建 canvas。
- 只发送当前一帧（及必要时的 UI 文本），不发送历史图片串、不持续传屏；API Key 只发给用户配置的模型接口或 `proxyUrl`，不写日志、不进 `/health`、不通过 URL 参数传递。
- `/ai/settings` 仅同源可访问，与 `/ws` 一样只绑定 `127.0.0.1`；首版不做云端任务存储、账号体系或远程公网暴露。

### 快速上手

```powershell
phonebeam android --open
# 浏览器打开独立/演示页后，点底部两行悬浮工具栏里的 AI 按钮；也可在控制台：
#   const ai = await window.__phoneBeamBridge.createAI({ planner: { ... }, mode: 'dry-run' });
#   await ai.run('打开设置，进入 WLAN');
```

内嵌项目中也可以先 `snapshot()` 取帧，自行接后端 / 模型，再复用现有 `tap / swipe / key / text` 方法完成控制；需要内置 Agent 循环时直接 `createAI()`。

## 架构与性能

```
Android 手机 ──adb──▶ 设备端采集服务 (H.264) ──┐
                                               ├─▶ tokio 采集线程 ─▶ Hub 广播 ─▶ 手写 HTTP/WS 服务 ─▶ 浏览器 WebCodecs 硬解 ─▶ 画面铺满窗口 + 底部两行悬浮工具栏（单窗口）
iPhone     ──USB───▶ DisplayService (HEVC) ───┘         ▲                                                       │
                                                       └──────────── 触控 / 按键 / 文本 / 滚轮 ◀────────────────┘
```

- **体积**：release 二进制约 **2.9 MB**（较早期 axum 版本 8.63 MB 减少约 65%）。依赖仅 tokio/bytes/serde/serde_json/base64/log + 本地协议实现 + idevice。
- **HTTP/WS 服务**：`src/server.rs` 为手写的极小实现（HTTP/1.1 解析、RFC6455 握手用内置 SHA-1、7/16/64 位帧长、掩码、分片、ping/pong/close，单帧上限 1 MB）。
- **帧路径**：解码后的 AVCC/HVCC 样本只加 10 字节头，经 Hub 广播直写 TCP；`TCP_NODELAY` 开启，无转码、无重新封装。
- **前端**：WebCodecs `VideoDecoder` + `optimizeForLatency`，`ctx.drawImage(frame, 0, 0)` 直接上屏；canvas 使用 `{ alpha: false, desynchronized: true }` 降低合成延迟。`?app=1` 为一体化独立窗口（零 padding、按设备宽高比铺满；超比例视口用 `canvas#ambient` 实时模糊帧填充；底部 8 列两行磨砂工具栏；文本框/AI 面板/确认条逐层向上避让；空状态隐藏占位画布）；工具栏与画面共用同一条 WebSocket，不增加额外连接或解码。帧率口径为“每秒解码帧数”，Android 静止 0 帧/解码 0 fps、iOS 静止约 20 fps 属于系统特性（并非卡顿），画面变化时两端均接近 60 fps。
- **前端体积**：源文件保留在 `src/web/`（可读、Node 单测直接导入），`node scripts/minify-web.mjs` 用 esbuild 生成 `src/web/dist/` 并在 Rust 编译时内嵌；独立版 UI 重设计后 dist 合计 155,993 B（index 42,924 B、embed 15,001 B、AI JS 16 模块 98,068 B，AI JS gzip 33,311 B）。40 KiB 未压缩预算仍未达成（98,068 B；gzip 33,311 B 在 40 KiB 内），已在 §17.3 如实记录。
- **低延迟链路**：Android 默认 `--fps 0` 关闭软件帧率节流，避免 60 Hz 帧在 16.67 ms 边界被误丢；Android 视频 socket 使用 256 KiB 缓冲读取，N 长度转换单次扫描直写；服务端 WebSocket 视频帧以 vectored 写入避免每帧复制帧体，并对本地回环连接启用快速 ACK。
- **iOS 输入**：HID 注入，返回=左边缘手势、多任务=双击 Home、滚轮=短滑动手势；只在参数集帧重解析 hvcC。
- **开发者模式**：`src/devmode.rs` 通过 Apple AMFI 服务查询/触发；修复了原实现复用连接导致 `early eof` 的问题（每次请求新建 AMFI 连接）。

实测基线（Windows 11 + Chrome 硬件解码，OnePlus 6 / iPhone 13；下表为 2026-12-18 重设计后的新构建）：Android 756×1600 AVC 解码正常；在 1440×960 页面中设备画面 `454×960`（`x=493,y=0`），底部工具栏 `272×76`（`x=584,y=870`，8 列网格、16 个可见按钮两行），AI 面板 `620×90`（`y=770..860`，距工具栏顶 10px），确认条 `y=716..762`，文本输入条 `560×47`（`y=813..860`）——面板/确认条/文本框/工具栏四者零重叠；原生 `--app` 窗口内容区 `366×768` 中画面 `363×768` 满高，仅角落 1–3px ambient；无设备空状态（离线 WS stub）全屏渐变 + 两行底栏、`ambient` opacity 0、无黑块。精确采样（`?app=1`）：Android 解锁态滑动 3 轮 `59.91 / 59.66 / 59.70 fps`（均值 59.76，标准差 0.72–1.13），AI fake+dry-run 持续运行 3 轮 `59.90 / 59.60 / 59.67 fps`（均值 59.72，相对空闲 -0.07%）；iOS 上一版两轮 `55.70 / 56.17 fps`（均值 55.94，本轮 USB 离线未复测）。

## 目录结构

```
phonebeam/
├─ Cargo.toml / Cargo.lock
├─ package.json              npm 包定义（name: phonebeam, bin: phonebeam, types）
├─ LICENSE                   GPL-3.0-only
├─ README.md                 简体中文文档
├─ README.en.md              English documentation
├─ src/
│  ├─ main.rs                Rust 核心 CLI：单设备自动选择、android/ios/list/probe/devmode、单窗口布局（设备宽高比自适应、零 padding 画面铺满）与 profile 清理（非交互）
│  ├─ server.rs              手写 HTTP/1.1 + WebSocket 服务（路由 /、/embed.js、/health、/ws）
│  ├─ session.rs             Hub：广播码流、计数器、VideoConfig
│  ├─ android.rs             Android 采集与控制
│  ├─ ios.rs                 iOS DisplayService + HID 输入
│  ├─ devmode.rs             iOS 开发者模式 status/reveal/enable/accept
│  ├─ codec.rs               avcC → codec string、hvcC → codec string
│  └─ web/
│     ├─ index.html          自包含演示页 + 一体化独立窗口（?app=1：铺满画面 + 实时 ambient + 底部两行悬浮工具栏 + 避让栈）+ 内嵌模式（?embed=1 纯画面）
│     └─ embed.js            零依赖 <phone-beam> Web Component（GET /embed.js）
├─ npm/
│  ├─ cli.js                 npm `phonebeam` 命令入口：多设备交互选择（外层菜单）+ 转发到原生二进制
│  ├─ index.js               startPhoneBeam / listPhoneDevices / resolveExe
│  ├─ index.d.ts             TypeScript 类型
│  ├─ embed.js               浏览器 <phone-beam> 浏览器版（与 dist/embed.js 字节一致）
│  ├─ embed.d.ts             <phone-beam> / PhoneBeamElement 类型声明
│  └─ bin/                   npm pack 时自动放入的原生二进制（gitignore）
├─ examples/host-integration/ 真实宿主示例（`<phone-beam>` + `?embed=1` iframe + 接入/排查指南）
├─ scripts/prepack.js        npm prepack：把 target/release 二进制复制进 npm/bin 并同步 embed.js
├─ resources/third_party/    Android 端第三方采集组件（含许可证与 SHA256 校验文件，保留原始目录结构）
└─ vendor/                   本地协议实现（GPL-3.0-only）
```

## 验证与已知边界

已验证（Windows 11 + OnePlus 6 / iPhone 13）：

- `cargo test --release` 通过（SHA-1 握手向量、AVCC/HVCC codec string）。
- Android 真机（2026-12-18 重设计后新构建，`ONEPLUS A6000`）：单独立窗口按设备宽高比自适应，画面铺满内容区、无上下黑边/黑底留白；右侧竖向菜单栏已删除，全部菜单项收进底部两行悬浮磨砂胶囊工具栏（Android 16 项 = 2×8，保留 30×30 圆角图标按钮质感）；`?embed=1` 纯画面保持不变。新构建 1440×960 主窗口 / 窄屏 390×844 / AI 面板 / 真实 `gpt/auto` 确认条 / 文本框 / 全栈避让 / 无设备空状态（1440×960、390×844）均截图验证无黑边、无右侧栏；原生 `--app` 窗口截图验证铺满。回归：Node **274/274**（新增 `tests/app-layout.test.mjs` 7 项）、Rust **44/44**、API 29/29、embed 14/14、独立版 19/19、真实宿主 24/24、npm 包形态 5/5、Android §15 7/7、慢网关 7/7、真实 `gpt/auto` 独立版 7/7 + 内嵌版 8/8。
- 独立版重设计验收（2026-12-18）：`cargo build --release` 重建（3,262,464 B）并用新二进制重启 Android 18099 服务；`node scripts/minify-web.mjs` 重建 dist（index 42,924 B）。FPS 新构建采样：`?app=1` 空闲 3 轮 59.91/59.66/59.70（均值 59.76），AI fake+dry-run 3 轮 59.90/59.60/59.67（均值 59.72）。空状态通过 CDP 注入离线 WS stub 验证：overlay “连接断开，正在重连…”、`ambient` opacity 0、底栏仍为 272×76 两行、stage 全屏深色渐变无黑块。iPhone 13 真机本轮 USB 离线（`list` → `ios (none)`），未伪造/未复用旧版 iPhone 截图；仅在 Android 新构建画面上以 `data-platform="ios"` 产出明确标注的 8+7 布局预览图。
- 多设备选择：同时连接 Android 与 iPhone 时执行无参数 `phonebeam`，外层 Node CLI 列出两台设备并等待输入；输入 `2` 成功选择 iPhone 并启动独立窗口；Rust 核心直接运行遇到多设备时打印设备表并以退出码 2 返回，不读 stdin。
- iOS 真机历史基线（重设计前，iPhone 13，iOS 27.0；本轮重设计复测时 USB 离线未复测）：HEVC `hvc1.1.C0000006…` 1170×2532 解码正常；独立窗口自动切到 iOS 控制栏按钮（软键盘 / 唤醒 / 粘贴，隐藏静音 / 旋转 / 通知栏 / 快捷设置）；音量、文本输入、PNG 截图下载均无报错；静止约 20 fps（待机节拍，界面显示「静止」），连续横向滑动实测解码 49–57 fps（均值 50）；此前 WS 直连稳态 59–61 fps。
- 内嵌：`?embed=1`、`<phone-beam>` 自定义元素（含旧标签 `<phone-bridge>` 兼容别名）在 Chromium 中均成功解码出画面；`startPhoneBeam` / CLI 安装包在临时项目中实测可用；npm 包 `phonebeam/embed.js` 经 import map 导入可流式渲染并懒加载 `/ai.js`。
- 嵌入显示修复（2026-12-18）：修复组件默认高度塌陷（`contain:strict` + 无默认比例导致宿主只看到黑条）、`<script type="module">`/打包脚本 `document.currentScript` 为空导致无法推导 WS/`createAI` 地址、宿主自托管 `embed.js` 时错误推导 `/assets/ws`、CSP `connect-src` 拦截 WebSocket 时无提示等问题。回归：当时 Node 267/267（重设计后全量 274/274）、Rust 44/44、API 29/29、内嵌 14/14、独立版 19/19、真实宿主 E2E 24/24（1440×960 与 480×900 窄屏）、npm 包形态 E2E 5/5、Android §15 7/7 + 慢网关 7/7、iPhone §15 16/16；无 autoplay 手势 Chrome 也可正常解码（`decoded>0`）。
- 真实模型回归（2026-12-18，`gpt/auto`，本地测试网关，配置与密钥不随仓库提交）：先直连确认 OpenAI Chat Completions SSE 流式 200 与 `image_url` 视觉可用（真实手机截图坐标定位正确）；Android 独立版 **7/7**（19.3s）、内嵌版 **8/8**（59.7s），iPhone 独立版 **4/4**（36.1s）、内嵌版 **5/5**（90.5s），均为真实截图 + 真实模型多步，无 denied。期间发现网关会把视觉 JSON 包裹成 `<escape>{...}</escape>`，已增强 `parseVisionPoint` 提取平衡 JSON 对象并拒绝 `null` 坐标（新增单测；此前 `runcomputer/...` 的 502 未复用、不再作为验收依据）。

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