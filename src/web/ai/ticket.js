/**
 * PhoneBeam AI — frame tickets, control epochs, generation freshness and
 * change detection (docs/AI_CONTROL_DEVELOPMENT.md §15.1 P0-A).
 *
 * Pure logic, DOM-free at import time; runs in both browser and Node ESM.
 *
 * A FrameTicket is a single-use snapshot of the screen at planning time.
 * Before a control action is dispatched, the ticket is validated against the
 * current frame: control epoch, frame generation, size, black-frame, grayscale
 * thumbnail MAD (top 5% status bar excluded) and age. An expired ticket may be
 * refreshed by the engine only when `refreshUnchanged` is set, every other
 * check passes and MAD proves the fresh frame is unchanged; it is still spent
 * and never replayed.
 *
 * Integration notes for frame.js / engine.js:
 *   - Call `manager.setCurrentFrame(frame)` on every fresh decoded frame;
 *     `frame` may carry `{data: Uint8Array|Uint8ClampedArray (RGBA), width, height}`
 *     or `{gray: Uint8Array, width, height}`.
 *   - `manager.issue(snapshot)` produces the ticket attached to the action.
 *   - `manager.validateAndConsume(ticket, ctx)` returns `{ok, reason, ticket, mad}`;
 *     on rejection the ticket is already spent and must never be retried.
 *   - Wire host events: stop / double-Esc / disconnect → `rotateEpoch(reason)`;
 *     config / size / rotation / decoder rebuild / reconnect / reload → `bumpGeneration()`;
 *     manual canvas input → `markManualInput()`.
 */

// ---- rejection reasons (fixed strings; docs §15.1 rule 7) ------------------

export const REASON = {
  TICKET_USED: 'ticket-used',
  NO_FRAME: 'no-frame',
  EXPIRED: 'expired-ticket',
  EPOCH_CHANGED: 'epoch-changed',
  GENERATION_CHANGED: 'generation-changed',
  SIZE_CHANGED: 'size-changed',
  STALE_COORDINATES: 'stale-coordinates',
  BLACK_FRAME: 'black-frame',
};

/** Every rejection reason this module can report. */
export const ALL_REASONS = Object.freeze(Object.values(REASON));

// ---- defaults (docs §15.1 rules 3 & 5) ------------------------------------

/** Maximum ticket age before it is rejected as stale. */
export const TICKET_MAX_AGE_MS = 3000;

/** MAD threshold at which the screen is considered changed (coordinates stale). */
export const STALE_MAD_THRESHOLD = 12;

/** A frame whose largest grayscale pixel is below this value is black. */
export const BLACK_FRAME_MAX_PIXEL = 8;

/** Longest edge of the grayscale thumbnail used for MAD comparison. */
export const THUMB_MAX_EDGE = 96;

/** Fraction of the top status bar excluded from thumbnail / MAD comparison. */
export const THUMB_IGNORE_TOP = 0.05;

function defaultClock() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function defaultRandomHex() {
  const bytes = new Uint8Array(16);
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < 16; i += 1) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

/**
 * Convert an RGBA buffer into a proportional grayscale thumbnail.
 * The top `ignoreTop` fraction (status bar) is cropped out before scaling, so a
 * change confined to the status bar never participates in the MAD comparison.
 *
 * @param {Uint8Array|Uint8ClampedArray|ArrayLike<number>} rgba RGBA pixels
 * @param {number} width source frame width
 * @param {number} height source frame height
 * @param {{maxEdge?:number, ignoreTop?:number}} [opts]
 * @returns {{data:Uint8Array, width:number, height:number}} thumbnail; empty on
 *          invalid / empty input (never throws).
 */
