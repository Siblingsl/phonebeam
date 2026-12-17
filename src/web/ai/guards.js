/**
 * PhoneBeam AI — P0-B repetition / loop guards (pure logic, DOM-free).
 *
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §15.2.
 *
 * Two independent guards, plus a combined {@link ActionGuards} that owns the
 * shared block budget:
 *   - {@link RepetitionGuard}: the same action signature ran again and left the
 *     screen unchanged → block the repeated action.
 *   - {@link LoopGuard}: the recent sequence ping-pongs A → B → A → B without
 *     any substantive page change → block the next action.
 *
 * The guards only intercept "send the same action again"; they do not replace
 * SafetyGate and never replay old coordinates.
 */

/** Point clustering tolerance (normalized coordinates). */
export const POINT_TOL = 0.035;
/** Swipe endpoint clustering tolerance (normalized coordinates). */
export const SWIPE_TOL = 0.05;
/** Pinch clustering tolerance (normalized coordinates). */
export const PINCH_TOL = 0.05;

export const REPEAT_MESSAGE =
  'Not done (RepeatGuard): the same action left the screen unchanged. Choose a different element, scroll/find, back, or open another page.';

export const LOOP_MESSAGE =
  'Not done (LoopGuard): A -> B -> A -> B without progress. Do not ping-pong between these two spots; inspect the screenshot/elements and choose a different route.';

const near = (a, b, tol) => Math.abs(a - b) <= tol;
const finiteNum = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * Stable non-crypto 32-bit hash (FNV-1a) for `type` text / find descriptions.
 * @param {string} text
 * @returns {string} hex string
 */
export function simpleHash(text) {
  let h = 0x811c9dc5;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

/**
 * Build a clustering-friendly action signature from a parsed command.
 *
 * @param {object} cmd parsed command (see `parseCommandLine` in commands.js; pure data)})
 * @returns {object} plain serializable signature object
 */
export function makeActionSignature(cmd) {
  if (!cmd || typeof cmd !== 'object') return { kind: 'unknown', key: 'unknown' };
  switch (cmd.type) {
    case 'tap':
    case 'long_press':
      return { kind: 'point', verb: cmd.type, x: finiteNum(cmd.x), y: finiteNum(cmd.y) };
    case 'swipe':
      return {
        kind: 'swipe',
        x1: finiteNum(cmd.x1), y1: finiteNum(cmd.y1),
        x2: finiteNum(cmd.x2), y2: finiteNum(cmd.y2),
      };
    case 'scroll':
      return { kind: 'scroll', x: finiteNum(cmd.x), y: finiteNum(cmd.y), dy: Math.sign(cmd.dy || 0) };
    case 'type':
      return { kind: 'text', hash: simpleHash(cmd.text), text: String(cmd.text ?? '') };
    case 'key':
      return { kind: 'key', name: String(cmd.name ?? '').toLowerCase() };
    case 'find_tap':
      // Once the locator resolves coordinates, the engine passes a tap-style
      // command with x/y; then it is clustered as a point action.
      if (typeof cmd.x === 'number' && typeof cmd.y === 'number') {
        return { kind: 'point', verb: 'tap', x: finiteNum(cmd.x), y: finiteNum(cmd.y) };
      }
      return { kind: 'find', hash: simpleHash(cmd.description) };
    case 'find':
      return { kind: 'find', hash: simpleHash(cmd.description) };
    case 'pinch':
      return {
        kind: 'pinch',
        cx: finiteNum(cmd.cx), cy: finiteNum(cmd.cy),
        r1: finiteNum(cmd.r1), r2: finiteNum(cmd.r2),
      };
    default:
      return { kind: 'unknown', key: String(cmd.type || 'unknown') };
  }
}

/**
 * Compare two signatures under the per-type clustering tolerances.
 * @param {object} a signature from {@link makeActionSignature}
 * @param {object} b signature from {@link makeActionSignature}
 * @returns {boolean}
 */
export function actionsSame(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'point':
      return a.verb === b.verb
        && near(a.x, b.x, POINT_TOL)
        && near(a.y, b.y, POINT_TOL);
    case 'swipe':
      return near(a.x1, b.x1, SWIPE_TOL)
        && near(a.y1, b.y1, SWIPE_TOL)
        && near(a.x2, b.x2, SWIPE_TOL)
        && near(a.y2, b.y2, SWIPE_TOL);
    case 'scroll':
      return a.dy === b.dy
        && near(a.x, b.x, POINT_TOL)
        && near(a.y, b.y, POINT_TOL);
    case 'key':
      return a.name === b.name;
    case 'text':
    case 'find':
      return a.hash === b.hash;
    case 'pinch':
      return near(a.cx, b.cx, PINCH_TOL)
        && near(a.cy, b.cy, PINCH_TOL)
        && near(a.r1, b.r1, PINCH_TOL)
        && near(a.r2, b.r2, PINCH_TOL);
    default:
      return a.key === b.key;
  }
}

// ---------------------------------------------------------------------------
// Page fingerprints (grayscale thumbnails, top status bar ignored)
// ---------------------------------------------------------------------------

