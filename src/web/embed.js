/* phone-beam embed — drop-in <phone-beam> Web Component (no dependencies).
 *
 *   <script src="http://127.0.0.1:PORT/embed.js"></script>
 *   <phone-beam style="width:360px;height:760px"></phone-beam>
 *
 * Without a `ws` attribute the element connects to ws://<host-of-embed.js>/ws.
 * Public API on the element: .status, .send(obj), .key(name), .tap(x,y),
 * .swipe(...), .text(str), .keyframe(); events: ready, stats, error, ended.
 */
(() => {
  if (customElements.get('phone-beam')) return;
  const SCRIPT = document.currentScript;
  const DEFAULT_WS = SCRIPT && SCRIPT.src
    ? SCRIPT.src.replace(/^http/i, 'ws').replace(/\/embed\.js(\?.*)?$/i, '/ws')
    : null;

  const CSS = `
    :host{display:block;position:relative;background:#000;overflow:hidden;contain:strict;min-height:80px}
    .box{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
    canvas{display:block;background:#000;touch-action:none;user-select:none;-webkit-user-select:none;outline:none}
    .ov{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;
        padding:16px;color:#8b98a5;background:rgba(0,0,0,.55);font:13px system-ui,sans-serif;white-space:pre-wrap;pointer-events:none}
    .ov[hidden]{display:none}`;

  class PhoneBeam extends HTMLElement {
    static get observedAttributes() { return ['ws']; }
    constructor() {
      super();
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>${CSS}</style><div class="box"><canvas width="16" height="9"></canvas></div><div class="ov">连接中…</div>`;
      this.canvas = root.querySelector('canvas');
      this.ctx = this.canvas.getContext('2d', { alpha: false });
      this.ov = root.querySelector('.ov');
      this.state = {
        ws: null, decoder: null, config: null, rotation: 0, state: 'connecting', ready: false,
        frames: 0, decoded: 0, fps: 0, recvFps: 0, idle: true, error: null, lastFrameAt: 0,
      };
      this._needKey = true; this._lastTs = 0; this._decFps = 0; this._recvFps = 0;
      this._ptr = null; this._retry = null;
      this._onFrame = (f) => this._videoFrame(f);

      const cv = this.canvas;
      cv.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        try { cv.setPointerCapture(e.pointerId); } catch (_) {}
        this._ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
      });
      cv.addEventListener('pointerup', (e) => {
        const p = this._ptr;
        if (!p || p.id !== e.pointerId) return;
        const p0 = this._toNorm(p.x, p.y), p1 = this._toNorm(e.clientX, e.clientY);
        const dt = Math.round(performance.now() - p.t);
        const dist = Math.hypot(e.clientX - p.x, e.clientY - p.y);
        this._ptr = null;
        if (dist < 8 && dt < 600) this.send({ type: 'tap', x: p1.x, y: p1.y });
        else this.send({ type: 'swipe', x1: p0.x, y1: p0.y, x2: p1.x, y2: p1.y, duration_ms: Math.min(1500, Math.max(80, dt)) });
      });
      cv.addEventListener('pointercancel', () => { this._ptr = null; });
      cv.addEventListener('wheel', (e) => {
        e.preventDefault();
        const p = this._toNorm(e.clientX, e.clientY);
        this.send({ type: 'scroll', x: p.x, y: p.y, dx: 0, dy: e.deltaY > 0 ? -1 : 1 });
      }, { passive: false });
      cv.addEventListener('contextmenu', (e) => { e.preventDefault(); this.key('back'); });
    }

    connectedCallback() {
      this._ro = new ResizeObserver(() => this._layout());
      this._ro.observe(this);
      this._timer = setInterval(() => {
        this.state.fps = this._decFps;
        this.state.recvFps = this._recvFps;
        this.state.idle = this.state.fps < 28;
        this._decFps = 0; this._recvFps = 0;
        this.dispatchEvent(new CustomEvent('stats', { detail: { fps: this.state.fps, idle: this.state.idle, decoded: this.state.decoded } }));
      }, 1000);
      this._connect();
    }

    disconnectedCallback() {
      clearInterval(this._timer);
      if (this._ro) this._ro.disconnect();
      if (this._retry) clearTimeout(this._retry);
      this._close();
    }

    attributeChangedCallback(name, old, val) {
      if (name === 'ws' && old !== val && this.isConnected) { this._retry = null; this._close(); this._connect(); }
    }

    // ---- public API -------------------------------------------------------------------
    get status() { return this.state; }
    get wsUrl() { return this.getAttribute('ws') || DEFAULT_WS; }
    send(obj) {
      const ws = this.state.ws;
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
    }
    key(name) { this.send({ type: 'key', name }); }
    tap(x, y) { this.send({ type: 'tap', x, y }); }
    swipe(x1, y1, x2, y2, duration_ms = 220) { this.send({ type: 'swipe', x1, y1, x2, y2, duration_ms }); }
    text(text) { this.send({ type: 'text', text }); }
    keyframe() { this.send({ type: 'keyframe' }); }

    // ---- stream -----------------------------------------------------------------------
    _setOverlay(text) {
      if (text) { this.ov.textContent = text; this.ov.hidden = false; } else this.ov.hidden = true;
    }

    _close() {
      const st = this.state;
      if (st.ws) { try { st.ws.onclose = null; st.ws.close(); } catch (_) {} st.ws = null; }
      if (st.decoder) { try { st.decoder.close(); } catch (_) {} st.decoder = null; }
      st.ready = false;
    }

    _connect() {
      const url = this.wsUrl;
      if (!url) { this._setOverlay('缺少 ws 地址'); return; }
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      this.state.ws = ws;
      this.state.state = 'connecting';
      ws.onopen = () => {
        if (!this.state.ready) this.state.state = 'connected';
        try { ws.send('{"type":"keyframe"}'); } catch (_) {}
      };
      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') this._json(ev.data);
        else if (ev.data instanceof ArrayBuffer) this._binary(ev.data);
      };
      ws.onclose = () => {
        if (this.state.ws !== ws) return;
        this.state.ws = null;
        this.state.state = 'connecting';
        if (!this.state.ready) this._setOverlay('连接断开，正在重连…');
        this._retry = setTimeout(() => this._connect(), 1000);
      };
      ws.onerror = () => {};
    }

    _json(text) {
      let msg;
      try { msg = JSON.parse(text); } catch (_) { return; }
      const st = this.state;
      switch (msg.type) {
        case 'config':
          st.config = msg;
          st.rotation = ((msg.rotation || 0) % 360 + 360) % 360;
          st.error = null;
          st.state = 'streaming';
          this._configure(msg);
          this._layout();
          this.dispatchEvent(new CustomEvent('ready', { detail: msg }));
          break;
        case 'size':
          if (st.config) { st.config.width = msg.width; st.config.height = msg.height; this._layout(); }
          break;
        case 'rotation':
          st.rotation = ((msg.degrees || 0) % 360 + 360) % 360;
          this._layout();
          break;
        case 'status':
          if (msg.state) st.state = msg.state;
          break;
        case 'error':
          st.error = msg.message;
          st.state = 'error';
          this.dispatchEvent(new CustomEvent('error', { detail: msg.message }));
          if (!st.ready) this._setOverlay('错误：' + msg.message);
          break;
        case 'ended':
          st.state = 'ended';
          this._setOverlay('会话已结束' + (msg.reason ? '：' + msg.reason : ''));
          this.dispatchEvent(new CustomEvent('ended', { detail: msg.reason || '' }));
          break;
      }
    }

    _configure(cfg) {
      const st = this.state;
      try {
        const bin = atob(cfg.description);
        const description = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) description[i] = bin.charCodeAt(i);
        const options = { codec: cfg.codec, description, optimizeForLatency: true };
        if (cfg.width) options.codedWidth = cfg.width;
        if (cfg.height) options.codedHeight = cfg.height;
        if (st.decoder && st.decoder.state === 'configured') {
          st.decoder.configure(options);
        } else {
          if (st.decoder) { try { st.decoder.close(); } catch (_) {} }
          const dec = new VideoDecoder({
            output: this._onFrame,
            error: (e) => {
              st.error = 'decoder: ' + (e && e.message ? e.message : String(e));
              st.state = 'error';
              this._setOverlay('解码错误：' + st.error);
              this.dispatchEvent(new CustomEvent('error', { detail: st.error }));
            },
          });
          dec.configure(options);
          st.decoder = dec;
        }
        this._needKey = true;
        this._lastTs = 0;
      } catch (e) {
        st.error = 'configure: ' + (e && e.message ? e.message : String(e));
        st.state = 'error';
        this._setOverlay('解码器配置失败：' + st.error);
        this.dispatchEvent(new CustomEvent('error', { detail: st.error }));
      }
    }

    _videoFrame(frame) {
      try {
        const st = this.state;
        const w = frame.displayWidth || frame.codedWidth;
        const h = frame.displayHeight || frame.codedHeight;
        const cv = this.canvas;
        let resized = false;
        if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; resized = true; }
        this.ctx.drawImage(frame, 0, 0);
        st.decoded++; this._decFps++;
        st.lastFrameAt = performance.now();
        if (!st.ready) { st.ready = true; this._setOverlay(''); }
        if (resized) this._layout();
      } finally {
        frame.close();
      }
    }

    _binary(buf) {
      const st = this.state;
      const dv = new DataView(buf);
      if (dv.getUint8(0) !== 1) return;
      const key = dv.getUint8(1) === 1;
      const pts = Number(dv.getBigUint64(2, false));
      st.frames++; this._recvFps++;
      if (!st.decoder || st.decoder.state !== 'configured') return;
      if (this._needKey && !key) return;
      if (key) this._needKey = false;
      let ts = pts;
      if (ts <= this._lastTs) ts = this._lastTs + 1;
      this._lastTs = ts;
      try {
        st.decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: ts, data: new Uint8Array(buf, 10) }));
      } catch (e) {
        st.error = 'decode: ' + (e && e.message ? e.message : String(e));
      }
    }

    // ---- layout / input ---------------------------------------------------------------
    _layout() {
      const cv = this.canvas;
      const W = this.clientWidth, H = this.clientHeight;
      if (!W || !H || !cv.width || !cv.height) return;
      const rot = this.state.rotation % 180 !== 0;
      const dw = rot ? cv.height : cv.width;
      const dh = rot ? cv.width : cv.height;
      const scale = Math.min(W / dw, H / dh);
      cv.style.width = Math.max(1, Math.round(cv.width * scale)) + 'px';
      cv.style.height = Math.max(1, Math.round(cv.height * scale)) + 'px';
      cv.style.transform = rot || this.state.rotation ? 'rotate(' + this.state.rotation + 'deg)' : '';
    }

    _toNorm(clientX, clientY) {
      const r = this.canvas.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (clientX - r.left) / (r.width || 1)));
      const y = Math.min(1, Math.max(0, (clientY - r.top) / (r.height || 1)));
      switch (this.state.rotation % 360) {
        case 90: return { x: y, y: 1 - x };
        case 180: return { x: 1 - x, y: 1 - y };
        case 270: return { x: 1 - y, y: x };
        default: return { x, y };
      }
    }
  }

  customElements.define('phone-beam', PhoneBeam);
  // Legacy alias kept so older <phone-bridge> snippets keep working (needs its own constructor).
  class PhoneBridge extends PhoneBeam {}
  if (!customElements.get('phone-bridge')) customElements.define('phone-bridge', PhoneBridge);
})();