/* phone-beam embed — drop-in <phone-beam> Web Component (no dependencies).
 *
 *   <script src="http://127.0.0.1:PORT/embed.js"></script>
 *   <phone-beam style="width:360px;height:760px"></phone-beam>
 *
 * Without a `ws` attribute the element connects to ws://<host-of-embed.js>/ws.
 * Public API on the element: .status, .send(obj), .key(name), .tap(x,y),
 * .swipe(...), .text(str), .keyframe(), .snapshot(opts), .longPress(x,y,dur),
 * .scroll(x,y,dx,dy), .createAI(config); events: ready, stats, error, ended.
 *
 * AI engine (/ai.js) is only loaded lazily by createAI(); the base script
 * issues no AI network request and renders no AI UI until then.
 */
(() => {
  if (customElements.get('phone-beam')) return;
  // `document.currentScript` is null for `<script type="module">` and bundled imports.
  // Fall back to a script tag / resource entry so module-hosted embeds still find the server.
  function findEmbedScript() {
    if (document.currentScript && document.currentScript.src) return document.currentScript;
    const scripts = Array.from(document.scripts || []);
    for (let i = scripts.length - 1; i >= 0; i--) {
      const s = scripts[i];
      if (s.src && /\/embed\.js(?:[?#].*)?$/i.test(s.src)) return s;
    }
    try {
      const entries = performance.getEntriesByType('resource');
      for (let i = entries.length - 1; i >= 0; i--) {
        const name = entries[i].name || '';
        if (/\/embed\.js(?:[?#].*)?$/i.test(name)) return { src: name, dataset: {} };
      }
    } catch (_) {}
    return null;
  }
  const SCRIPT = findEmbedScript();
  const SCRIPT_SRC = SCRIPT && SCRIPT.src ? SCRIPT.src : null;
  const SCRIPT_WS = SCRIPT && SCRIPT.dataset && SCRIPT.dataset.ws ? SCRIPT.dataset.ws : null;
  const DEFAULT_WS = SCRIPT_SRC
    ? SCRIPT_SRC.replace(/^http/i, 'ws').replace(/\/embed\.js(\?.*)?$/i, '/ws')
    : null;

  const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));
  const JPEG_BUDGET = 1.5 * 1024 * 1024; // hard per-frame byte cap

  // Derive the HTTP origin that serves this embed.js (used by createAI / /ai.js).
  function scriptOrigin(src) {
    if (!src) return null;
    try { return new URL(src).origin; } catch (_) { return null; }
  }
  function originFromWs(wsUrl) {
    if (!wsUrl) return null;
    try {
      const u = new URL(wsUrl, location.href);
      return (u.protocol === 'wss:' ? 'https://' : 'http://') + u.host;
    } catch (_) { return null; }
  }
  const SERVER_ORIGIN = scriptOrigin(SCRIPT_SRC);

  const CSS = `
    :host{display:block;position:relative;background:#000;overflow:hidden;contain:layout paint;min-height:80px;
          width:min(100%,420px);max-width:100%;max-height:100vh;aspect-ratio:9/19.5}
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
      this.ctx = this.canvas.getContext('2d', { alpha: false, desynchronized: true });
      this.ov = root.querySelector('.ov');
      this.state = {
        ws: null, decoder: null, config: null, rotation: 0, state: 'connecting', ready: false,
        frames: 0, decoded: 0, fps: 0, recvFps: 0, idle: true, intervalMs: 0, jitterMs: 0, error: null, lastFrameAt: 0,
        seq: 0, frameGeneration: 0, manualInputSeq: 0,
      };
      this._needKey = true; this._lastTs = 0; this._decFps = 0; this._recvFps = 0;
      this._prevFrameAt = 0; this._gapSum = 0; this._gapSq = 0; this._gapN = 0;
      this._ptr = null; this._retry = null; this._aiModule = null; this._ai = null;
      this._connectFails = 0;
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
        const st = this.state;
        st.fps = this._decFps;
        st.recvFps = this._recvFps;
        st.idle = st.fps < 28;
        if (this._gapN) {
          const mean = this._gapSum / this._gapN;
          st.intervalMs = Math.round(mean * 10) / 10;
          st.jitterMs = Math.round(Math.sqrt(Math.max(0, this._gapSq / this._gapN - mean * mean)) * 10) / 10;
        } else if (st.idle) {
          st.intervalMs = 0; st.jitterMs = 0;
        }
        this._gapSum = 0; this._gapSq = 0; this._gapN = 0;
        this._decFps = 0; this._recvFps = 0;
        this.dispatchEvent(new CustomEvent('stats', { detail: { fps: st.fps, idle: st.idle, decoded: st.decoded, intervalMs: st.intervalMs, jitterMs: st.jitterMs } }));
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
    get wsUrl() {
      const explicit = this.getAttribute('ws') || SCRIPT_WS
        || (typeof globalThis.PHONEBEAM_WS === 'string' && globalThis.PHONEBEAM_WS) || null;
      return explicit || DEFAULT_WS;
    }
    _serverOrigin() {
      const explicit = this.getAttribute('ws') || SCRIPT_WS
        || (typeof globalThis.PHONEBEAM_WS === 'string' && globalThis.PHONEBEAM_WS) || null;
      return (explicit && originFromWs(explicit)) || SERVER_ORIGIN;
    }
    send(obj) {
      this._notifyManualInput();
      const ws = this.state.ws;
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
    }
    _notifyManualInput() {
      this.state.manualInputSeq++;
      if (this._ai && typeof this._ai.markManualInput === 'function') {
        try { this._ai.markManualInput(); } catch (_) {}
      }
    }
    key(name) { this.send({ type: 'key', name }); }
    tap(x, y) { this.send({ type: 'tap', x, y }); }
    swipe(x1, y1, x2, y2, duration_ms = 220) { this.send({ type: 'swipe', x1, y1, x2, y2, duration_ms }); }
    text(text) { this.send({ type: 'text', text }); }
    keyframe() { this.send({ type: 'keyframe' }); }

    /**
     * Long press at a display-normalized coordinate (0..1).
     * @param {number} x display-normalized x 0..1
     * @param {number} y display-normalized y 0..1
     * @param {number} [durationMs] clamped to [300, 3000]
     */
    longPress(x, y, durationMs = 650) {
      this.send({
        type: 'long_press',
        x: clamp01(x),
        y: clamp01(y),
        duration_ms: clamp(Math.round(durationMs), 300, 3000),
      });
    }

    /**
     * Scroll gesture at a display-normalized coordinate.
     * @param {number} x display-normalized x 0..1
     * @param {number} y display-normalized y 0..1
     * @param {number} [dx] horizontal delta
     * @param {number} [dy] vertical delta
     */
    scroll(x, y, dx = 0, dy = 0) {
      this.send({ type: 'scroll', x, y, dx, dy });
    }

    /**
     * Capture the current frame in display orientation (rotation already applied).
     * @param {{maxEdge?:number, quality?:number, gray?:boolean}} [opts]
     * @returns {Promise<{dataUrl:string,width:number,height:number,rotation:number,seq:number,gray:Uint8Array|null}>}
     */
    async snapshot(opts = {}) {
      const st = this.state;
      const cv = this.canvas;
      if (!st.ready || cv.width <= 1 || cv.height <= 1) throw new Error('no frame');

      const maxEdge = clamp(Math.round(opts.maxEdge ?? 1024), 1, 2048);
      const rot = ((st.rotation % 360) + 360) % 360;
      const swap = rot === 90 || rot === 270;
      const srcW = cv.width, srcH = cv.height;
      const dispW = swap ? srcH : srcW;
      const dispH = swap ? srcW : srcH;
      const scale = Math.min(1, maxEdge / Math.max(dispW, dispH));
      const outW = Math.max(1, Math.round(dispW * scale));
      const outH = Math.max(1, Math.round(dispH * scale));

      const out = document.createElement('canvas');
      out.width = outW; out.height = outH;
      const octx = out.getContext('2d', { alpha: false });
      this._drawDisplay(octx, cv, rot, outW, outH);

      // JPEG quality ladder: stay under the 1.5MB hard budget, lowering quality on overflow.
      let quality = clamp(Number(opts.quality ?? 0.72), 0.1, 1);
      const ladder = [0.72, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1];
      let dataUrl = out.toDataURL('image/jpeg', quality);
      let bytes = Math.ceil(dataUrl.length * 3 / 4);
      if (bytes > JPEG_BUDGET) {
        for (const q of ladder) {
          if (q >= quality) continue;
          quality = q;
          dataUrl = out.toDataURL('image/jpeg', quality);
          bytes = Math.ceil(dataUrl.length * 3 / 4);
          if (bytes <= JPEG_BUDGET) break;
        }
      }

      let gray = null, grayWidth = null, grayHeight = null, ticket = null;
      if (opts.gray) {
        // Same grabThumb path as getLatestFrame => static-screen fingerprints are identical.
        const g = this._grabThumb(0);
        if (g) { gray = g.gray; grayWidth = g.width; grayHeight = g.height; }
        ticket = this._grabThumb(0.05);
      }

      return {
        dataUrl, width: outW, height: outH, rotation: rot, seq: st.seq,
        gray, grayWidth, grayHeight, ticket,
        timestamp: performance.now(), frameGeneration: st.frameGeneration,
      };
    }

    /**
     * Lazily load the server's /ai.js module and build the AI controller for
     * this element. The module is cached after the first successful load.
     * @param {object} config PhoneBeamAI configuration (see PhoneBeamAIConfig)
     * @returns {Promise<PhoneBeamAI>}
     */
    async createAI(config) {
      if (!this._aiModule) {
        const origin = this._serverOrigin();
        if (!origin) throw new Error('cannot derive server origin for /ai.js; add ws="ws://127.0.0.1:PORT/ws" to <phone-beam>');
        this._aiModule = await import(origin + '/ai.js');
      }
      const host = this._makeHost();
      if (config && typeof config.onConfirm === 'function') {
        host.requestConfirm = (summary, cmd, ctx) => config.onConfirm(summary, cmd, ctx);
      }
      const ai = await this._aiModule.createPhoneBeamAI(host, config);
      this._ai = ai;
      return ai;
    }

    // ---- stream -----------------------------------------------------------------------
    _setOverlay(text) {
      if (text) { this.ov.textContent = text; this.ov.hidden = false; } else this.ov.hidden = true;
    }

    _close() {
      const st = this.state;
      st.frameGeneration++;
      if (st.ws) { try { st.ws.onclose = null; st.ws.close(); } catch (_) {} st.ws = null; }
      if (st.decoder) { try { st.decoder.close(); } catch (_) {} st.decoder = null; }
      st.ready = false;
    }

    _connect() {
      const url = this.wsUrl;
      if (!url) { this._setOverlay('缺少 ws 地址'); return; }
      let ws;
      try {
        ws = new WebSocket(url);
      } catch (e) {
        const detail = 'websocket blocked: ' + (e && e.message ? e.message : String(e));
        this.state.state = 'error';
        this.state.error = detail;
        this._setOverlay('无法建立 WebSocket 连接：' + url
          + '\n请检查宿主页面 CSP 的 connect-src 是否允许 ' + this._serverOrigin());
        this.dispatchEvent(new CustomEvent('error', { detail }));
        return;
      }
      ws.binaryType = 'arraybuffer';
      this.state.ws = ws;
      this.state.state = 'connecting';
      let opened = false;
      let reported = false;
      const explicit = this.getAttribute('ws') || SCRIPT_WS
        || (typeof globalThis.PHONEBEAM_WS === 'string' && globalThis.PHONEBEAM_WS) || null;
      const origin = this._serverOrigin();
      const failHint = () => '无法连接 ' + url
        + '\n请确认 PhoneBeam 已运行，并检查宿主页面 CSP 的 connect-src 是否允许 ' + origin
        + (explicit ? '' : '\n若 embed.js 由宿主项目托管或打包，请给 <phone-beam> 设置 ws="ws://127.0.0.1:PORT/ws"');
      const reportFail = (detail) => {
        if (reported) return;
        reported = true;
        this.state.error = detail;
        this.dispatchEvent(new CustomEvent('error', { detail }));
      };
      ws.onopen = () => {
        opened = true;
        this._connectFails = 0;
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
        this.state.frameGeneration++;
        if (this._ai && typeof this._ai.rotateEpoch === 'function') {
          try { this._ai.rotateEpoch('reconnect'); } catch (_) {}
        }
        this.state.state = 'connecting';
        if (!this.state.ready) {
          this._connectFails++;
          this._setOverlay(opened ? '连接断开，正在重连…' : failHint());
          if (!opened) reportFail('websocket connection failed: ' + url);
        }
        this._retry = setTimeout(() => this._connect(), 1000);
      };
      // Chrome may only fire `error` (no `close`) when CSP connect-src blocks a WebSocket.
      ws.onerror = () => {
        if (this.state.ws !== ws || opened || this.state.ready) return;
        this._connectFails++;
        this._setOverlay(failHint());
        reportFail('websocket connection failed: ' + url);
      };
    }

    _json(text) {
      let msg;
      try { msg = JSON.parse(text); } catch (_) { return; }
      const st = this.state;
      switch (msg.type) {
        case 'config':
          st.config = msg;
          st.rotation = ((msg.rotation || 0) % 360 + 360) % 360;
          st.frameGeneration++;
          st.error = null;
          st.state = 'streaming';
          this._configure(msg);
          this._layout();
          this._setOverlay(''); // clears the reconnect notice / "连接中…" placeholder
          this.dispatchEvent(new CustomEvent('ready', { detail: msg }));
          break;
        case 'size':
          if (st.config) {
            if (st.config.width !== msg.width || st.config.height !== msg.height) st.frameGeneration++;
            st.config.width = msg.width; st.config.height = msg.height; this._layout();
          }
          break;
        case 'rotation': {
          const nr = ((msg.degrees || 0) % 360 + 360) % 360;
          if (nr !== st.rotation) st.frameGeneration++;
          st.rotation = nr;
          this._layout();
          break;
        }
        case 'status':
          if (msg.state) st.state = msg.state;
          // Lightweight notice while the backend retries the device stream; a fresh config clears it.
          if (msg.state === 'reconnecting') this._setOverlay('连接中断，正在重连…\n' + (msg.detail || ''));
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
        st.seq++;
        const now = performance.now();
        if (this._prevFrameAt) {
          const gap = now - this._prevFrameAt;
          if (gap > 0 && gap < 1000) { this._gapSum += gap; this._gapSq += gap * gap; this._gapN++; }
        }
        this._prevFrameAt = now;
        st.lastFrameAt = now;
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

    // ---- host adapter helpers ---------------------------------------------------------
    // Rotate the frame-oriented canvas onto a display-oriented destination, matching
    // src/web/ai/frame.js geometry: translate to center, rotate by rotation, draw
    // centered on the source.
    _drawDisplay(octx, src, rotation, dstW, dstH) {
      octx.fillStyle = '#000';
      octx.fillRect(0, 0, dstW, dstH);
      octx.save();
      octx.translate(dstW / 2, dstH / 2);
      octx.rotate((rotation * Math.PI) / 180);
      // Scale the full-resolution source canvas into the snapshot canvas.
      const swap = ((rotation % 360) + 360) % 360 === 90 || ((rotation % 360) + 360) % 360 === 270;
      const dispW = swap ? src.height : src.width;
      const dispH = swap ? src.width : src.height;
      const scale = Math.min(dstW / dispW, dstH / dispH);
      octx.scale(scale, scale);
      octx.drawImage(src, -src.width / 2, -src.height / 2);
      octx.restore();
    }

    // 96px longest-edge grayscale thumbnail from a display-oriented canvas.
    _extractGrayThumb(source, srcW, srcH) {
      const longEdge = 96;
      const s = Math.min(1, longEdge / Math.max(srcW, srcH));
      const tw = Math.max(1, Math.round(srcW * s));
      const th = Math.max(1, Math.round(srcH * s));
      const thumb = document.createElement('canvas');
      thumb.width = tw; thumb.height = th;
      const tctx = thumb.getContext('2d', { alpha: false });
      tctx.drawImage(source, 0, 0, tw, th);
      let data;
      try { data = tctx.getImageData(0, 0, tw, th).data; } catch (_) { return null; }
      const gray = new Uint8Array((tw * th));
      for (let i = 0; i < gray.length; i++) {
        gray[i] = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
      }
      return { gray, width: tw, height: th };
    }

    // Lightweight display-oriented thumbnail of the current canvas; ignoreTop crops
    // the status bar for frame tickets. Used by getLatestFrame without JPEG encode.
    _grabThumb(ignoreTop) {
      const st = this.state;
      const cv = this.canvas;
      if (!st.ready || cv.width <= 1 || cv.height <= 1) return null;
      const rot = ((st.rotation % 360) + 360) % 360;
      const swap = rot === 90 || rot === 270;
      const dispW = swap ? cv.height : cv.width;
      const dispH = swap ? cv.width : cv.height;
      const s = Math.min(1, 96 / Math.max(dispW, dispH));
      const tw = Math.max(1, Math.round(dispW * s));
      const th = Math.max(1, Math.round(dispH * s));
      const full = document.createElement('canvas');
      full.width = tw; full.height = th;
      const fctx = full.getContext('2d', { alpha: false });
      this._drawDisplay(fctx, cv, rot, tw, th);
      const top = Math.min(th - 1, Math.max(0, Math.floor((ignoreTop || 0) * th)));
      const ch = Math.max(1, th - top);
      let src = full;
      if (top > 0) {
        src = document.createElement('canvas');
        src.width = tw; src.height = ch;
        src.getContext('2d').drawImage(full, 0, -top);
      }
      let data;
      try { data = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, tw, ch).data; }
      catch (_) { return null; }
      const gray = new Uint8Array(tw * ch);
      for (let i = 0; i < gray.length; i++) {
        gray[i] = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
      }
      full.width = 1; full.height = 1;
      if (src !== full) { src.width = 1; src.height = 1; }
      return { gray, width: tw, height: ch };
    }

    // Build the host interface consumed by the AI engine (contract §4.1).
    _makeHost() {
      const st = this.state;
      const cv = this.canvas;
      const self = this;
      const origin = this._serverOrigin();
      return {
        getDeviceState() {
          const cfg = st.config || {};
          return {
            platform: cfg.platform || '',
            state: st.state,
            ready: st.ready,
            wsOpen: !!(st.ws && st.ws.readyState === 1),
            rotation: st.rotation,
            width: cv.width,
            height: cv.height,
            deviceName: cfg.device || cfg.deviceName || '',
            hasFrame: st.ready && cv.width > 1 && cv.height > 1,
            gestures: cfg.gestures || undefined,
          };
        },
        getFrameSeq() { return st.seq; },
        getFrameGeneration() { return st.frameGeneration; },
        getLatestFrame() {
          const t = self._grabThumb(0);
          if (!t) return null;
          return {
            seq: st.seq, timestamp: performance.now(), width: t.width, height: t.height,
            gray: t.gray, frameGeneration: st.frameGeneration,
          };
        },
        async capture(opts = {}) {
          const snap = await self.snapshot({ ...opts, gray: true });
          return snap;
        },
        sendControl(msg) {
          const ws = st.ws;
          const ok = !!(ws && ws.readyState === 1);
          if (ok) { try { ws.send(JSON.stringify(msg)); } catch (_) { return false; } }
          return ok;
        },
        async fetchUiTree() {
          if (!origin) return null;
          try {
            const res = await fetch(origin + '/ui-tree');
            if (res.status === 204 || !res.ok) return null;
            return await res.text();
          } catch (_) { return null; }
        },
        fetch: (url, opts) => {
          const u = /^https?:/i.test(String(url)) || !origin ? url : origin + url;
          const fx = globalThis['fetch'];
          return fx.call(globalThis, u, opts);
        },
      };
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