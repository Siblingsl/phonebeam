/**
 * PhoneBeam AI — frame math, rotation helpers, grayscale diff and FrameGate.
 *
 * Pure math here is DOM-free at import time; drawRotated only touches the
 * supplied canvas context when invoked by the host.
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §5.8; shared contract §2.4.
 */

const DEG = [0, 90, 180, 270];

/**
 * Normalize an arbitrary rotation to 0/90/180/270.
 * @param {number} deg
 * @returns {0|90|180|270}
 */
export function normRotation(deg) {
  const d = ((Number(deg) || 0) % 360 + 360) % 360;
  const idx = Math.round(d / 90) % 4;
  return DEG[idx];
}

/**
 * Display-oriented size after applying rotation.
 * @param {number} w frame width
 * @param {number} h frame height
 * @param {number} rotation
 * @returns {{width:number, height:number}}
 */
export function displaySize(w, h, rotation) {
  const r = normRotation(rotation);
  return r === 90 || r === 270
    ? { width: h, height: w }
    : { width: w, height: h };
}

/**
 * Frame-normalized → display-normalized coordinate (frame rotated clockwise
 * by `rotation` to display orientation).
 * @param {number} u frame x 0..1
 * @param {number} v frame y 0..1
 * @param {number} rotation
 * @returns {{x:number, y:number}}
 */
export function rotateFromFrame(u, v, rotation) {
  const r = normRotation(rotation);
  switch (r) {
    case 90:
      return { x: 1 - v, y: u };
    case 180:
      return { x: 1 - u, y: 1 - v };
    case 270:
      return { x: v, y: 1 - u };
    default:
      return { x: u, y: v };
  }
}

/**
 * Display-normalized → frame-normalized coordinate (mirrors Rust inv_rotate).
 * @param {number} x display x 0..1
 * @param {number} y display y 0..1
 * @param {number} rotation
 * @returns {{x:number, y:number}}
 */
export function rotateToFrame(x, y, rotation) {
  const r = normRotation(rotation);
  switch (r) {
    case 90:
      return { x: y, y: 1 - x };
    case 180:
      return { x: 1 - x, y: 1 - y };
    case 270:
      return { x: 1 - y, y: x };
    default:
      return { x, y };
  }
}

/**
 * Snapshot pixel → display-normalized coordinate. The snapshot is already in
 * display orientation, so no second rotation is applied.
 * @param {number} px
 * @param {number} py
 * @param {number} snapW
 * @param {number} snapH
 * @returns {{x:number, y:number}}
 */
export function snapshotPointToNorm(px, py, snapW, snapH) {
  const x = snapW > 0 ? px / snapW : 0;
  const y = snapH > 0 ? py / snapH : 0;
  return {
    x: Math.min(1, Math.max(0, x)),
    y: Math.min(1, Math.max(0, y)),
  };
}

/**
 * DOM helper: draw `source` rotated onto the display-oriented destination.
 * Fills a black background, centers and rotates around the destination center.
 * @param {CanvasRenderingContext2D} ctx
 * @param {{width:number, height:number}} source
 * @param {number} rotation
 * @param {number} dstW
 * @param {number} dstH
 */
export function drawRotated(ctx, source, rotation, dstW, dstH) {
  const r = normRotation(rotation);
  const srcW = source.width;
  const srcH = source.height;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, dstW, dstH);
  const swap = r === 90 || r === 270;
  const dispW = swap ? srcH : srcW;
  const dispH = swap ? srcW : srcH;
  const scale = Math.min(dstW / dispW, dstH / dispH);
  ctx.save();
  ctx.translate(dstW / 2, dstH / 2);
  ctx.rotate((r * Math.PI) / 180);
  ctx.scale(scale, scale);
  ctx.drawImage(source, -srcW / 2, -srcH / 2);
  ctx.restore();
}

/**
 * Convert an RGBA Uint8Array to grayscale Uint8Array (ITU-R 601-1).
 * @param {Uint8Array|ArrayLike<number>} rgba
 * @returns {Uint8Array}
 */
