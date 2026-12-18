# 宿主项目嵌入示例（PhoneBeam Embedded）

这是一个贴近真实管理后台的跨域宿主页面：左侧导航、右侧两张设备预览卡片，同时演示
`<phone-beam>` Web Component 与 `<iframe src=".../?embed=1">`。嵌入部分始终只有手机画面，
不含页头、底栏、侧边控制栏或 AI 面板。

## 运行示例

```powershell
# 1) 启动 PhoneBeam（端口与示例保持一致）
phonebeam android --port 18099
# 或 phonebeam ios --port 18099

# 2) 用任意静态 HTTP 服务器打开示例（不要用 file://）
npx --yes serve examples/host-integration -l 18140
# 浏览器打开 http://127.0.0.1:18140/
```

示例页面与 PhoneBeam 服务是**不同端口（不同 Origin）**，用于验证真实跨域嵌入。

## 四种接入形态（可直接复制）

### 1) `<phone-beam>` Web Component（推荐）

```html
<!-- 宿主页面给嵌入区域一个确定高度；宽高比容器 / flex 布局也可以。 -->
<div style="width:360px;height:700px">
  <script src="http://127.0.0.1:18099/embed.js"></script>
  <phone-beam ws="ws://127.0.0.1:18099/ws" style="width:100%;height:100%"></phone-beam>
</div>
```

- 组件自带默认尺寸：`width: min(100%, 420px)`、`aspect-ratio: 9 / 19.5`、`max-height: 100vh`。
  即使忘了写高度，也会按手机比例显示，而不是塌陷成 80px 细条。
- 仍建议宿主明确设置容器高度（如上面 `360px × 700px`），以便和宿主布局对齐。
- `ws` 省略时组件会尝试从 `embed.js` 的加载地址推导；但**只要 `embed.js` 被复制到宿主
  `public/assets/` 或被 Vite/Webpack 打包进 bundle，就必须写 `ws`**（脚本已经不在 PhoneBeam 服务上，
  无法推导端口）。也可以设置 `window.PHONEBEAM_WS = 'ws://127.0.0.1:18099/ws'`，或在
  `<script src=".../embed.js" data-ws="ws://127.0.0.1:18099/ws">` 上声明。

### 2) 一行 iframe（零代码，纯画面）

```html
<iframe
  src="http://127.0.0.1:18099/?embed=1"
  title="PhoneBeam"
  style="width:360px;height:700px;border:0;display:block"></iframe>
```

- 也可以响应式：`style="width:100%;aspect-ratio:9/19.5;border:0"`。
- **iframe 没有天然高度**：只写 `width:100%` 时浏览器默认高度是 150px，看起来就像只露出一条。
  必须给 `height` 或 `aspect-ratio`，或者放在有确定高度的 flex 子项里并设置 `height:100%`。
- `?embed=1` 永远是纯画面：不出现 `header` / `footer` / `#side` / `#ai-panel` / `#ai-btn` 等，
  不加载 `/ai.js`；即使同时带 `?app=1` 也不会显示控制栏。
- 画面可交互：点击/拖动=触控，滚轮=滚动，右键=返回。

### 3) 直接引入或 npm 包（Vite / React / Vue / Electron 渲染进程）

```bash
npm install phonebeam
```

```js
// 在浏览器入口文件里引入一次，注册 <phone-beam> 自定义元素
import 'phonebeam/embed.js';

// 或者用 npm 的 Node 辅助（Electron 主进程）启动会话，再把地址交给页面：
// const { startPhoneBeam } = require('phonebeam');
// const session = await startPhoneBeam('android', { port: 18099 });
// session.embed → http://127.0.0.1:18099/?embed=1
// session.ws    → ws://127.0.0.1:18099/ws
```

```jsx
// React 示例：ws 必须显式传入（打包后没有远程 embed.js 地址可推导）
export function Preview() {
  return (
    <div style={{ width: 360, height: 700 }}>
      <phone-beam ws="ws://127.0.0.1:18099/ws" style={{ width: '100%', height: '100%' }} />
    </div>
  );
}
```

- `import 'phonebeam/embed.js'` 只注册组件，不会发任何 AI 请求；只有调用
  `element.createAI(config)` 时才按需加载 `/ai.js`。
