# iOS 实时语音 / 免开发者模式路线评估（P2-D 调研）

> 日期：2026-12-17  
> 范围：仅调研，不进入本期实现；PhoneBeam 核心不新增 ESP32 / AirPlay / 蓝牙 HFP 依赖。  
> 结论：**不建议本期立项**。该路线对“免开发者模式、无需 Mac 的 stock iPhone”有真实价值，但需要额外开发板与独立固件、画面帧率低、受 AirPlay 保护内容限制，且许可证边界需要单独法务评估。

## 1. 技术路线

- 开发板（如 Seeed Studio XIAO ESP32-S3，8 MB PSRAM）插入 iPhone USB-C 口，由手机供电；板子同时充当 AirPlay 镜像接收端（“眼睛”）和 USB HID 鼠标/键盘（“手”）。
- 手机保持原厂系统、无需越狱；运行阶段不需要 Mac，但首次烧录固件/构建配套 App 需要一台 Mac + Xcode（[Espressif 开发者博客](https://developer.espressif.com/blog/2026/12/esp32-s3-usb-hid-iphone-agent/)、[项目说明摘录](https://www.uuaihub.com/blog/esp32-iphone-agent-2026)）。
- 该路线使用 AirPlay 镜像 + 向外设发送 HID，而不是 PhoneBeam 当前基于 CoreDevice 的 USB 捕获与 HID 注入；接入后属于第二套 iOS 采集/控制后端，不复用现有 `ios.rs` 会话。

## 2. 硬件成本

- 开发板公开报价约 **7 美元**（XIAO ESP32-S3 8MB PSRAM）；国内 ESP32-S3 N16R8 开发板常见约 **¥8–22**（[淘宝列表](https://mobile-phone.taobao.com/chanpin/1191104105f7877020659771f46585a09e93ada153da84fed4b4ab55dd63701f.html)）。
- iPhone 需 iOS 18+；USB-C 机型直插，Lightning 机型还需 Lightning 转 USB 相机转接头；无线使用时板子占用 Wi-Fi 热点，手机需蜂窝数据。整体物料成本低（约 ¥50–150 含转接头/线材，实际价格随采购波动）。

## 3. 免开发者模式的价值与限制

- 价值：不要求开启 iOS 开发者模式、不依赖 Mac/签名、不越狱即可操作 stock iPhone；对只做展示或消费级场景有吸引力。
- 限制：
  - AirPlay 镜像通常**不包含受保护内容**（DRM 视频、支付/密码输入等敏感界面不可见），因此不能作为完整自动化通道。
  - 已有公开说明该路线经 BLE 传图时约为 480×1040、最高约 5 fps，单步耗时数秒；不适合实时语音/快速连续操作（[Elektroda 摘要](https://www.elektroda.pl/rtvforum/topic4185313.html)）。
  - 需要额外固件版本管理、配对/重连、板子供电与占用 USB 口的运维成本。

## 4. 许可证影响

- §15.8 记录参考仓库为 **AGPL-3.0-or-later**；PhoneBeam 为 GPL-3.0-only。AGPL 与 GPLv3 代码不能直接复制进本项目而不改变整体许可证/网络分发义务，因此**不得复制其代码、提示词或固件实现**。
- 本次公开检索可见后续相关项目（`onehumanbeing/esp32-iphone-agent`）标注为 MIT，但其中 AirPlay 部分标注 GPL-3.0（[MCP Repository](https://mcprepository.com/onehumanbeing/esp32-iphone-agent)）。不同仓库/版本的许可证口径并不一致，若未来立项必须固定 commit、逐文件审阅许可证并单独隔离固件仓；在法务确认前不引入任何代码依赖。

## 5. 对单文件体积、FPS 与架构的影响

- 若只做外置固件/外部工具，**不进入 Rust 单文件二进制**：当前 exe 体积、Android/iOS 投屏 FPS 与手动操作延迟零影响。
- 若把板子协议直接并入 `phonebeam` 核心，将新增网络/AirPlay/BLE 依赖，破坏当前“单文件、零外部硬件依赖”的定位，并可能影响 release 体积与启动路径；本期不这样做。
- 与现有 CoreDevice 路径并行时，两条路径的帧率/分辨率/旋转/坐标语义不同，需要独立能力协商（`gestures` 等）和独立回归矩阵。

## 6. 若未来做实时语音 / 实时 Agent 的队列约束

1. 每次决策前排空旧消息/旧画面队列，禁止旧帧进入新一轮决策。
2. 每轮决策与最新 JPEG 按顺序绑定；画面票据/代次校验沿用 §15.1，旧帧不得驱动新动作。
3. 超时丢弃整轮会话并重新观察；不把模型语音输出当作设备输入，语音转写文本仍按不可信文本处理。
4. AirPlay 保护内容、锁屏/密码页保持硬拒绝，不因免开发者模式降低安全门要求。

## 7. 产品建议

- 本期不添加 ESP32 / AirPlay / 蓝牙 HFP 依赖，不改变单文件与 FPS 预算。
- 若产品确需“无开发者模式 stock iPhone”，先以**外部可选配件/独立固件**做原型验证，单独立项评估 DRM 界面缺失、5 fps 级速度与许可证边界，再决定是否投入。