function toGrayArray(data, width, height) {
  const px = width * height;
  if (data && data.length === px * 4) {
    const out = new Uint8Array(px);
    for (let i = 0; i < px; i++) {
      out[i] = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
    }
    return out;
  }
  if (data && data.length === px) return Uint8Array.from(data);
  return null;
}

/**
 * Build a grayscale thumbnail fingerprint from an RGBA or gray pixel array.
 *
 * @param {Uint8Array|ArrayLike<number>} rgbaOrGray RGBA (4 px) or gray (1 px)
 * @param {number} width source width
 * @param {number} height source height
 * @param {{maxEdge?:number, ignoreTop?:number}} [opts]
 * @returns {{gray:Uint8Array, width:number, height:number, ignoreTop:number}}
 */
export function pageFingerprint(rgbaOrGray, width, height, opts = {}) {
  const maxEdge = opts.maxEdge ?? 280;
  const ignoreTop = opts.ignoreTop ?? 0.05;
  if (!width || !height) throw new Error('pageFingerprint requires width and height');
  const gray = toGrayArray(rgbaOrGray, width, height);
  if (!gray) throw new Error('pageFingerprint data does not match width/height');

  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const tw = Math.max(1, Math.round(width * scale));
  const th = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(tw * th);
  for (let y = 0; y < th; y++) {
    const sy = Math.min(height - 1, Math.floor((y * height) / th));
    for (let x = 0; x < tw; x++) {
      const sx = Math.min(width - 1, Math.floor((x * width) / tw));
      out[y * tw + x] = gray[sy * width + sx];
    }
  }
  return { gray: out, width: tw, height: th, ignoreTop };
}

/**
 * Accept a frame object carrying either a gray thumbnail (`gray`, `width`,
 * `height`) or raw pixels (`data`/`rgba`, `width`, `height`).
 * @param {object} frame
 * @param {{maxEdge?:number, ignoreTop?:number}} [opts]
 * @returns {object|null} fingerprint or null when the frame carries no pixels
 */
export function frameFingerprint(frame, opts = {}) {
  if (!frame || typeof frame !== 'object') return null;
  if (frame.gray && frame.width && frame.height) {
    return {
      gray: frame.gray,
      width: frame.width,
      height: frame.height,
      ignoreTop: opts.ignoreTop ?? 0.05,
    };
  }
  const data = frame.data || frame.rgba;
  if (data && frame.width && frame.height) {
    return pageFingerprint(data, frame.width, frame.height, opts);
  }
  return null;
}

/**
 * Mean absolute difference between two fingerprints (0..255 scale).
 * Returns Infinity when either side is missing or sizes differ — such frames
 * are treated as a different page, never as "unchanged".
 *
 * @param {object} a fingerprint
 * @param {object} b fingerprint
 * @returns {number}
 */
export function fingerprintDistance(a, b) {
  if (!a || !b || !a.gray || !b.gray) return Infinity;
  if (a.width !== b.width || a.height !== b.height) return Infinity;
  const h = a.height;
  const ignoreTop = Math.max(a.ignoreTop ?? 0.05, b.ignoreTop ?? 0.05);
  const startRow = Math.ceil(ignoreTop * h);
  const w = a.width;
  let sum = 0;
  let count = 0;
  for (let y = startRow; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      sum += Math.abs(a.gray[i] - b.gray[i]);
      count++;
    }
  }
  return count ? sum / count : Infinity;
}

/**
 * Whether two fingerprints belong to the same page.
 * @param {object} a fingerprint
 * @param {object} b fingerprint
 * @param {number} [threshold] MAD threshold (default 4.0)
 * @returns {boolean}
 */
export function isSamePage(a, b, threshold = 4.0) {
  return fingerprintDistance(a, b) <= threshold;
}

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

/**
 * RepetitionGuard: blocks sending the same action again when the previous
 * execution left the screen unchanged.
 */
export class RepetitionGuard {
  /**
   * @param {{noChangeThreshold?:number}} [opts] MAD below which an action is
   * treated as having left the screen unchanged.
   */
  constructor(opts = {}) {
    this.noChangeThreshold = opts.noChangeThreshold ?? 2.2;
    this.history = [];
    this.blockedRepeats = 0;
  }

  /**
   * Evaluate a candidate action.
   * @param {{cmd:object, pageBefore?:object, pageAfter?:object}} arg
   * @returns {{block:boolean, reason?:'repeat', message?:string, signature:object}}
   */
  evaluate({ cmd, pageBefore, pageAfter } = {}) {
    const sig = makeActionSignature(cmd);
    const prev = this.history[this.history.length - 1];

    if (prev && actionsSame(prev.sig, sig)) {
      // The previous action must have left the screen unchanged, and the
      // current screen must still match that unchanged state.
      const prevUnchanged = prev.after
        ? fingerprintDistance(prev.before, prev.after) < this.noChangeThreshold
        : fingerprintDistance(prev.before, pageBefore) < this.noChangeThreshold;
      const stillUnchanged = prev.after
        ? fingerprintDistance(prev.after, pageBefore) < this.noChangeThreshold
        : true;
      if (prevUnchanged && stillUnchanged) {
        this.blockedRepeats += 1;
        return { block: true, reason: 'repeat', message: REPEAT_MESSAGE, signature: sig };
      }
    }

    this.history.push({ sig, before: pageBefore ?? null, after: pageAfter ?? null });
    return { block: false, signature: sig };
  }