- 打包/本地拷贝场景 `createAI()` 需要的服务地址同样来自 `ws`（`ws://host/ws` → `http://host`）。
- 用 `startPhoneBeam()` 时可直接让 Electron `BrowserWindow.loadURL(session.embed)`，或在页面里
  用 iframe 指向 `session.embed`。

### 4) 宿主页面的 CSP 配置

宿主项目启用 Content-Security-Policy 时，至少放行：

```text
script-src  'self' http://127.0.0.1:18099;
connect-src 'self' ws://127.0.0.1:18099;
frame-src   http://127.0.0.1:18099;   /* 使用 iframe 时 */
```

- 漏掉 `connect-src`：WebSocket 被浏览器拦截，组件会显示
  “无法连接 ws://... 请检查宿主页面 CSP 的 connect-src …”，而不会一直停在“连接中…”。
- 漏掉 `script-src`：`embed.js` 本身不加载，页面不会出现 `<phone-beam>`。
- 宿主是 HTTPS 时，`ws://` 属于混合内容，浏览器会拦截；请让宿主走 HTTP，或通过反向代理提供 `wss://`。

## 排查清单：嵌入后画面不显示

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 只有一条 80px 黑条 / 画面极小 | 旧版组件 `contain:strict` + 无默认高度，宿主容器 auto 高度或 `height:100%` 落在 auto 父级上塌陷 | 升级到包含默认 `aspect-ratio` 的版本；宿主也给确定高度或宽高比 |
| iframe 只有 150px 高 | 浏览器 iframe 默认高度，宿主没有写 `height` | 给 iframe `height:700px` 或 `aspect-ratio:9/19.5` |
| 一直显示“缺少 ws 地址”或连接错误 | `embed.js` 被复制到宿主资源目录或被 bundler 打包，脚本地址不再指向 PhoneBeam 服务 | 元素加 `ws="ws://127.0.0.1:18099/ws"`（或 `window.PHONEBEAM_WS` / script `data-ws`） |
| `<script type="module">` 加载后无画面 | 旧版用 `document.currentScript` 推导地址，module 脚本为 null | 升级后自动查 script/resource；打包/本地拷贝仍建议显式 `ws` |
| 控制台报 CSP `connect-src` | 宿主 CSP 未允许 `ws://127.0.0.1:PORT` | 按上面第 4 节放行，或反向代理成同源 `/ws` |
| 宿主是 `https://` 时连接失败 | Mixed content 拦截 `ws://` | 宿主改 HTTP，或用 `wss://` 反代 |
| 画面区域可见但宿主全局样式影响尺寸 | 宿主 `*{height:auto}`、`flex` 子项未给高度等 | 给嵌入容器明确尺寸；Shadow DOM 内部 canvas 不受宿主全局 CSS 影响 |

## 跨域 / Origin / 自动播放说明

- **跨域脚本**：`GET /embed.js` 与 `/ai.js`、`/ai/*.js` 返回 `Access-Control-Allow-Origin: *`。
- **WS Origin**：PhoneBeam 本地 WebSocket 不限制宿主 Origin，跨端口宿主页面可直接连接
  （仅监听 `127.0.0.1`）。如果放在公网页面中，请自行在宿主侧评估是否允许访问本机端口。
- **iframe**：`?embed=1` 是纯 HTML 页面，跨域 iframe 无需 CORS；请用 `frame-src` 放行。
- **自动播放**：画面通过 WebCodecs `VideoDecoder` 解码到 `<canvas>`，没有 `<video autoplay>` 或音频，
  因此不受浏览器自动播放手势策略限制。
- **Shadow DOM**：组件样式封装在 Shadow DOM 内；宿主只需要管好 `<phone-beam>` 自身的外部尺寸。

## 验收截图

- `docs/screenshots/embed-host-1440x960.png` — 1440×960 宿主页面（Web Component + iframe 同时显示）
- `docs/screenshots/embed-host-480x900.png` — 480×900 窄容器布局（Web Component）
- `docs/screenshots/embed-host-480x900-iframe.png` — 480×900 窄容器布局（滚动到 iframe）
- `docs/screenshots/embed-iframe-pure-430x900.png` — `?embed=1&app=1` 直接打开，纯画面无任何 chrome