export function grayThumbnailFromRGBA(rgba, width, height, opts = {}) {
  const maxEdge = Number.isFinite(opts.maxEdge) ? opts.maxEdge : THUMB_MAX_EDGE;
  const ignoreTop = Number.isFinite(opts.ignoreTop) ? opts.ignoreTop : THUMB_IGNORE_TOP;

  if (!rgba || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { data: new Uint8Array(0), width: 0, height: 0 };
  }
  const pixelCount = Math.floor(rgba.length / 4);
  if (pixelCount < width * height) {
    return { data: new Uint8Array(0), width: 0, height: 0 };
  }

  const topRows = Math.min(height, Math.max(0, Math.floor(ignoreTop * height)));
  const cropH = height - topRows;
  if (cropH <= 0) return { data: new Uint8Array(0), width: 0, height: 0 };

  const scale = Math.min(1, maxEdge / Math.max(width, cropH));
  const tw = Math.max(1, Math.round(width * scale));
  const th = Math.max(1, Math.round(cropH * scale));

  const data = new Uint8Array(tw * th);
  for (let ty = 0; ty < th; ty += 1) {
    const sy = topRows + Math.floor((ty * cropH) / th);
    for (let tx = 0; tx < tw; tx += 1) {
      const sx = Math.floor((tx * width) / tw);
      const i = (sy * width + sx) * 4;
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      data[ty * tw + tx] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    }
  }
  return { data, width: tw, height: th };
}

/**
 * Mean absolute difference of two equal-length grayscale arrays.
 * Returns 0 when either array is empty or lengths differ (caller guards size).
 *
 * @param {Uint8Array|ArrayLike<number>} a
 * @param {Uint8Array|ArrayLike<number>} b
 * @returns {number}
 */
export function computeMAD(a, b) {
  if (!a || !b) return 0;
  const n = a.length;
  if (n === 0 || n !== b.length) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / n;
}

/**
 * Black-frame test: true when every grayscale pixel is below
 * {@link BLACK_FRAME_MAX_PIXEL}. An empty array is not a black frame (missing
 * frames are reported as `no-frame` separately).
 *
 * @param {Uint8Array|ArrayLike<number>} gray
 * @returns {boolean}
 */
export function isBlackFrame(gray) {
  if (!gray || gray.length === 0) return false;
  for (let i = 0; i < gray.length; i += 1) {
    if (gray[i] >= BLACK_FRAME_MAX_PIXEL) return false;
  }
  return true;
}

/**
 * Normalize a frame object to a grayscale thumbnail. Accepts RGBA `data` or a
 * precomputed `gray` array; returns an empty thumbnail on missing input.
 *
 * @param {{data?:Uint8Array|Uint8ClampedArray, gray?:Uint8Array, width:number, height:number}} frame
 * @param {{maxEdge?:number, ignoreTop?:number}} [opts]
 * @returns {{data:Uint8Array, width:number, height:number}}
 */
function toGrayThumb(frame, opts = {}) {
  if (!frame) return { data: new Uint8Array(0), width: 0, height: 0 };
  if (frame.data != null) {
    return grayThumbnailFromRGBA(frame.data, frame.width, frame.height, opts);
  }
  if (frame.gray != null) {
    return {
      data: frame.gray,
      width: frame.grayWidth ?? frame.width,
      height: frame.grayHeight ?? frame.height,
    };
  }
  return { data: new Uint8Array(0), width: 0, height: 0 };
}

function hasImage(frame) {
  return Boolean(frame) && (frame.data != null || frame.gray != null);
}

/**
 * Convenience MAD between two raw RGBA frames, ignoring the top 5% status bar.
 * Returns 0 when dimensions differ or either frame is invalid.
 *
 * @param {{data?:Uint8Array|Uint8ClampedArray, gray?:Uint8Array, width:number, height:number}} prev
 * @param {{data?:Uint8Array|Uint8ClampedArray, gray?:Uint8Array, width:number, height:number}} next
 * @param {{maxEdge?:number, ignoreTop?:number}} [opts]
 * @returns {number}
 */