export function rgbaToGray(rgba) {
  const out = new Uint8Array(Math.floor(rgba.length / 4));
  for (let i = 0; i < out.length; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    out[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return out;
}

/**
 * Mean absolute difference between two grayscale arrays.
 * @param {Uint8Array} a
 * @param {Uint8Array} b
 * @returns {number}
 */
export function meanAbsDiff(a, b) {
  if (!a || !b) return 0;
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
  return sum / n;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * FrameGate: change detection, heartbeat passthrough and post-action wait.
 */
export class FrameGate {
  /**
   * @param {{capture: (opts:object)=>Promise<object>, now?: ()=>number, diffThreshold?:number, heartbeatMs?:number}} opts
   */
  constructor(opts) {
    if (!opts || typeof opts.capture !== 'function') {
      throw new Error('FrameGate requires a capture function');
    }
    this._capture = opts.capture;
    this._now = opts.now || (typeof performance !== 'undefined' ? performance.now.bind(performance) : Date.now);
    this._threshold = opts.diffThreshold ?? 2.0;
    this._heartbeatMs = opts.heartbeatMs ?? 2000;
    this._last = null;
    this._lastGray = null;
    this._lastSentAt = 0;
  }

  get last() {
    return this._last ? { ...this._last } : null;
  }

  get lastGray() {
    return this._lastGray;
  }

  /**
   * Capture a frame and decide whether it should be sent to the model.
   * @param {{force?:boolean, opts?:object}} [arg]
   * @returns {Promise<{sent:boolean, frame:object|null, diff:number|null, changed:boolean, heartbeat:boolean, reason:string}>}
   */
  async observe({ force = false, opts = {} } = {}) {
    const captureOpts = { maxEdge: 1024, quality: 0.72, gray: true, ...opts };
    const frame = await this._capture(captureOpts);

    const changedMeta = this._last && (
      frame.rotation !== this._last.rotation ||
      frame.width !== this._last.width ||
      frame.height !== this._last.height ||
      frame.seq < this._last.seq
    );

    let diff = null;
    if (this._lastGray && frame.gray) diff = meanAbsDiff(this._lastGray, frame.gray);
    const now = this._now();
    const first = !this._last;
    const heartbeat = !first && (now - this._lastSentAt) >= this._heartbeatMs;
    const changed = diff != null && diff >= this._threshold;

    const send = force || first || changedMeta || diff == null || changed || heartbeat;

    if (!send) {
      return { sent: false, frame: null, diff, changed: false, heartbeat: false, reason: 'unchanged' };
    }

    let reason;
    if (first) reason = 'first';
    else if (force) reason = 'force';
    else if (changedMeta) reason = 'rotation-reset';
    else if (changed) reason = 'changed';
    else reason = 'heartbeat';

    this._last = {
      seq: frame.seq,
      rotation: frame.rotation,
      width: frame.width,
      height: frame.height,
    };
    this._lastGray = frame.gray || null;
    this._lastSentAt = now;

    return { sent: true, frame, diff, changed, heartbeat, reason };
  }

  /**
   * Wait until the frame changes past the diff threshold, or timeout.
   * @param {{prevSeq?:number, timeoutMs?:number, minDiff?:number, pollMs?:number}} [arg]
   * @returns {Promise<{changed:boolean, timedOut:boolean, frame:object|null, diff:number, seq:number}>}
   */
  async waitForChange({ prevSeq, timeoutMs = 1500, minDiff = 2.0, pollMs = 40 } = {}) {
    let baselineGray = this._lastGray;
    let baselineSeq = prevSeq;

    if (!baselineGray) {
      const base = await this._capture({ maxEdge: 1024, quality: 0.72, gray: true });
      baselineGray = base.gray || null;
      baselineSeq = base.seq;
    }

    const deadline = this._now() + timeoutMs;
    let latest = null;
    let diff = 0;
    let timedOut = false;

    while (true) {
      const frame = await this._capture({ maxEdge: 1024, quality: 0.72, gray: true });
      if (baselineGray && frame.gray) diff = meanAbsDiff(baselineGray, frame.gray);
      latest = frame;

      if (frame.seq !== baselineSeq && diff >= minDiff) {
        timedOut = false;
        break;
      }
      if (this._now() >= deadline) {
        timedOut = true;
        break;
      }
      await sleep(pollMs);
    }

    return { changed: !timedOut, timedOut, frame: latest, diff, seq: latest ? latest.seq : 0 };
  }

  /**
   * Wait until consecutive frames settle (visual transition finished) or timeout.
   * @param {{timeoutMs?:number, pollMs?:number, minDiff?:number, stableCount?:number}} [arg]
   * @returns {Promise<{stable:boolean, frame:object|null, diff:number}>}
   */
  async waitForStable({ timeoutMs = 1200, pollMs = 100, minDiff = 0.6, stableCount = 2 } = {}) {
    const deadline = this._now() + timeoutMs;
    let prev = await this._capture({ maxEdge: 1024, quality: 0.72, gray: true });
    let stable = 0;
    let diff = 0;
    while (this._now() < deadline) {
      await sleep(Math.min(pollMs, Math.max(0, deadline - this._now())));
      const cur = await this._capture({ maxEdge: 1024, quality: 0.72, gray: true });
      if (prev && cur && prev.gray && cur.gray) diff = meanAbsDiff(prev.gray, cur.gray);
      else diff = 0;
      prev = cur;
      if (diff < minDiff) {
        stable += 1;
        if (stable >= stableCount) return { stable: true, frame: cur, diff };
      } else {
        stable = 0;
      }
    }
    return { stable: false, frame: prev, diff };
  }

  /** Clear the baseline state. */
  reset() {
    this._last = null;
    this._lastGray = null;
    this._lastSentAt = 0;
  }
}