  /** Attach the settled post-action fingerprint to the last executed action. */
  recordResult(pageAfter) {
    const last = this.history[this.history.length - 1];
    if (last) last.after = pageAfter ?? null;
  }

  /** Clear action history and block counters (stop / new run). */
  reset() {
    this.history = [];
    this.blockedRepeats = 0;
  }
}

/**
 * LoopGuard: blocks an A → B → A → B ping-pong that made no substantive
 * page progress. The same coordinates on two genuinely different pages do not
 * trigger it (fingerprint distance is large).
 */
export class LoopGuard {
  /**
   * @param {{pageChangeThreshold?:number}} [opts] MAD at/above which the page
   * counts as having substantively changed.
   */
  constructor(opts = {}) {
    this.pageChangeThreshold = opts.pageChangeThreshold ?? 6.0;
    this.history = [];
    this.blockedLoops = 0;
  }

  /**
   * Evaluate a candidate action against the recent A → B → A history.
   * @param {{cmd:object, pageBefore?:object}} arg
   * @returns {{block:boolean, reason?:'loop', message?:string, signature:object}}
   */
  evaluate({ cmd, pageBefore } = {}) {
    const sig = makeActionSignature(cmd);
    const h = this.history;

    if (h.length >= 3) {
      const [A, B, A2] = h.slice(-3);
      const pingPong = actionsSame(A.sig, A2.sig)
        && actionsSame(B.sig, sig)
        && !actionsSame(A.sig, B.sig);
      if (pingPong) {
        const progressed = A.before && pageBefore
          ? fingerprintDistance(A.before, pageBefore) >= this.pageChangeThreshold
          : true;
        if (!progressed) {
          this.blockedLoops += 1;
          return { block: true, reason: 'loop', message: LOOP_MESSAGE, signature: sig };
        }
      }
    }

    h.push({ sig, before: pageBefore ?? null });
    return { block: false, signature: sig };
  }

  /** Clear action history and block counters (stop / new run). */
  reset() {
    this.history = [];
    this.blockedLoops = 0;
  }
}

/**
 * Combined guard owned by the engine: runs repeat detection first, then loop
 * detection, tracks shared block counters and the block budget.
 */
export class ActionGuards {
  /**
   * @param {{maxBlocks?:number, noChangeThreshold?:number, pageChangeThreshold?:number}} [opts]
   */
  constructor(opts = {}) {
    this.maxBlocks = opts.maxBlocks ?? 2;
    this._repeat = new RepetitionGuard(opts);
    this._loop = new LoopGuard(opts);
    this.blockedRepeats = 0;
    this.blockedLoops = 0;
    this.limitReached = false;
    this.limitReason = null;
  }

  /**
   * Evaluate a candidate action.
   * @param {{cmd:object, pageBefore?:object, pageAfter?:object}} arg
   * @returns {{block:boolean, reason?:'repeat'|'loop', message?:string,
   *   signature:object, limitReached?:boolean, limitReason?:'repeat'|'loop'}}
   */
  evaluate({ cmd, pageBefore, pageAfter } = {}) {
    if (this.limitReached) {
      return {
        block: true,
        limitReached: true,
        limitReason: this.limitReason,
        message: this.limitReason === 'loop' ? LOOP_MESSAGE : REPEAT_MESSAGE,
      };
    }

    const repeat = this._repeat.evaluate({ cmd, pageBefore, pageAfter });
    if (repeat.block) {
      this.blockedRepeats += 1;
      return this._applyLimit(repeat, 'repeat');
    }

    const loop = this._loop.evaluate({ cmd, pageBefore });
    if (loop.block) {
      this.blockedLoops += 1;
      // Keep both sub-guard histories aligned: the blocked candidate was never
      // executed, so drop it from the repeat history as well.
      this._repeat.history.pop();
      return this._applyLimit(loop, 'loop');
    }

    return { block: false, signature: repeat.signature, limitReached: this.limitReached, limitReason: this.limitReason };
  }

  _applyLimit(result, reason) {
    const total = this.blockedRepeats + this.blockedLoops;
    if (total >= this.maxBlocks) {
      this.limitReached = true;
      this.limitReason = reason;
      return { ...result, limitReached: true, limitReason: reason };
    }
    return { ...result, limitReached: false, limitReason: null };
  }

  /** Attach the settled post-action fingerprint to the last executed action. */
  recordResult(pageAfter) {
    this._repeat.recordResult(pageAfter);
  }

  /** Clear history, counters and the block-limit state (stop / new run). */
  reset() {
    this._repeat.reset();
    this._loop.reset();
    this.blockedRepeats = 0;
    this.blockedLoops = 0;
    this.limitReached = false;
    this.limitReason = null;
  }
}