export function frameMAD(prev, next, opts = {}) {
  if (!prev || !next) return 0;
  if (prev.width !== next.width || prev.height !== next.height) return 0;
  const a = toGrayThumb(prev, opts);
  const b = toGrayThumb(next, opts);
  if (!a.data.length || !b.data.length) return 0;
  if (a.width !== b.width || a.height !== b.height) return 0;
  return computeMAD(a.data, b.data);
}

let EPOCH_COUNTER = 0;

/**
 * Frame ticket manager: issues single-use tickets, tracks control epoch and
 * frame generation, validates tickets against the current frame and records
 * rejection reasons for metrics.
 *
 * @example
 * const manager = new FrameTicketManager();
 * manager.setCurrentFrame(frame);
 * const ticket = manager.issue({ width, height, rgba });
 * const verdict = manager.validateAndConsume(ticket, { frame: currentFrame });
 * if (!verdict.ok) recordRejection(verdict.reason);
 */
export class FrameTicketManager {
  /**
   * @param {{now?:()=>number, rng?:()=>string, maxAgeMs?:number, madThreshold?:number,
   *          onReject?:(reason:string)=>void}} [opts]
   *   `now` injectable clock (tests); `rng` injectable random hex generator;
   *   `maxAgeMs` / `madThreshold` override document defaults; `onReject`
   *   optional callback invoked for every rejection reason.
   */
  constructor(opts = {}) {
    this._now = typeof opts.now === 'function' ? opts.now : defaultClock;
    this._rng = typeof opts.rng === 'function' ? opts.rng : defaultRandomHex;
    this._maxAgeMs = Number.isFinite(opts.maxAgeMs) ? opts.maxAgeMs : TICKET_MAX_AGE_MS;
    this._madThreshold = Number.isFinite(opts.madThreshold) ? opts.madThreshold : STALE_MAD_THRESHOLD;
    this._onReject = typeof opts.onReject === 'function' ? opts.onReject : null;

    this._epoch = `epoch-${++EPOCH_COUNTER}`;
    this._generation = 0;
    this._seq = 0;
    /** frameId -> outstanding ticket (not yet consumed). */
    this._issued = new Map();
    /** frameId -> spent (consumed successfully or rejected / expired). */
    this._consumed = new Set();
    /** frameId -> reason for tickets voided by an epoch/generation/manual event. */
    this._voided = new Map();
    this._rejections = Object.create(null);
    this._currentFrame = null;
  }

  // ---- getters -------------------------------------------------------------

  /** @returns {string} current control epoch */
  get epoch() { return this._epoch; }

  /** @returns {number} current frame generation */
  get generation() { return this._generation; }

  /** @returns {number} last issued snapshot sequence number */
  get seqCounter() { return this._seq; }

  /** @returns {object|null} current latest frame held by the manager */
  get currentFrame() { return this._currentFrame; }

  // ---- frame binding --------------------------------------------------------

  /**
   * Bind the current latest frame. Called by the host on every fresh decoded
   * frame; `null` clears it (subsequent validation returns `no-frame`).
   *
   * @param {object|null} frame
   */
  setCurrentFrame(frame) {
    this._currentFrame = frame || null;
  }

  // ---- ticket issue ----------------------------------------------------------

  /**
   * Issue a new single-use ticket for a snapshot.
   *
   * @param {{width:number, height:number, rgba?:Uint8Array|Uint8ClampedArray,
   *          gray?:Uint8Array, now?:number, controlEpoch?:string,
   *          frameGeneration?:number, seq?:number, randomHex?:string}} snapshot
   * @returns {object} FrameTicket (see docs §15.1 data model)
   */
  issue(snapshot = {}) {
    const width = Number(snapshot.width);
    const height = Number(snapshot.height);
    this._seq += 1;

    let thumb;
    if (snapshot.rgba != null) {
      thumb = grayThumbnailFromRGBA(snapshot.rgba, width, height, snapshot);
    } else if (snapshot.gray != null) {
      thumb = {
        data: snapshot.gray,
        width: snapshot.grayWidth ?? width,
        height: snapshot.grayHeight ?? height,
      };
    } else {
      thumb = { data: new Uint8Array(0), width: 0, height: 0 };
    }

    const ticket = {
      frameId: snapshot.randomHex ?? this._rng(),
      controlEpoch: snapshot.controlEpoch ?? this._epoch,
      frameGeneration: snapshot.frameGeneration ?? this._generation,
      seq: snapshot.seq ?? this._seq,
      capturedAt: snapshot.now ?? this._now(),
      width,
      height,
      gray: thumb.data,
      thumbWidth: thumb.width,
      thumbHeight: thumb.height,
    };
    this._issued.set(ticket.frameId, ticket);
    return ticket;
  }

