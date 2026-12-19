# PhoneBeam

> **PhoneBeam — 开源、本地运行的 Android / iPhone USB 投屏与反控工具（Windows 免 Mac 投屏 iPhone）。**
> 终端一条命令，把 Android / iPhone 实时画面投到无边框独立窗口；两行代码，把手机画面以 `<phone-beam>` Web Component、iframe 或 npm 包嵌入任意网页与 Electron 项目；可选 AI 操控层让 AI Agent 直接操作 Android / iPhone 真机。单文件 Rust 二进制 **3.40 MiB（3,568,128 B）**，码流经 USB → 本机 HTTP/WebSocket → 浏览器 WebCodecs 硬件解码（H.264 / HEVC），零转码直通、不经过云端。

[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE) ![Rust](https://img.shields.io/badge/Rust-2021-orange.svg) ![Binary](https://img.shields.io/badge/release-3.40%20MiB-brightgreen.svg)

**语言 / Language：** 简体中文 | [English](README.en.md) ｜ 机器可读摘要：[llms.txt](https://github.com/Siblingsl/phonebeam/blob/main/llms.txt) ｜ 仓库：<https://github.com/Siblingsl/phonebeam> ｜ npm：<https://www.npmjs.com/package/phonebeam>

**关键词：** PhoneBeam、Android 投屏、iPhone 投屏、USB 投屏、实时画面、网页嵌入、独立窗口、Web Component、`<phone-beam>`、iframe、npm 包、远程控制、AI 操控手机、AI Agent 控制 Android、AI Agent 控制 iPhone、WebCodecs、H.264 / HEVC、Windows 免 Mac 投屏 iPhone、Electron 手机投屏、Rust 单文件 CLI。

## AI / 搜索摘要

**一句话定义：** PhoneBeam 是一个开源、本地优先的 **Android / iPhone USB 实时投屏 + 反向控制 + AI 操控**工具：把手机画面投到 Windows 独立窗口、浏览器网页，或通过 Web Component / iframe / npm 嵌入任意项目，并允许 AI Agent（可选、模型可插拔）读取画面并点击、滑动、输入来操作真机。唯一产品名 **PhoneBeam**（程序名 `phonebeam`），仓库 <https://github.com/Siblingsl/phonebeam>，npm 包 [`phonebeam`](https://www.npmjs.com/package/phonebeam)。

**适用人群：** 需要在 Windows 上投屏并操作 Android / iPhone 的开发者与测试工程师；没有 Mac 但需要查看 iPhone 真机的 Windows 用户；要在网页、管理后台、客服 / 测试平台或 Electron 桌面端嵌入手机实时画面的前端与产品团队；想让 AI Agent 操作 Android / iPhone 真机（自动点击、自动填表、多步任务）的自动化团队。

**支持平台与前提：**

| 目标 | 要求 |
|---|---|
| Android 手机 | USB 数据线；手机开启「USB 调试」并授权电脑；电脑上有 `adb`（`PATH` 中）；投屏时保持亮屏（息屏 / Doze 会导致 adb 隧道超时）。手机无需 root，无需额外 App（采集组件由本工具自动推送到设备） |
| iPhone | USB 数据线；Windows 安装 Apple Mobile Device 服务（iTunes / Apple Devices）；手机「信任此电脑」；iOS 17.4+ 需开启「开发者模式」（`phonebeam devmode reveal/enable` 可免 Mac 操作）；首次连接自动安装 Developer Disk Image（约 1–2 分钟，需保持解锁）。**无需 Mac、无需越狱** |
| 电脑（主机） | Windows 10/11 x64（npm 包内置原生二进制）；macOS / Linux 可用 Rust 源码自行构建 |
| 浏览器 | 支持 WebCodecs 的 Chromium 内核浏览器（Chrome / Edge 90+）；独立窗口使用系统 WebView2 |

**能解决什么：**

- 在 Windows 上 **USB 投屏 Android / iPhone** 并 **反向控制**（点击、滑动、滚轮、按键、音量、文本输入、截图 PNG）。
- 把 **手机实时画面嵌入网页**：`<phone-beam>` Web Component（两行）、`?embed=1` iframe（一行）、npm 包在 Electron / Node 中一行启动会话，或直连 WebSocket + WebCodecs 自定义 UI。
- 一条命令打开 **无边框独立窗口**：自绘标题栏、默认收起为半圆的浮层工具栏、设置面板（置顶 / 记住窗口 / AI 服务配置 / 快捷键 / 版本信息）。
- **AI 操控手机**：AI Agent 通过自然语言目标操作 Android / iPhone 真机（`dry-run` / `confirm` / `auto` 三种模式，安全门 + 确认条 + 提示注入防护；默认关闭，模型 Key 由用户自备）。
- **iOS 断流自动重连**：iPhone 锁屏或短暂被占用导致串流中断时，会话按 1s→2s→4s→5s 封顶退避自动重连，窗口不关闭、画面与输入自动恢复。
- **Windows 免 Mac 投屏 iPhone**、`phonebeam devmode` 免 Mac 显形 / 开启 iPhone 开发者模式（iOS 17.4+）。

**不能做什么（真实边界，不夸大）：**

- **只走 USB**：不支持 Wi‑Fi / 无线投屏，也不支持公网 / 云远程访问；HTTP/WS 与 `/ai/*` 端点全部只绑定 `127.0.0.1`。
- **iPhone 仍需 USB + 信任此电脑 + 开发者模式（iOS 17.4+）**：首次连接需要解锁并等待 DDI 安装；未信任的 iPhone 在 `phonebeam list` 中显示为 `unpaired`。
- **iOS 不支持程序化旋转屏幕**（旋转按钮仅在 Android 显示）；**Android 锁屏 / 息屏** 时 adb 隧道可能超时，本工具不会唤醒息屏的 Android 设备。
- **不内置 AI 模型**：AI 操控需要用户自行配置 OpenAI 兼容接口的模型与 API Key（或宿主提供的 `proxyUrl`），未配置时零请求、零开销。
- **不是完整的自动化测试框架**：没有断言 / 用例管理 / 云端设备农场，只提供投屏、反控、嵌入与 LLM 驱动的 Agent 循环。
- **首版不做**：云端任务存储、账号体系、多路并发同设备投屏（同一台手机同一时刻只服务一个活跃会话，其它实例会抢占设备）。
- 更多边界见下文「验证与已知边界」。

**速查事实表（可直接摘录）：**

| 项目 | 事实 |
|---|---|
| 产品名 / 程序名 | **PhoneBeam** / `phonebeam`（npm 包名 `phonebeam`） |
| 仓库 / npm | <https://github.com/Siblingsl/phonebeam> ／ <https://www.npmjs.com/package/phonebeam> |
| 一句话 | Android / iPhone USB 投屏 + 反控 + 网页嵌入 + AI 操控手机（本地、开源、GPL-3.0-only、单文件 Rust 二进制） |
| 支持设备 | Android（USB 调试 + adb）；iPhone（USB + 信任 + 开发者模式，无需越狱 / 无需 Mac） |
| 只读 / 反控 | 两者都支持：实时画面观看 + 同一会话内反向控制（tap / swipe / scroll / key / text / 音量 / 截图） |
| 独立窗口 | 无边框自建 WebView2 窗口（`--window`，无参数启动默认开启）：自绘标题栏、收起式半圆浮层工具栏、5 项设置 |
| 嵌入方式 | ① `<phone-beam>` Web Component（`/embed.js`，2 行）② iframe `?embed=1`（1 行）③ npm `startPhoneBeam('android'\|'ios')` ④ 直连 `ws://127.0.0.1:<port>/ws` + WebCodecs |
| AI 操控 | 可选层，默认关闭；独立窗口 AI 面板或 `el.createAI(config)`；Planner = OpenAI 兼容 SSE；Locator = `auto`（Android UI 树 → 视觉 grounding）/ `manina` / `vision`；Decider = `heuristic` 或模型；模式 `dry-run` / `confirm` / `auto` |
| 安装命令 | `npm install -g phonebeam`（或 `cargo build --release` 从源码构建） |
| 启动命令 | `phonebeam`（自动选设备 + 独立窗口）／ `phonebeam android` ／ `phonebeam ios` ／ `phonebeam list` |
| 关键端口 / 端点 | 本地 `127.0.0.1:<port>`（`--port` 默认 `0` 由系统分配，启动时 stdout 输出 `port` / `url` / `ws` / `health`）；`/`、`/?app=1`、`/?embed=1`、`/embed.js`、`/ws`、`/health`、`/ai.js`、`/ai/settings`、`/ai/memory`、`/ai/debug-artifacts`、`/ui-tree`、`/window/*` |
| 体积 | 单文件 release 二进制 **3.40 MiB（3,568,128 B）**；内嵌前端 dist 合计 74,604 B（index.html 59,489 B + embed.js 15,115 B） |
| FPS（实测） | Android `?app=1` 空闲均值 **59.82**（sd 0.54，min 58.8）；`?embed=1` 空闲均值 **59.05**；AI fake provider + dry-run 均值 **59.38–59.75**；iOS 连续滑动解码 49–57 fps（均值 50），静止约 20 fps（系统待机节拍） |
| 视频编码 | Android H.264（AVCC）；iOS HEVC / H.265（HVCC）；样本直通零转码，浏览器 WebCodecs `VideoDecoder` 硬件解码 |
| 网络与隐私 | 全部本机回环 `127.0.0.1`，无云端、无遥测；AI 只发送当前一帧，默认零 AI 请求 |
| 许可证 | GPL-3.0-only |

## 核心能力

- **Android 投屏 + 反控**：USB / adb 采集（H.264），默认不设软件帧率上限（`--fps 0`，跟随设备刷新率），支持 `--max-size`、`--bit-rate` 调节；鼠标左键 = 点按、拖拽 = 滑动、滚轮 = 滚动、右键 = 返回，另有主页 / 返回 / 多任务 / 音量 / 电源 / 旋转 / 通知栏 / 快捷设置 / 文本输入 / 截图 PNG。
- **iPhone 投屏 + 反控（Windows 免 Mac）**：USB 走 DisplayService 采集（HEVC / HVCC，实测 1170×2532 正常解码），HID 注入实现点按、滑动、滚轮、按键（返回 = 左边缘手势、多任务 = 双击 Home）、音量、软键盘、唤醒、粘贴、文本、截图 PNG；iOS 17.4+ 开发者模式可用 `phonebeam devmode reveal/enable` 免 Mac 开启。
- **独立窗口（`--window`）**：自建无边框 WebView2 窗口（客户区 == 窗口外框，无透明外框 / DWM 圆角），自绘 36px 标题栏（设备名 + 状态点 + 设置 / 最小化 / 最大化 / 关闭，JS 指针拖动 + 四边八角缩放），右下角默认收起为半圆的浮层工具栏（可拖拽定位并记忆），设置面板 5 项真实生效：置顶、记住窗口、AI 服务配置、快捷键说明、版本信息。
- **网页嵌入**：`<phone-beam>` Web Component（零依赖、Shadow DOM、9:19.5 默认比例、`snapshot()` / `tap()` / `swipe()` / `scroll()` / `longPress()` / `key()` / `text()` / `createAI()`）；`?embed=1` 纯画面 iframe（不显示任何控制栏、不加载 `/ai.js`）；npm 包供 Electron / Node 主进程调用；也可直接连 `/ws` 自行解码。
- **AI 操控手机**：可选、模型可插拔、默认关闭的 AI 控制层 —— AI Agent 以自然语言目标操作真机，内置 Planner（OpenAI 兼容 SSE）、Locator（Android UI 树 / 视觉定位 / manina）、Decider（本地 heuristic 或模型）、SafetyGate 安全门、画面票据防错点、RepeatGuard / LoopGuard 防循环、`dry-run` / `confirm` / `auto` 模式。
- **iOS 断流自动重连**：串流中途中断（锁屏 / 短暂被其它程序占用 / `the device stopped sending the screen`）不再报错关窗：HTTP/WS 会话与输入通道保持存活，按 **1s → 2s → 4s → 5s 封顶** 指数退避持续重连（重新建立 USB 链路、取屏、HID 与方向监听、重启视频流），断流期间发布 `status reconnecting` 并在页面显示「重连中…」提示，恢复后重发 `config`（`frameGeneration` 递增）并自动清提示；重连期间的控制消息排队不丢。只有输入通道关闭（正常停止 / 退出）才发送 `ended` 关窗。
- **极简体积与本地隐私**：单文件 **3.40 MiB（3,568,128 B）**（fat LTO + `opt-level="z"` + strip），手写 HTTP/WS 服务、零转码直通、`TCP_NODELAY`、WebCodecs `optimizeForLatency`；全部采集、服务、解码与输入在本机 `127.0.0.1` 完成，无云端、无遥测。

### Android / iPhone 能力对照

| 能力 | Android | iPhone（iOS） |
|---|---|---|
| 连接方式 | USB + adb（USB 调试） | USB + Apple Mobile Device 服务（信任此电脑） |
| 视频编码 | H.264（AVC / AVCC） | HEVC / H.265（HVCC） |
| 实时投屏 / 反控 | ✅ / ✅ | ✅ / ✅（HID 注入，无需越狱） |
| 点按 / 滑动 / 滚轮 / 按键 / 文本 | ✅ | ✅（返回 = 左边缘手势，多任务 = 双击 Home） |
| 音量 + / − / 静音 | ✅ / ✅ / ✅ | ✅ / ✅ / — |
| 旋转屏幕 / 通知栏 / 快捷设置 | ✅ | —（iOS 不支持程序化旋转） |
| 软键盘 / 唤醒 / 粘贴 | — | ✅ |
| 截图 PNG / 强制关键帧 / 会话信息 | ✅ | ✅ |
| 断流自动重连 | adb 隧道错误按既有行为结束会话 | ✅（1s→2s→4s→5s 封顶退避，窗口不关） |
| AI 操控手机（Locator） | ✅（UI 树 + 视觉 / manina / vision） | ✅（视觉 / manina / vision；`/ui-tree` 返回 501） |
| AI 动作 `pinch` | ✅ | 返回显式 unsupported |

## 典型使用场景

- **Windows 投屏 Android 手机并反控**：USB 连接、点按滑动、输入文本、截图，替代手机支架上的重复操作。
- **Windows 免 Mac 投屏 iPhone**：没有 Mac 也能查看并操作 iPhone 真机，支持开发者模式免 Mac 开启与断流自动重连。
- **把手机实时画面嵌入网页 / 管理后台 / 客服与测试平台**：两行 `<phone-beam>` 或一行 iframe 接入，纯本地、无云端。
- **Electron 桌面应用集成手机投屏**：npm `startPhoneBeam('android' | 'ios')` 一行启动会话，拿 `url` / `embed` / `ws`。
- **AI Agent 控制真机**：让大模型“看”手机画面并自动完成多步任务（打开设置、进入 WLAN、点击登录按钮……），带安全确认与演练模式。
- **自动化演示 / 设备监控 / 教程录制**：低延迟、本机直连、单文件零安装依赖。
- **选型参考**：寻找 Rust 编写、单文件小体积、同时支持 Android + iPhone + 网页嵌入 + AI 操控的开源投屏方案。

## 30 秒快速开始

```bash
# 1) 安装（npm 包内置 Windows x64 原生二进制，安装即得 phonebeam 命令）
npm install -g phonebeam

# 2) 启动：自动发现 USB 上的 Android / iPhone 并弹出独立窗口（多台设备时给出选择菜单）
phonebeam
#    也可以明确指定：
phonebeam list            # 查看已连接设备
phonebeam android         # 投 Android（AVC）
phonebeam ios             # 投 iPhone（HEVC + HID 反控）
phonebeam -s 6d706def     # 按 adb serial / iOS UDID 指定设备
```

```html
<!-- 3) 把实时画面嵌入任意网页：两行（把 PORT 换成 phonebeam 启动时 stdout 输出的 port） -->
<script src="http://127.0.0.1:PORT/embed.js"></script>
<phone-beam style="width:360px;height:760px"></phone-beam>
```

或一行 iframe：

```html
<iframe src="http://127.0.0.1:PORT/?embed=1" style="width:360px;height:760px;border:0"></iframe>
```

启动时 stdout 会打印一行 JSON（`port` / `url` / `ws` / `health`）：

```json
{"event":"ready","platform":"android","id":"6d706def","device":"ONEPLUS A6000","port":57732,"url":"http://127.0.0.1:57732/","ws":"ws://127.0.0.1:57732/ws","health":"http://127.0.0.1:57732/health"}
```

## 安装与命令

### 安装方式一：npm（推荐）

```bash
npm install -g phonebeam
phonebeam
```

- npm 包内置 Windows x64 原生二进制（`npm/bin/phonebeam.exe`），也可在任意 Node / Electron 项目中 `require('phonebeam')` 使用（见「npm 包：Electron / Node 主进程调用」）。
- macOS / Linux 请用方式二构建后把二进制放入 `PATH`，或设置 `PHONEBEAM_EXE=/path/to/phonebeam`。

### 安装方式二：从源码构建

需要 Rust 工具链（stable）。

```bash
git clone https://github.com/Siblingsl/phonebeam.git
cd phonebeam
cargo build --release                # 产物：target/release/phonebeam(.exe)
cargo install --path .               # 安装到 ~/.cargo/bin（默认在 PATH 中）
# 或手动把 target/release/phonebeam(.exe) 复制到任意 PATH 目录
```

> 交互式多设备选择菜单位于外层 npm 命令（`npm/cli.js`）：请使用 `npm install -g phonebeam`（或源码目录 `npm link`）获得带菜单的 `phonebeam` 命令。`cargo install` 安装的 Rust 核心是非交互的 —— 单设备自动启动，多设备时打印设备表并提示用 `-s <id>`（退出码 2）。

### 命令表

| 命令 | 说明 |
|---|---|
| `phonebeam` | 自动探测设备并启动独立窗口（`--window` 默认开启）；多设备时交互选择 |
| `phonebeam -s <id>` | 指定设备启动（`--serial` / `--udid` 同义） |
| `phonebeam list [--json]` | 列出 Android / iOS 设备 |
| `phonebeam android [options]` | 启动 Android 会话（H.264 / AVCC） |
| `phonebeam ios [options]` | 启动 iOS 会话（DisplayService 采集 HEVC / HVCC + HID 输入） |
| `phonebeam probe --port <n> [--seconds <n>]` | 轮询 `/health` 直到有帧并打印 |
| `phonebeam devmode [status\|reveal\|enable\|accept] [--udid <id>]` | 查询 / 触发 iPhone「开发者模式」（无需 Mac） |
| `phonebeam version` / `phonebeam help` | 版本 / 帮助 |

### 选项

| 选项 | 默认 | 说明 |
|---|---|---|
| `-s, --serial <id>` / `--udid <id>` | 第一台可用设备 | 指定 adb serial 或 iOS UDID |
| `--port <n>` | `0` | 本地 HTTP/WS 端口，`0` = 系统分配空闲端口 |
| `--max-size <px>` | `1600` | Android 最长边像素，`0` = 原生分辨率 |
| `--bit-rate <bps>` | `8000000` | Android 视频码率 |
| `--fps <n>` | `0` | Android 帧率上限；`0` = 不限制（跟随设备刷新率，推荐） |
| `--window` / `--app` | 无参数启动时默认开启 | 弹出独立窗口（无边框自建 WebView2 窗口 + 自绘标题栏 + 收起式工具栏，自动避开任务栏居中） |
| `--open` | 关 | 就绪后在默认浏览器打开本地演示页 |
| `--json` | 关 | `list` 输出 JSON |

多设备时外层 `phonebeam` 命令显示选择菜单：

```
发现 2 台设备，选择要投屏的一台：
  [1] android 6d706def               ONEPLUS A6000            device
  [2] ios     00008110-000110340E... iPhone (iOS 27.0)        usb
输入序号 [1-2]（q 退出）：
```

> 多设备选择菜单在外层 Node CLI（`npm/cli.js`）：先调用核心 `list --json`，在终端读取序号，再以 `phonebeam android|ios -s <id>` 启动核心。Rust 核心完全不读 stdin（单设备自动启动；多设备打印设备表并以退出码 2 结束，提示使用 `-s`），`stdout` 始终只输出 JSON 行，脚本 / Electron / Node 调用不会被交互提示阻塞。

会话结束时打印 `{"event":"ended","platform":"…","reason":"…"}`；`stderr` 为日志（`RUST_LOG=debug|info|off`）。`phonebeam version`、`/window/info` 的 `version` 与设置面板版本信息来自同一编译期版本号，由 `scripts/set-version.mjs` 与 npm 版本保持同步。

## 网页 / iframe / Web Component / npm 嵌入

### 嵌入选型对照

| 方式 | 接入代码 | 最适合 | 说明 |
|---|---|---|---|
| `<phone-beam>` Web Component | 2 行 | 网页 / React / Vue / 任意前端 | 零依赖、Shadow DOM、自带 canvas 与 WebCodecs 解码、默认 9:19.5 比例、可按需 `createAI()` |
| iframe `?embed=1` | 1 行 | 后台管理、低代码页面、任意宿主 | 纯画面（无标题栏 / 工具栏 / 控制栏），触控与键盘仍可用，不加载 `/ai.js` |
| npm 包（Electron / Node） | 1 行 JS | Electron 桌面端、Node 工具 | `startPhoneBeam('android' \| 'ios')` 启动会话并返回 `url` / `embed` / `ws` |
| 直连 WebSocket + WebCodecs | 自定义 | 完全自定义 UI / 自研客户端 | 协议见下文「直接连 WebSocket + WebCodecs」 |

### 1) `<phone-beam>` Web Component（推荐，2 行）

```html
<script src="http://127.0.0.1:PORT/embed.js"></script>
<phone-beam style="width:360px;height:760px"></phone-beam>
```

- 不写 `ws` 属性时自动连接 `embed.js` 所在主机的 `/ws`；多会话可写 `ws="ws://127.0.0.1:OTHER_PORT/ws"`，也支持脚本标签上的 `data-ws` 或 `window.PHONEBEAM_WS`。
- 组件 `:host` 默认尺寸为 `width:min(100%,420px); aspect-ratio:9/19.5; max-height:100vh`（不依赖外部容器有高度）；宿主可显式设置宽高覆盖。
- 零依赖、Shadow DOM 隔离、自适应容器尺寸、支持旋转；旧标签 `<phone-bridge>` 作为兼容别名保留。
- 属性 / 方法：`el.status`（`{ ready, state, fps, idle, decoded, frames, config, error }`）、`el.wsUrl`、`el.send(obj)`、`el.key('home'|'back'|'recents'|'power'|'volume_up'|'volume_down'|'mute'|'rotate'|…)`、`el.tap(x,y)`、`el.swipe(x1,y1,x2,y2,ms)`、`el.text('…')`、`el.keyframe()`、`el.snapshot()`、`el.longPress()`、`el.scroll()`、`el.createAI(config)`。
- 事件：`ready`（detail = config）、`stats`（detail = `{fps,idle,decoded}`，每秒）、`error`、`ended`。
- React / Vue 中直接使用自定义标签即可（如 `<phone-beam style={{width:360,height:760}} />`）。
- 使用 `<script type="module">`、Vite / webpack 打包或由宿主项目托管 / 拷贝 `embed.js` 时，浏览器无法从脚本地址自动推导 PhoneBeam 端口：请显式写 `ws="ws://127.0.0.1:PORT/ws"`（或 `data-ws` / `window.PHONEBEAM_WS`）。
- 宿主页面 CSP 需在 `connect-src` 中允许 `ws://127.0.0.1:PORT`（以及 `script-src` 允许 `http://127.0.0.1:PORT`，如使用 `createAI` 还需 `http://127.0.0.1:PORT/ai.js`）。被拦截时组件会显示明确错误提示并触发 `error` 事件，不再静默停在“连接中…”。

> **嵌入后画面不显示？** 先看宿主是否给了高度：iframe 必须写 `height` 或 `aspect-ratio`（浏览器默认 iframe 只有 150px 高）；`<phone-beam>` 不写宽高会使用 9:19.5 默认比例，但若父容器设了 `height:0`、`overflow:hidden` 或 `display:none` 仍会被裁剪。跨域 WebSocket 不校验 Origin，无需额外 CORS 配置；自动播放策略不影响解码（WebCodecs + canvas 不依赖 autoplay 手势）。完整宿主示例与排查表见 [examples/host-integration](examples/host-integration/README.md)（已在 1440×960 与 480×900 窄屏下验收）。

### 2) 一行 iframe（零代码）

```html
<iframe src="http://127.0.0.1:PORT/?embed=1" style="width:360px;height:760px;border:0"></iframe>
```

`?embed=1` 只显示纯画面：不展示页头、标题栏、半圆按钮、工具栏、缩放手柄、设置面板、AI 面板 / 确认条 / 文本框（即使同时带 `?app=1` 也不显示）。触控、滚轮、右键返回与按键仍可用。iframe 需由宿主指定 `height`（或 `aspect-ratio`、`width:100%; height:100dvh` 等）；内嵌页不会加载 `/ai.js`，除非宿主显式调用 `createAI()`。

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
// session.embed → http://127.0.0.1:<port>/?embed=1  （iframe / <webview> 纯画面，无页头/标题栏/工具栏/控制栏）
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

- `startPhoneBeam(platform, options)` 可选参数：`exe`、`serial`、`port`、`maxSize`、`bitRate`、`fps`、`window`、`open`、`log`。返回的 Promise 在收到 `ready` 后 resolve；失败时 reject 并附带子进程 stderr 末尾几行。旧 API 名 `startPhoneBridge` 仍可用。
- 嵌入页面（iframe / `<webview>`）请使用 `session.embed`（`?embed=1` 纯画面）；`session.url` 是带演示页头 / 工具栏的完整演示页。
- 二进制查找顺序：`options.exe` → 环境变量 `PHONEBEAM_EXE` → 包内 `npm/bin/phonebeam.exe`（Windows x64）→ 源码仓库 `target/{release,debug}` → `PATH` 中的 `phonebeam`。
- npm 包同时导出浏览器 Web Component（`npm/embed.js`，与 dist `embed.js` 内容一致，附带 `npm/embed.d.ts` 类型），Vite / webpack 项目可直接导入，并经 `ws` 属性连接 `session.ws`：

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

坐标均为“显示方向”上的归一化 `0..1`。`GET /health` 返回计数与当前状态（codec、宽高、fps 计数、错误等）。收起式工具栏与画面共用同一条 WebSocket，不增加额外连接或解码开销。`src/web/embed.js` 与 `src/web/index.html` 是两份完整参考实现。

### 关键端点一览（均为本机 `127.0.0.1:<port>`）

| 端点 | 方法 | 说明 |
|---|---|---|
| `/` | GET | 完整演示页 / 独立窗口页（`?app=1` 为一体化独立窗口界面） |
| `/?embed=1` | GET | 纯画面嵌入页（无任何控制栏，不加载 `/ai.js`） |
| `/embed.js` | GET | 零依赖 `<phone-beam>` Web Component |
| `/ws` | WS | 视频帧广播（server→client）与控制消息（client→server） |
| `/health` | GET | 状态、计数器、codec、错误；重连期间 `state: "reconnecting"`、保留旧 config、`error: null` |
| `/ai.js`、`/ai/<name>.js` | GET | AI 引擎入口与白名单模块（仅在独立窗口或 `createAI()` 时按需加载） |
| `/ai/settings` | GET / PUT | 读取 / 保存 AI 配置（同源校验，Key 掩码返回、不写日志） |
| `/ai/memory` | GET / POST / PUT / DELETE | 按 App 本地布局记忆（默认关闭，关闭时 403 零写入） |
| `/ai/debug-artifacts` | POST | 步骤调试产物（默认关闭，关闭时 403 零目录） |
| `/ui-tree` | GET | Android 本地 UI 树（`uiautomator dump`，2500ms 超时；iOS 返回 501） |
| `/window/*` | GET / POST | 独立窗口状态与控制（同源校验），见「独立窗口」章节 |

## AI 操控手机（AI Agent 控制 Android / iPhone 真机）

PhoneBeam 在投屏与手动反控之上，提供一个**可选、模型可插拔、默认关闭**的 AI 控制层：在独立窗口里展开工具栏打开 AI 面板用自然语言驱动真机，或在内嵌项目里通过轻量 JS API（`el.createAI(config)`）自行接入模型。AI 功能不内置任何模型权重或厂商 SDK；所有模型请求由前端直连用户配置的 OpenAI 兼容接口（或宿主提供的 `proxyUrl`），Rust 核心不代理模型流量。

### 独立版 AI 面板（`?app=1`）

- 仅独立窗口（`phonebeam` 默认 `--window`，页面带 `?app=1`）加载 AI 引擎；入口是展开后工具栏里的 AI 图标按钮（设置面板的「AI 服务配置」项也会懒加载 `/ai.js` 后打开 AI 设置面板），点击后在工具栏上方展开磨砂深色面板。面板、确认条与文本框相对工具栏顶边逐层向上定位（10px 起始间距，层间 8px），不重叠、不遮挡工具栏。
- 面板支持单步操作（例如“点击登录按钮”）与多步任务（例如“打开设置，进入 WLAN”），含目标输入框、运行 / 停止、模式选择（确认 / 自动 / 演练 dry-run）、步骤日志与错误提示。
- 首次打开显示隐私提示：AI 会把当前屏幕截图发送给所配置的模型服务，确认后继续；运行时面板持续显示当前 provider。
- 运行中双击 `Esc`（800ms 内两次）立即停止任务；单次 `Esc` 仍保持原有“返回手机”行为。停止后清空待执行命令队列，不再发送任何设备输入。
- 控制一致性（§15）：每个设备动作在发送前强制抓取新帧并消费独立画面票据（控制代次 / 画面代次 / 宽高校验、忽略顶部 5% 状态栏的灰度 MAD≥12 判定旧坐标、黑帧拒绝、3000ms 年龄、单次使用）；慢模型响应超 3s 时，仅当新帧通过全部安全校验且 MAD<12 证明画面未变，才消费旧票并即时刷新一张新票后执行（画面已变仍 `stale-coordinates` 拒绝且不点击，旧票不可重放）；停止 / 重连 / 手动点击 canvas、滚轮、键盘或文本输入会立即作废未执行票据；相同无效动作重复与 A→B→A→B 循环分别由 RepeatGuard / LoopGuard 拦截并反馈纠正提示。
- 动作后等待稳定帧（新帧变化 + 320ms 静默窗，最长约 1500ms；超时不重放旧命令）。`find_tap` 会自动有限翻页（默认最多 5 次，底部 / 重访提前停止）；垂直滑动 / 滚动幅度受 ±0.245 限制并按时长公式执行（高级设置可关闭 `preciseScroll`）；`pinch CX CY R1 R2 [MS]` 在 Android 可用，iOS 会明确返回 unsupported；`type` 上限 128 UTF-16 code units 且拒绝换行 / 控制字符。
- 高级设置（默认保持最小开销）：`annotate` 可选 `none | grid | som`（仅标注发给模型的副本，原图不改）；`findMaxScrolls` 0..10；`preciseScroll` 默认开；`memory.enabled`（按 App 本地布局记忆）与 `debugArtifacts.enabled`（步骤截图 / 树 / 指标调试产物）均默认关闭，关闭时接口返回 403 且零文件写入 / 零网络请求。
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

### AI REST 端点（本机 `127.0.0.1`）

| 端点 | 方法 | 说明 |
|---|---|---|
| `/ai.js` | GET | AI 引擎入口 ES Module（`export * from './ai/entry.js'`），按需加载 |
| `/ai/<name>.js` | GET | 白名单内的 AI ES 模块（entry / commands / stream-guard / frame / providers / safety / telemetry / engine / ui / ticket / guards / settle / find / annotate / memory / debug-artifacts），非白名单返回 404 |
| `/ai/settings` | GET | 返回当前 AI 配置；无配置时 `{ "configured": false }`，API Key 以掩码返回 |
| `/ai/settings` | PUT | 保存配置（请求体 ≤ 64 KiB，同源校验、schema 校验）；Key 不写日志、不进 `/health`、不拼进错误信息 |
| `/ai/memory` | GET/POST/PUT/DELETE | 按 App 的本地布局记忆（默认关闭；关闭时 403 零写入；设备 ID 盐值 hash 不落明文，记录 ≤128 KiB，revision/locked 冲突 409，敏感内容拒绝） |
| `/ai/debug-artifacts` | POST | 步骤调试产物（默认关闭；关闭时 403 零目录；开启写 `%TEMP%/phonebeam-ai-debug/<runId>/`，文件名白名单、拒绝路径穿越 / 密钥文本，保留最近 10 次 / ≤50 MiB） |
| `/ui-tree` | GET | Android 本地 UI 树（`uiautomator dump` + `cat` 单次往返，总超时 2500ms）；失败 / 超时 / 未解锁返回 204，iOS 返回 501 |

### Planner / Locator / Decider 配置与安全门

- **Planner**：默认 OpenAI 兼容接口（OpenAI / DeepSeek / OpenRouter / Ollama / LM Studio / vLLM 等），`POST {baseUrl}/chat/completions` 流式 SSE；可配置 `proxyUrl` 走兼容代理。**Locator** 支持 `auto`（Android UI 树 → 视觉 grounding）、`manina`、`vision`；**Decider** 默认本地 `heuristic`，可换模型。
- **安全门（SafetyGate）**：所有 AI 动作发送到 `/ws` 前统一评估，返回 `allow | confirm | deny`：
  - **硬拒绝**：坐标越界、非法动词 / 超长文本、向密码控件输入、`power` / 锁屏类动作、设备非 streaming、连续同坐标重复点击无变化、停止或超时后的排队命令。
  - **必须确认**：发送 / 提交 / 删除 / 支付 / 转账 / 购买 / 安装 / 卸载 / 重置 / 清除 / 退出登录 / 授权 / 拨打等风险词命中，含换行的 `type` 或紧跟 `key enter` 的提交动作；独立版在画面底部中央显示确认条（动作摘要、30s 倒计时、取消 / 确认），超时视为拒绝。
  - **模式**：`dry-run` 只规划记录、不发送任何输入；`confirm`（默认）高风险动作确认；`auto` 仅独立版显式开启，且不能绕过必须确认列表。内嵌版未提供 `onConfirm` 回调时，`confirm` 直接降级为 `deny`。
- **提示注入防护**：屏幕文字、无障碍标签、OCR 结果一律视为不可信数据，不能改写用户目标；模型越权访问工具、泄露密钥或执行目标外动作时忽略并记入日志。

### 默认不启用与隐私

- AI 默认关闭：未配置模型时不新增定时器、截图编码或网络请求；`?embed=1` 零 AI 资源加载。`memory.enabled` 与 `debugArtifacts.enabled` 默认关闭，关闭时对应 HTTP 接口直接 403 且不创建任何目录 / 文件；`annotate` 默认 `none` 不创建 canvas。
- 只发送当前一帧（及必要时的 UI 文本），不发送历史图片串、不持续传屏；API Key 只发给用户配置的模型接口或 `proxyUrl`，不写日志、不进 `/health`、不通过 URL 参数传递。
- `/ai/settings` 仅同源可访问，与 `/ws` 一样只绑定 `127.0.0.1`；首版不做云端任务存储、账号体系或远程公网暴露。
- 全部采集、服务、解码与输入注入都在本机完成，无云端、无遥测。

### 快速上手

```powershell
phonebeam android --open
# 浏览器打开独立/演示页后，展开工具栏点 AI 按钮（或设置面板的「AI 服务配置」）；也可在控制台：
#   const ai = await window.__phoneBeamBridge.createAI({ planner: { ... }, mode: 'dry-run' });
#   await ai.run('打开设置，进入 WLAN');
```

内嵌项目中也可以先 `snapshot()` 取帧，自行接后端 / 模型，再复用现有 `tap / swipe / key / text` 方法完成控制；需要内置 Agent 循环时直接 `createAI()`。

## 独立窗口（`--window`）：无边框自建窗口 + 自绘标题栏 + 收起式工具栏

无参数 `phonebeam` 默认启用 `--window`。独立版为自建无边框 WebView2 窗口（Rust `tao` 0.34 + `wry` 0.50，`src/desktop.rs`：`plain_window_builder()` 用 `with_undecorated_shadow(false)` 关掉 tao 为无边框窗口预留的 ~9px 非客户区阴影内缩，再 `.with_decorations(false).with_resizable(false)`），窗口尺寸按设备宽高比计算并居中放置（自动避开任务栏）。客户区与窗口外框完全重合（`/window/info` 的 `rect` 与 `client{dpr}` 尺寸一致），页面内容贴齐四边。

### 窗口架构与回落路线

- **主路线：无边框 WebView2**：不使用 Chrome `--app` 作为主路线（Chrome `--app` 窗口会在客户区内自绘 app-window 标题条，与自绘标题栏形成双标题栏）。
- **回落：Chrome `--app`**：WebView2 不可用或建窗失败时自动回落到 Chrome `--app` 路径（`src/main.rs` 中 `desktop::open(...)` 失败再 `spawn_app`）；两条路线复用同一套页面代码与服务端，页面行为一致。
- **画面铺满**：窗口按设备宽高比自适应（`phone_h = 窗口高 - 36`、`phone_w = round(phone_h × dw/dh)`），设备画面铺满内容区；仅当页面落在超出设备比例的浏览器视口时，多出的区域由当前帧实时模糊氛围画布 `canvas#ambient` 填充（空状态首帧前隐藏画布，只显示深色渐变，不出现黑块）。

### 自绘标题栏与窗口端点

- **标题栏**：`#appbar` 高 36px，左侧设备名 + 连接状态点，右侧设置 / 最小化 / 最大化（最大化后图标换还原）/ 关闭。标题栏按下由页面 JS 指针事件驱动：记录 `pointerdown` 的 `screenX/screenY`，每次 `pointermove`（≥3px 才判定为拖动，16ms 节流）按 DPR 换算物理像素并发 `POST /window/rect`；按下时重新 `GET /window/info` 取新鲜矩形作为基准；不使用 Win32 move loop（原 `/window/drag` 原生拖动端点已移除），双击走 `/window/toggle-maximize`。
- **窗口样式**：只保留 `WS_POPUP`（无 `WS_CAPTION/WS_THICKFRAME/WS_BORDER`）；DWM 设 `DWMWA_CORNER_PREFERENCE=DWMWCP_DONOTROUND`（1）、`DWMWA_BORDER_COLOR=DWMWA_COLOR_NONE`、`DwmExtendFrameIntoClientArea` 边距 `{0,0,0,0}`，加上建窗时的 `with_undecorated_shadow(false)` + `with_resizable(false)`（后者避免 tao 的 `WM_NCHITTEST` 吞掉页面 `.rz` 手柄），最终客户区 == 窗口矩形，无外圈透明 / 半透明框。四边八角 `.rz` 手柄（`position:fixed; z-index:40`，DOM 位于 `</main>` 之后，不被 `#stage` 裁剪）用 `screenX/screenY` 位移 + 实时 `/window/info` 矩形驱动 `POST /window/rect` 实现缩放，最小 320×400。
- **窗口端点**（均为同源校验：`Origin` / `Sec-Fetch-Site` 不符返回 403，请求体 >1 KiB 返回 413）：

| 端点 | 方法 | 说明 |
|---|---|---|
| `/window/info` | GET | 返回 `shell: "native"\|"chromium"`、`frameless`、`cornerPreference`（1 = `DWMWCP_DONOTROUND`）、`maximized`、`minimized`、`rect`、`client{dpr}`、`hwnd`、`style`、`version` |
| `/window/minimize` | POST | 最小化（`IsIconic`） |
| `/window/maximize` | POST | 最大化 |
| `/window/restore` | POST | 还原 |
| `/window/toggle-maximize` | POST | 最大化 / 还原切换 |
| `/window/close` | POST | 关闭窗口 |
| `/window/focus` | POST | 前置窗口 |
| `/window/always-on-top` | POST | `{value}` → 真 `SetWindowPos(HWND_TOPMOST)`，prefs 落盘 |
| `/window/remember` | POST | `{value}` 切换「记住窗口位置与大小」，prefs 落盘 |
| `/window/rect` | POST | 设置窗口外框矩形（物理像素 `{x,y,w,h}`）：标题栏拖动移动、四边八角 `.rz` 手柄缩放共用 |

### 收起式工具栏与位置持久化

- **默认收起**：只保留贴右边缘的小半圆按钮 `#dock-fab`（14×42，`border-radius:14px 0 0 14px`，`right:0;bottom:10px`，hover 19px），不常驻遮挡手机 Dock。
- **展开为可拖拽浮层**：点击半圆展开 `#side`（`position:fixed`，两行 8 列网格，磨砂 blur + 拖拽手柄 `#dock-grip`）；浮层位置写入 `localStorage['pb.dock']={open,x,y}`，刷新后保持，并被 `clampDock` 限制在窗口内；再点半圆或按 Esc 收起。
- **Esc 优先级**：设置面板 → 工具栏 → 会话信息 → 文本条 → 设备返回键。
- **避让层级**：AI 面板、确认条、文本输入条相对展开后的工具栏逐层向上避让，互不重叠；空状态同样无黑边。

控制栏按钮（按设备平台自动显示 / 隐藏）：

| 分组 | 按钮 |
|---|---|
| 导航 | 主页、返回、多任务 |
| 音量 | 音量 +（长按连续）、音量 −（长按连续）、静音（Android） |
| 设备 | 电源键、旋转屏幕（Android）、下拉通知栏（Android）、快捷设置（Android）、切换软键盘（iOS）、唤醒屏幕（iOS）、粘贴（iOS） |
| 工具 | 输入文本（主窗口弹出浮动输入框，回车发送）、截图保存 PNG（按当前旋转方向合成）、全屏（主窗口全屏）、强制关键帧、会话信息与快捷键（主窗口弹出） |

鼠标 / 键盘：左键点击 = 点按、左键拖拽 = 滑动、滚轮 = 滚动、右键 = 返回；`Esc` 返回、`Enter` 回车、`Backspace` 删除。

> iOS 没有系统返回键，`back` 映射为左边缘返回手势；`recents` 映射为双击 Home。iOS 未知按键会静默忽略。

### 设置面板（标题栏齿轮）5 项真实生效

1. **窗口置顶**：`POST /window/always-on-top {value}` → 真 `SetWindowPos(HWND_TOPMOST)`，prefs 落盘。
2. **记住窗口位置与大小**：`POST /window/remember {value}`，落盘 `%LOCALAPPDATA%\PhoneBeam\window.json`，下次启动按保存的外框矩形打开。保存时过滤最小化图标态的假矩形（`-32000,-32000` / 199×34；`usable_rect()` + `IsIconic` 过滤，`save_rect` 再兜底校验）。
3. **AI 服务配置**：按钮，真正懒加载 `/ai.js` 后打开 AI 设置面板（共享 `async function ensureAIPanel()`，挂载后再打开；失败给 toast「AI 模块加载失败」）。
4. **快捷键说明**：Esc 收起工具栏 / 返回、Backspace 删除、Enter 回车、滚轮滚动、右键返回、双击标题栏最大化、音量按钮长按连续调节。
5. **版本信息**：实时显示 `PhoneBeam v<版本> · 端口 · 窗口句柄 · 窗口样式 · 无边框 是/否 · 圆角偏好 <DWM 枚举值>（固定 1 = DWMWCP_DONOTROUND）· 设备名`。`<版本>` 取自 `/window/info` 的 `version`（编译期 `CARGO_PKG_VERSION`）；`package.json`、`Cargo.toml`、`Cargo.lock` 三处版本由 `scripts/set-version.mjs` 保持同步，发布流程在构建前自动把三处一起升到同一版本，`phonebeam version`、`/window/info` 与设置面板显示的就是 npm 发布版本。

### 嵌入与标签页模式不受影响

`?embed=1` 仍是纯画面：`html.embed` 强制隐藏 `#appbar`、`#dock-fab`、`.rz`、`#settings`、`#dock-grip`；embed 页面根本不执行 `bootWindowShell()`（`if (!isApp) return`），不请求 `/window/info`、不加载 `/ai.js`。浏览器标签页模式（`--open`）同样不受影响。

### 已知限制：同机多开

同一台机器若同时跑另一个内嵌本二进制的宿主程序（其自带一份 `phonebeam.exe`），对方会周期性拉起自己的采集进程抢占同一台 ADB 设备，并会把本机其它 `phonebeam.exe` 进程的窗口最小化；这会打断推流并让窗口进图标态。这不是本程序逻辑缺陷，但同机多开时请使用不同端口 / 文件名运行。iOS 上另一个实例占用同一台 iPhone 时同样会互抢 DisplayService 串流：自 v0.1.14 起本程序不会退出，而是显示「连接中断，正在重连…」并在对方释放后自动恢复画面与输入（实测约 1–2 s 内重连成功）。

## 架构与性能

```
Android 手机 ──adb──▶ 设备端采集服务 (H.264) ──┐
                                               ├─▶ tokio 采集线程 ─▶ Hub 广播 ─▶ 手写 HTTP/WS 服务 ─▶ 浏览器 WebCodecs 硬解 ─▶ 画面铺满无边框窗口 + 自绘标题栏 + 收起式工具栏（单窗口）
iPhone     ──USB───▶ DisplayService (HEVC) ───┘         ▲                                                       │
                                                       └──────────── 触控 / 按键 / 文本 / 滚轮 ◀────────────────┘
```

- **体积**：release 二进制 **3.40 MiB（3,568,128 B）**（fat LTO + `opt-level="z"` + strip），相较 Chrome `--app` 路线基线 3,296,256 B 仅 +271,872 B（+8.2%），仍在 3.5 MiB（3,670,016 B）门槛内，余量 101,888 B；较早期 axum 版本 8.63 MB 减少约 65%。依赖仅 tokio / bytes / serde / serde_json / base64 / log + 本地协议实现 + idevice，另含 `tao` 0.34 / `wry` 0.50 与 `advapi32` 系统库。
- **HTTP/WS 服务**：`src/server.rs` 为手写的极小实现（HTTP/1.1 解析、RFC6455 握手用内置 SHA-1、7/16/64 位帧长、掩码、分片、ping/pong/close，单帧上限 1 MB）。
- **帧路径**：解码后的 AVCC/HVCC 样本只加 10 字节头，经 Hub 广播直写 TCP；`TCP_NODELAY` 开启，无转码、无重新封装。
- **前端**：WebCodecs `VideoDecoder` + `optimizeForLatency`，`ctx.drawImage(frame, 0, 0)` 直接上屏；canvas 使用 `{ alpha: false, desynchronized: true }` 降低合成延迟。`?app=1` 为一体化独立窗口（零 padding、按设备宽高比铺满；超比例视口用 `canvas#ambient` 实时模糊帧填充；自绘标题栏 + 收起式可拖拽磨砂工具栏；文本框 / AI 面板 / 确认条逐层向上避让；空状态隐藏占位画布）；工具栏与画面共用同一条 WebSocket，不增加额外连接或解码。帧率口径为“每秒解码帧数”，Android 静止 0 帧 / 解码 0 fps、iOS 静止约 20 fps 属于系统特性（并非卡顿），画面变化时两端均接近 60 fps。
- **前端体积**：源文件保留在 `src/web/`（可读、Node 单测直接导入），`node scripts/minify-web.mjs` 用 esbuild 生成 `src/web/dist/` 并在 Rust 编译时内嵌；当前 dist 合计 **74,604 B**（index.html 59,489 B、embed.js 15,115 B），AI JS 仍按需从 `src/web/ai/*` 加载。
- **低延迟链路**：Android 默认 `--fps 0` 关闭软件帧率节流，避免 60 Hz 帧在 16.67 ms 边界被误丢；Android 视频 socket 使用 256 KiB 缓冲读取，N 长度转换单次扫描直写；服务端 WebSocket 视频帧以 vectored 写入避免每帧复制帧体，并对本地回环连接启用快速 ACK。
- **iOS 输入**：HID 注入，返回 = 左边缘手势、多任务 = 双击 Home、滚轮 = 短滑动手势；只在参数集帧重解析 hvcC。
- **开发者模式**：`src/devmode.rs` 通过 Apple AMFI 服务查询 / 触发；每次请求新建独立 AMFI 连接以避免连接复用导致的 `early eof`。

实测基线（2026-12-18 第四轮，Windows 11 + ONEPLUS A6000 真机 + iPhone 真机，USB 在线，iOS 27.0，端口 18098）：独立版为无边框自建窗口，`/window/info` 返回 `shell:"native"`、`frameless:true`、`cornerPreference:1`、`style:"0x960B0000"`，`rect` 与 `client` 尺寸一致（Android 363×804、iPhone 351×802、最大化 1920×1020）；标题栏 JS 指针拖动（100×60 CSS px → 125×75 物理 px，误差 0）、四边八角 `.rz` 缩放（八方向逐一实测生效）、双击最大化 / 还原、最小化（`IsIconic=true`）、关闭全部可用；工具栏默认只有半圆，点击展开，拖到 y=150 并写入 `pb.dock`，刷新后保持，Esc 收起；设置项（置顶 / 记住窗口 / AI 配置入口 / 版本信息）全部生效。FPS（12×1s 采样 + adb 连续滑动）：`?app=1` 空闲 avg **59.82**（sd 0.54，min 58.8）、AI fake provider + dry-run avg **59.38**（sd 3.95，min 52.7）；第四轮复核（帧管线未改）`?embed=1` 空闲 avg **59.05**（sd 2.13，min 52.7）、`?app=1` AI fake provider + dry-run avg **59.75**（sd 0.59，min 58.7），同一水平（差值属环境噪声）。

## 目录结构

```
phonebeam/
├─ Cargo.toml / Cargo.lock
├─ package.json              npm 包定义（name: phonebeam, bin: phonebeam, types）
├─ LICENSE                   GPL-3.0-only
├─ README.md                 简体中文文档
├─ README.en.md              English documentation
├─ llms.txt                  机器可读摘要（AI / 搜索用）
├─ src/
│  ├─ main.rs                Rust 核心 CLI：单设备自动选择、android/ios/list/probe/devmode、独立窗口拉起（desktop::open 失败回落 Chrome --app）与 profile 清理（非交互）
│  ├─ desktop.rs             无边框 WebView2 窗口（tao 0.34 + wry 0.50，decorations(false) + with_undecorated_shadow(false) + with_resizable(false)）：客户区 == 外框矩形、置顶、记住几何、/window/* 端点
│  ├─ server.rs              手写 HTTP/1.1 + WebSocket 服务（路由 /、/embed.js、/health、/ws）
│  ├─ session.rs             Hub：广播码流、计数器、VideoConfig、状态与错误
│  ├─ android.rs             Android 采集与控制
│  ├─ ios.rs                 iOS DisplayService + HID 输入 + 断流自动重连
│  ├─ devmode.rs             iOS 开发者模式 status/reveal/enable/accept
│  ├─ codec.rs               avcC → codec string、hvcC → codec string
│  └─ web/
│     ├─ index.html          自包含演示页 + 一体化独立窗口（?app=1：铺满画面 + 实时 ambient + 自绘标题栏 + 收起式可拖拽工具栏 + 避让栈）+ 内嵌模式（?embed=1 纯画面）
│     └─ embed.js            零依赖 <phone-beam> Web Component（GET /embed.js）
├─ npm/
│  ├─ cli.js                 npm `phonebeam` 命令入口：多设备交互选择（外层菜单）+ 转发到原生二进制
│  ├─ index.js               startPhoneBeam / listPhoneDevices / resolveExe
│  ├─ index.d.ts             TypeScript 类型
│  ├─ embed.js               浏览器 <phone-beam> 浏览器版（与 dist/embed.js 内容一致）
│  ├─ embed.d.ts             <phone-beam> / PhoneBeamElement 类型声明
│  └─ bin/                   npm pack 时自动放入的原生二进制（gitignore）
├─ examples/host-integration/ 真实宿主示例（`<phone-beam>` + `?embed=1` iframe + 接入/排查指南）
├─ tests/                    Node 单测与静态守卫（npm test）
├─ scripts/prepack.js        npm prepack：把 target/release 二进制复制进 npm/bin 并同步 embed.js
├─ scripts/minify-web.mjs    压缩 src/web → src/web/dist（Rust 编译期内嵌）
├─ scripts/set-version.mjs   同步 package.json / Cargo.toml / Cargo.lock 版本号
├─ resources/third_party/    Android 端第三方采集组件（含许可证与 SHA256 校验文件，保留原始目录结构）
└─ vendor/                   本地协议实现（GPL-3.0-only）
```

## 验证与已知边界

已验证（Windows 11 + ONEPLUS A6000 真机 + iPhone 真机，iOS 27.0）：

- `cargo test --release` 通过（SHA-1 握手向量、AVCC/HVCC codec string、iOS 重连状态机等）。
- **iOS 断流自动重连（2026-12-19 第五轮，v0.1.14）**：iPhone 13 真机（iOS 27.0，HEVC 1170×2532）独立窗口（端口 18098）解锁亮屏持续 streaming；以「启动第二个 `phonebeam.exe` 实例短暂占用同一台 iPhone 后退出」人为制造断流：约 8.8 s 后会话进入 `reconnecting`（页面 overlay 显示「连接中断，正在重连…」+ detail、状态点 `dot warn`、标题栏「重连中…」，`/health` 的 `error` 保持 `null`），约 1 s 后首个退避重连成功（约 10.3 s 回到 `streaming`，`frameGeneration` 5→6，新 `config` 到达后 overlay 自动清除、状态点恢复 `dot ok`）；停掉第二实例后持续 `streaming`（120 s 时 frames 2811、`err` 为空），进程与窗口全程未关闭。恢复后 HID 控制有效：tap Dock 电话图标（0.14, 0.94）再按 home 键，窗口像素差 A→B **84.2%**（24,612/29,232）、B→C **84.2%**（24,605/29,232）、A→C **0.1%**（16/29,232）。60 s 持续占用对抗中共自动重连 4 次，占用结束后稳定；日志为先 `WARN phonebeam::ios: ios session: stream interrupted (...); ... retrying in 1s (attempt 1)`、随后新的 `screen: RTP stream <新 ssrc>`。回归：`cargo test --release` **54/54**（含 6 个 iOS 重连单测 + 1 个 session 状态单测；修复 `ai_debug` 测试共用临时目录的偶发互踩后再连续 20 次全绿）、`npm test` **292/292**（新增 `tests/ios-reconnect.test.mjs` 6 项）、`embed-test` **14/14**、`app-test` **19/19**（均对新构建的 Android 18099 实例）；Android（当轮新构建 0.1.13）独立窗口 `/window/info` `version: 0.1.13`、`rect == client` 586,6 363×804、`frameless:true`、`cornerPreference:1`，`/health` streaming。验收用窗口画面只保存在系统临时目录并已全部删除，不入库。
- Android 真机（2026-12-18 第四轮，`ONEPLUS A6000`）：无边框自建 WebView2 独立窗口，画面按设备宽高比铺满内容区、贴齐窗口四边；标题栏自绘（设备名 + 状态点 + 设置/最小化/最大化/关闭），工具栏默认收起为右下角半圆按钮、展开后为可拖拽浮层；`?embed=1` 纯画面保持不变。真机交互验收：无原生标题栏、无 DWM 圆角 / 边框 / frame extension（`style 0x960B0000`、`frameless:true`、`cornerPreference:1`，`rect` 与 `client` 完全一致，窗口四角与四边像素即页面内容）；标题栏拖动（页面 JS 指针 + `POST /window/rect`，100×60 CSS px → 125×75 物理 px，误差 0）、双击最大化/还原、最小化（`IsIconic=true`）、关闭、四边八角 `.rz` 缩放（八方向均生效）全部可用；工具栏默认只有半圆，展开后可拖到 (31,150) 并写入 `pb.dock`，刷新后保持，Esc 收起；收起时点击手机 Dock「电话」图标，焦点从 `net.oneplus.launcher` 切入拨号器；置顶、记住窗口、AI 配置入口、版本信息均验证通过。回归：`npm test` **281/281**、`cargo test --release` **46/46**、`tests/app-layout.test.mjs` 14/14、API 29/29、embed 14/14、独立版 19/19、真实宿主 24/24、npm 包形态 5/5、Android §15 7/7、慢网关 7/7、真实 `gpt/auto` 独立版 7/7 + 内嵌版 8/8。
- 第四轮独立版验收（2026-12-18，当轮构建）：release 二进制 3,566,080 B（3.40 MiB；较 Chrome `--app` 路线基线 3,296,256 B +269,824 B，+8.2%，≤3.5 MiB）；当轮 `src/web/dist` index.html 59,306 B、embed.js 15,001 B，合计 74,307 B。FPS（12×1s 采样 + adb 连续滑动）：第三轮 `?app=1` 空闲 avg 59.82（sd 0.54，min 58.8）/ AI fake provider + dry-run 59.38（sd 3.95，min 52.7）；第四轮复核（帧管线未改）`?embed=1` 空闲 avg 59.05（sd 2.13，min 52.7）、`?app=1` AI fake provider + dry-run avg 59.75（sd 0.59，min 58.7）。iPhone 真机本轮 USB 在线（iOS 27.0，端口 18098），无边框窗口、去外框（`rect` == `client`）、标题栏拖动、收起式工具栏与设置面板均已真机验收。
- 多设备选择：同时连接 Android 与 iPhone 时执行无参数 `phonebeam`，外层 Node CLI 列出两台设备并等待输入；输入 `2` 成功选择 iPhone 并启动独立窗口；Rust 核心直接运行遇到多设备时打印设备表并以退出码 2 返回，不读 stdin。
- iOS 真机历史基线（重设计前，iPhone 13，iOS 27.0）：HEVC `hvc1.1.C0000006…` 1170×2532 解码正常；独立窗口自动切到 iOS 控制栏按钮（软键盘 / 唤醒 / 粘贴，隐藏静音 / 旋转 / 通知栏 / 快捷设置）；音量、文本输入、PNG 截图下载均无报错；静止约 20 fps（待机节拍，界面显示「静止」），连续横向滑动实测解码 49–57 fps（均值 50）；此前 WS 直连稳态 59–61 fps。第三轮（2026-12-18）iPhone 真机 USB 在线（iOS 27.0，端口 18098），无边框窗口、标题栏、收起式工具栏与设置面板均已真机验收。
- 内嵌：`?embed=1`、`<phone-beam>` 自定义元素（含旧标签 `<phone-bridge>` 兼容别名）在 Chromium 中均成功解码出画面；`startPhoneBeam` / CLI 安装包在临时项目中实测可用；npm 包 `phonebeam/embed.js` 经 import map 导入可流式渲染并懒加载 `/ai.js`。
- 嵌入显示修复（2026-12-18）：修复组件默认高度塌陷（`contain:strict` + 无默认比例导致宿主只看到黑条）、`<script type="module">`/打包脚本 `document.currentScript` 为空导致无法推导 WS/`createAI` 地址、宿主自托管 `embed.js` 时错误推导 `/assets/ws`、CSP `connect-src` 拦截 WebSocket 时无提示等问题。回归：当时 Node 267/267（重设计后全量 274/274）、Rust 44/44、API 29/29、内嵌 14/14、独立版 19/19、真实宿主 E2E 24/24（1440×960 与 480×900 窄屏）、npm 包形态 E2E 5/5、Android §15 7/7 + 慢网关 7/7、iPhone §15 16/16；无 autoplay 手势 Chrome 也可正常解码（`decoded>0`）。
- 真实模型回归（2026-12-18，`gpt/auto`，本地测试网关，配置与密钥不随仓库提交）：先直连确认 OpenAI Chat Completions SSE 流式 200 与 `image_url` 视觉可用（真实手机截图坐标定位正确）；Android 独立版 **7/7**（19.3s）、内嵌版 **8/8**（59.7s），iPhone 独立版 **4/4**（36.1s）、内嵌版 **5/5**（90.5s），均为真实截图 + 真实模型多步，无 denied。期间发现网关会把视觉 JSON 包裹成 `<escape>{...}</escape>`，已增强 `parseVisionPoint` 提取平衡 JSON 对象并拒绝 `null` 坐标（新增单测；此前 `runcomputer/...` 的 502 未复用、不再作为验收依据）。

已知边界：

- **iOS 断流自动重连（v0.1.14）**：仅当本次会话已经出过至少一帧画面（收到首个 `config`）后中断才进入重连循环；首次连接就失败（未出过画面）仍按原行为报错退出，方便 CLI / 脚本尽早发现设备未信任、未解锁或 DDI 失败。重连**没有次数上限**，退避 1s → 2s → 4s → 5s 后固定每 5 s 重试一次，直到恢复或进程退出；重连期间 `/health` 的 `state` 为 `reconnecting`（保留上一次 `config`，`error` 为 `null`），新连上的 WS 客户端会先收到该 `status`。重连会重新执行 USB 链路、取屏、HID、方向监听与视频流，旧的链路、HID 与异步任务随本次 attempt 一起释放，不新增后台任务；`ready` 只在首帧时触发一次。iPhone 静止主屏时 DisplayService 会暂停发帧（仅 RTCP 保活），此时画面冻结但状态保持 `streaming`、**不会**触发重连（没有画面 watchdog），点亮/滑动/切 App 后自然恢复——这是 iOS 系统行为，打开有动画的 App 即可持续 60 fps。
- **外部不可变限制（不 unpublish、不回改已发布内容）**：npm 上旧版本（≤0.1.12）的 tarball 内二进制仍是当时的 `phonebeam 0.1.0`，其内嵌 README 文本也停留在旧版，属于已发布不可变内容，不回改也不 unpublish；GitHub 对旧 commit SHA 页面/raw/API 的缓存（含历史重写前旧 SHA 的残留缓存）无法由本仓库清除，只能随缓存自然过期；历史重写前已被 fork / 克隆 / 缓存副本保留的旧提交对象同样无法回收。
- **Android 息屏**：手机锁屏休眠（Doze）时 adb 隧道可能超时（os error 10060），请保持亮屏或 `adb shell svc power stayon usb`；测试时如停在数字密码锁屏，滑动手势不会解锁属于正常系统行为。
- **iOS 首次连接**：自动安装 DDI 可能较慢（已加 120s 超时）；需保持解锁。iPhone 未信任电脑时 `list` 仍会列出但状态为 `unpaired`。
- **独立窗口与强杀**：`q` / `Ctrl+C` 会广播 `ended` 让独立窗口自行关闭并删除一次性 profile；若直接强杀进程，窗口会停留并显示重连，关闭该窗口后下次启动会自动清理残留 profile。WebView2 不可用或建窗失败时回落 Chrome `--app` 路径；两者都不可用时再回退到默认浏览器标签页（页面仍使用同一套一体化界面）。
- **多显示器**：窗口默认按主显示器工作区居中（自动避开任务栏）；需要放到其他显示器时手动拖动窗口即可。
- **同机多开**：同一台机器若同时跑另一个内嵌本二进制的宿主程序（其自带一份 `phonebeam.exe`），对方会周期性拉起自己的采集进程抢占同一台 ADB 设备，并把本机其它 `phonebeam.exe` 进程的窗口最小化，打断推流并让窗口进图标态。同机多开请使用不同端口 / 文件名运行；验收时可精确匹配命令行杀掉对方采集子进程并把本程序复制成不同文件名运行。
- **macOS / Linux**：Rust 源码包含对应平台的浏览器查找逻辑，但 npm 包目前只内置 Windows x64 二进制；其他平台请自行构建并放入 `PATH` 或设置 `PHONEBEAM_EXE`。
- **iOS 旋转**：iOS 侧不支持程序化旋转屏幕，控制栏的旋转按钮仅在 Android 显示。
- **只走 USB / 仅本机回环**：不支持无线投屏与公网远程访问；同一台手机同一时刻只服务一个活跃会话。

## 常见问题（FAQ）

**怎么在网页里嵌入 Android / iPhone 的实时画面？**
三种方式任选：① 在页面引入 `<script src="http://127.0.0.1:PORT/embed.js"></script>` 并写 `<phone-beam style="width:360px;height:760px"></phone-beam>`（Web Component，两行）；② 一行 `<iframe src="http://127.0.0.1:PORT/?embed=1" style="width:360px;height:760px;border:0"></iframe>`（纯画面）；③ 在 Electron / Node 里 `const session = await startPhoneBeam('android' | 'ios')`，把 `session.embed` 放进 iframe / `<webview>` 或用 `session.ws` 连接 `<phone-beam ws="…">`。三种方式共用同一条 WebSocket 与 WebCodecs 解码，画面不经过云端。

**Windows 怎么投屏 iPhone？不用 Mac 能投屏 iPhone 吗？**
可以，不需要 Mac。Windows 安装 Apple Mobile Device 服务（iTunes / Apple Devices），用数据线连接 iPhone 并「信任此电脑」，运行 `phonebeam ios` 即可。iOS 17.4+ 如未显示开发者模式，运行 `phonebeam devmode reveal` 让开关显形，再运行 `phonebeam devmode enable` 开启并重启；首次连接会自动安装 Developer Disk Image（约 1–2 分钟，保持解锁）。投屏后可鼠标反控，断流会自动重连。

**Android 手机怎么投屏到 Windows 电脑（USB 投屏）？**
手机开启「USB 调试」并授权电脑，确保 `adb` 在 `PATH` 中，运行 `phonebeam` 或 `phonebeam android`。支持多设备选择、鼠标点击 / 滑动 / 滚轮反控、音量与按键、文本输入和 PNG 截图；无需在手机上安装 App，也无需 root。

**怎么让 AI 操作手机 / 自动点手机？（AI Agent 控制 Android / iPhone 真机）**
PhoneBeam 内置可选的 AI 操控层：在独立窗口展开工具栏点 AI 按钮，或在网页里 `const ai = await el.createAI({ planner: { provider: 'openai-compatible', baseUrl, model, apiKey }, mode: 'confirm' })`，然后 `await ai.run('打开设置，进入 WLAN')`。AI 读取当前屏幕画面（以及 Android 的 UI 树，可选）规划点击 / 滑动 / 输入，经安全门与可选确认条后通过同一 `/ws` 控制真机。AI 默认关闭、不内置模型，需要自备 OpenAI 兼容接口的 Key。

**PhoneBeam 和普通投屏工具有什么区别？**
PhoneBeam 是**开源、本地运行、单文件 3.40 MiB 的 Rust 工具**，把「Android / iPhone USB 实时投屏 + 反向控制 + 网页 / Web Component / iframe / npm 嵌入 + 可选 AI Agent 操控」整合在一个二进制里；既有无边框独立窗口，也能两行嵌入任意网页或 Electron 项目；所有端点只绑定 `127.0.0.1`，无云端、无遥测，并带 iOS 断流自动重连与 AI 安全门。

**独立窗口怎么用？怎么把 PhoneBeam 嵌入自己的项目？**
直接运行 `phonebeam`（默认 `--window`）即弹出无边框独立窗口：自绘标题栏可拖动 / 双击最大化 / 四边八角缩放，右下角半圆按钮展开可拖拽工具栏，齿轮打开设置面板（置顶、记住窗口、AI 服务配置、快捷键、版本信息）。嵌入自己的项目：网页用 `<phone-beam>` 或 `?embed=1` iframe，Electron / Node 用 npm 包 `startPhoneBeam('android' | 'ios')`。

**PhoneBeam 支持哪些平台？需要 root 或越狱吗？**
支持 Android（USB 调试 + adb）与 iPhone（USB + 信任此电脑 + 开发者模式，iOS 17.4+）；都不需要 root、越狱，也不需要给 iPhone 装 App。主机目前 npm 包内置 Windows x64 二进制，macOS / Linux 可从源码构建。

**数据会经过云端吗？安全吗？**
不会。视频码流、HTTP/WebSocket 服务与浏览器解码都在本机完成，端点只绑定 `127.0.0.1`，手机通过 USB 连接。AI 功能默认关闭，只发送当前一帧给用户自己配置的模型接口或 `proxyUrl`，API Key 不写日志、不进 `/health`。

**iPhone 投屏中途锁屏或断开了，窗口会关闭吗？**
自 v0.1.14 起不会。会话已出过画面后若串流中断，窗口保持打开并显示「连接中断，正在重连…」，按 1s → 2s → 4s → 5s 封顶指数退避自动重连（无次数上限）；恢复后自动下发新 `config` 并清除提示，输入继续有效。请保持 iPhone 解锁亮屏并关闭其它占用同一设备的投屏程序。

**嵌入后画面不显示 / 黑屏怎么办？**
① iframe 必须给 `height` 或 `aspect-ratio`（默认只有 150px 高）；`<phone-beam>` 不写宽高会用 9:19.5 默认比例，但父容器 `height:0`、`overflow:hidden` 或 `display:none` 仍会裁剪。② 打包脚本 / `<script type="module">` / 宿主自托管 `embed.js` 时请显式写 `ws="ws://127.0.0.1:PORT/ws"`。③ 宿主 CSP 的 `connect-src` 需允许 `ws://127.0.0.1:PORT`（用 `createAI` 还需 `script-src` 允许 `/ai.js`）。更多见 [examples/host-integration](examples/host-integration/README.md)。

**帧率为什么静止时显示 0 或约 20 fps？**
Android 只在画面变化时发送新帧，静止时为 0 帧；iOS 静止时约 20 fps 是系统待机刷新节拍；滑动或播放视频时会升到约 50–60 fps，并非卡顿。

**支持无线（Wi‑Fi）投屏或公网远程访问吗？**
不支持。PhoneBeam 只走 USB 数据线，所有服务只监听 `127.0.0.1`，不提供无线投屏、公网暴露或云端中继。

**AI 操控需要自己准备模型吗？默认开启吗？**
需要。PhoneBeam 不内置模型权重或厂商 SDK，AI 功能默认关闭；在独立窗口「AI 服务配置」里填写任意 OpenAI 兼容接口（OpenAI / DeepSeek / OpenRouter / Ollama / LM Studio / vLLM 等）的 `baseUrl`、`model`、`apiKey`，或通过 `el.createAI(config)` 传入。未配置时零网络请求、零额外开销。

**在 macOS / Linux 上能用吗？浏览器有什么要求？**
npm 包目前只内置 Windows x64 二进制；macOS / Linux 可从源码 `cargo build --release` 后放入 `PATH` 或设置 `PHONEBEAM_EXE`。浏览器端需要支持 WebCodecs 的 Chromium 内核浏览器（Chrome / Edge 90+）；独立窗口使用系统 WebView2（不可用时回落 Chrome `--app`，再回落默认浏览器标签页）。

## 许可证与致谢

- 本项目采用 **GPL-3.0-only**（见 [LICENSE](LICENSE)），因为 `vendor/` 中包含 GPL-3.0-only 的第三方协议实现（原许可证见 `vendor/` 内许可证文件）。
- Android 端集成了第三方设备端采集组件（Apache-2.0；许可证与校验文件保存在 `resources/third_party/` 内原始目录中）。
- iOS CoreDevice 协议基于 `idevice` crate 与本地 `vendor/` 中的协议实现。

欢迎 Issue / PR；如果你基于 PhoneBeam 做了酷东西，欢迎在 Discussions 里分享。