  // ---- validation / consumption ---------------------------------------------

  /**
   * Validate a ticket against the current frame and spend it. Single use: a
   * ticket that succeeds, is rejected or times out can never be consumed again.
   *
   * @param {object} ticket ticket produced by {@link issue}
   * @param {{now?:number, frame?:object, refreshUnchanged?:boolean}} [ctx]
   *        current frame; defaults to the frame bound via {@link setCurrentFrame}.
   *        `refreshUnchanged` (default false) lets an expired ticket pass only
   *        when every non-age check still holds and the fresh frame's thumbnail
   *        is unchanged (MAD below threshold); epoch / generation / size /
   *        black-frame / MAD failures are still rejected normally. The old
   *        ticket is spent either way and never replayed.
   * @returns {{ok:boolean, reason:string|null, ticket:object, mad:number,
   *            refreshed?:boolean}}
   *          `ok === true` only when every check passes; `reason` is one of
   *          {@link REASON} on rejection. `refreshed === true` indicates the
   *          age limit was the only failed check and an unchanged fresh frame
   *          allowed the caller to mint a new single-use ticket.
   */
  validateAndConsume(ticket, ctx = {}) {
    if (!ticket || typeof ticket !== 'object') {
      return { ok: false, reason: REASON.NO_FRAME, ticket: ticket || null, mad: 0 };
    }
    if (this._consumed.has(ticket.frameId)) {
      this._recordRejection(REASON.TICKET_USED);
      return { ok: false, reason: REASON.TICKET_USED, ticket, mad: 0 };
    }

    const frame = ctx.frame ?? this._currentFrame;
    const now = ctx.now ?? this._now();
    const refreshUnchanged = ctx.refreshUnchanged === true;

    const reject = (reason, mad = 0) => {
      this._spend(ticket);
      this._recordRejection(reason);
      return { ok: false, reason, ticket, mad };
    };

    if (this._voided.has(ticket.frameId)) {
      return reject(this._voided.get(ticket.frameId));
    }

    if (!hasImage(frame)) return reject(REASON.NO_FRAME);
    // Security checks come before the age check: a slow model must never turn
    // an epoch/generation/size/black/screen-change failure into a ticket refresh.
    if (ticket.controlEpoch !== this._epoch) return reject(REASON.EPOCH_CHANGED);
    if (ticket.frameGeneration !== this._generation) return reject(REASON.GENERATION_CHANGED);
    if (ticket.width !== frame.width || ticket.height !== frame.height) {
      return reject(REASON.SIZE_CHANGED);
    }

    const curThumb = toGrayThumb(frame, ctx);
    if (isBlackFrame(curThumb.data)) return reject(REASON.BLACK_FRAME);

    let mad = 0;
    const comparable = Boolean(
      ticket.gray && ticket.gray.length && curThumb.data.length &&
      ticket.thumbWidth === curThumb.width && ticket.thumbHeight === curThumb.height
    );
    if (comparable) mad = computeMAD(ticket.gray, curThumb.data);
    const expired = now - ticket.capturedAt > this._maxAgeMs;

    if (mad >= this._madThreshold) return reject(REASON.STALE_COORDINATES, mad);
    if (expired && refreshUnchanged) {
      // No comparable thumbnail means "unchanged" cannot be proven; fail closed.
      if (!comparable) return reject(REASON.STALE_COORDINATES, mad);
      this._spend(ticket);
      return { ok: true, ticket, mad, refreshed: true };
    }
    if (expired) return reject(REASON.EXPIRED);

    this._spend(ticket);
    return { ok: true, ticket, mad };
  }

  /**
   * Alias of {@link validateAndConsume}.
   * @param {object} ticket
   * @param {{now?:number, frame?:object}} [ctx]
   */
  consume(ticket, ctx = {}) {
    return this.validateAndConsume(ticket, ctx);
  }

  // ---- lifecycle events -------------------------------------------------------

  /**
   * Rotate the control epoch: stop / double-Esc / session disconnect-reconnect
   * / manual canvas operation. All outstanding unconsumed tickets are voided.
   *
   * @param {string} [reason] optional rejection reason recorded for metrics
   * @returns {string} the new control epoch
   */
  rotateEpoch(reason) {
    this._epoch = `epoch-${++EPOCH_COUNTER}`;
    for (const id of this._issued.keys()) this._voided.set(id, REASON.EPOCH_CHANGED);
    this._issued.clear();
    if (reason) this._recordRejection(reason);
    return this._epoch;
  }

  /**
   * Bump the frame generation: config / size / rotation change, decoder rebuild,
   * session reconnect or page reload. All outstanding tickets are voided.
   *
   * @returns {number} the new frame generation
   */
  bumpGeneration() {
    this._generation += 1;
    for (const id of this._issued.keys()) this._voided.set(id, REASON.GENERATION_CHANGED);
    this._issued.clear();
    return this._generation;
  }

  /**
   * Mark that the user took over manually (click / swipe / wheel / keyboard /
   * text input on the canvas): the current AI ticket and generation are voided
   * to prevent human and machine acting at the same time.
   *
   * @param {{rotateEpoch?:boolean, reason?:string}} [opts]
   *   `rotateEpoch` defaults to true; disable it to void tickets / generation
   *   without rotating the epoch.
   * @returns {string} the (possibly new) control epoch
   */
  markManualInput(opts = {}) {
    const rotate = opts.rotateEpoch !== false;
    for (const id of this._issued.keys()) this._voided.set(id, REASON.EPOCH_CHANGED);
    this._issued.clear();
    if (rotate) this._epoch = `epoch-${++EPOCH_COUNTER}`;
    if (opts.reason) this._recordRejection(opts.reason);
    return this._epoch;
  }

  /**
   * Invalidate every outstanding ticket (reason recorded for metrics if given).
   */
  invalidateAll(reason) {
    for (const id of this._issued.keys()) this._voided.set(id, REASON.EPOCH_CHANGED);
    this._issued.clear();
    if (reason) this._recordRejection(reason);
  }

  // ---- rejection metrics ------------------------------------------------------

  /**
   * Record a rejection reason (increment counter; invoke onReject callback).
   * @param {string} reason one of {@link REASON}
   */
  recordRejection(reason) {
    this._recordRejection(reason);
  }

  /** @returns {Record<string, number>} shallow copy of rejection counts */
  rejectionCounts() {
    return { ...this._rejections };
  }

  // ---- internals ---------------------------------------------------------------

  _spend(ticket) {
    this._issued.delete(ticket.frameId);
    this._voided.delete(ticket.frameId);
    this._consumed.add(ticket.frameId);
  }

  _recordRejection(reason) {
    if (!reason) return;
    this._rejections[reason] = (this._rejections[reason] || 0) + 1;
    if (typeof this._onReject === 'function') {
      try { this._onReject(reason); } catch { /* callback errors must not abort validation */ }
    }
  }
}

/**
 * Factory matching the module contract.
 * @param {object} [opts] see {@link FrameTicketManager} constructor
 * @returns {FrameTicketManager}
 */
export function createFrameTicketManager(opts = {}) {
  return new FrameTicketManager(opts);
}
