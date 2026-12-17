/**
 * PhoneBeam AI — P1-A post-action stable-frame settle wait (pure logic, DOM-free).
 *
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §15.3.
 *
 * The waiter never returns a pre-action frame: frames with `seq <= afterSeq`
 * (or timestamp older than `afterTimestamp`) are ignored. It first confirms a
 * valid change in the detection region (MAD ≥ `minChangeMAD`), then waits for a
 * continuous quiet window (`settleQuietMs`) during which every fresh frame
 * differs from the previous effective frame by less than `quietDiff`; a fresh
 * obvious change resets the quiet timer. On timeout the latest available frame
 * is returned with `timedOut: true` — the action is never replayed here.
 *
 * This module is self-contained: it does not import guards.js, so parallel
 * work on either module cannot race on shared helpers.
 */

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/**
 * Convert a frame to a normalized grayscale thumbnail holder.
 * @param {object} frame `{gray,width,height}` or `{data|rgba,width,height}`
 * @returns {{gray:Uint8Array, width:number, height:number}|null}
 */
export function frameToGray(frame) {
  if (!frame || typeof frame !== 'object') return null;
  if (frame.gray && frame.width && frame.height) {
    return { gray: frame.gray, width: frame.width, height: frame.height };
  }
  const data = frame.data || frame.rgba;
  if (data && frame.width && frame.height) {
    const px = frame.width * frame.height;
    let gray;
    if (data.length === px * 4) {
      gray = new Uint8Array(px);
      for (let i = 0; i < px; i++) {
        gray[i] = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
      }
    } else if (data.length === px) {
      gray = Uint8Array.from(data);
    } else {
      return null;
    }
    return { gray, width: frame.width, height: frame.height };
  }
  return null;
}

/**
 * Resolve the pixel region (ROI, top status bar ignored) for a frame size.
 * @returns {{x0:number, y0:number, x1:number, y1:number}}
 */
function regionBounds(width, height, roi, ignoreTop) {
  const x0 = 0;
  let y0 = Math.ceil((ignoreTop ?? 0.05) * height);
  const x1 = width;
  const y1 = height;
  if (roi && typeof roi === 'object') {
    const rx = clamp01(roi.x ?? 0);
    const ry = clamp01(roi.y ?? 0);
    const rw = clamp01(roi.w ?? 1);
    const rh = clamp01(roi.h ?? 1);
    const lx = Math.floor(rx * width);
    const rx1 = Math.min(width, Math.ceil((rx + rw) * width));
    const ly = Math.floor(ry * height);
    const ry1 = Math.min(height, Math.ceil((ry + rh) * height));
    return { x0: lx, y0: Math.max(y0, ly), x1: rx1, y1: ry1 };
  }
  return { x0, y0, x1, y1 };
}

/**
 * Mean absolute difference over the detection region (ROI minus top ignore).
 * Returns Infinity when sides are missing or sizes differ.
 *
 * @param {{gray:Uint8Array, width:number, height:number}} a
 * @param {{gray:Uint8Array, width:number, height:number}} b
 * @param {{x:number,y:number,w:number,h:number}|null} [roi] normalized region
 * @param {number} [ignoreTop] fraction of top rows ignored (status bar)
 * @returns {number}
 */
export function regionMAD(a, b, roi = null, ignoreTop = 0.05) {
  if (!a || !b || !a.gray || !b.gray) return Infinity;
  if (a.width !== b.width || a.height !== b.height) return Infinity;
  const { gray, width: w, height: h } = a;
  const other = b.gray;
  const r = regionBounds(w, h, roi, ignoreTop);
  let sum = 0;
  let count = 0;
  for (let y = r.y0; y < r.y1; y++) {
    for (let x = r.x0; x < r.x1; x++) {
      const i = y * w + x;
      sum += Math.abs(gray[i] - other[i]);
      count++;
    }
  }
  return count ? sum / count : Infinity;
}

/**
 * Whether the detection region is a black / invalid frame.
 * @param {{gray:Uint8Array, width:number, height:number}} frameGray
 * @param {object} [roi] normalized ROI
 * @param {number} [ignoreTop]
 * @param {number} [threshold] max pixel value counted as black
 * @returns {boolean}
 */
export function isBlackRegion(frameGray, roi = null, ignoreTop = 0.05, threshold = 8) {
  if (!frameGray || !frameGray.gray) return true;
  const { gray, width: w, height: h } = frameGray;
  const r = regionBounds(w, h, roi, ignoreTop);
  for (let y = r.y0; y < r.y1; y++) {
    for (let x = r.x0; x < r.x1; x++) {
      if (gray[y * w + x] >= threshold) return false;
    }
  }
  return true;
}

/**
 * Wait until a post-action fresh frame settles: a valid change appears, then a
 * continuous quiet window elapses. Never replays the action; on timeout the
 * latest frame is returned with `timedOut: true`.
 *
 * @param {object} opts
 * @param {() => Promise<object|null>} opts.getFrame
 *   Returns the latest frame: `{seq, timestamp, width, height, frameGeneration?, gray?|data?|rgba?}`.
 * @param {number} [opts.afterSeq] ignore frames with `seq <= afterSeq`
 * @param {number} [opts.afterTimestamp] ignore frames with `timestamp < afterTimestamp`
 * @param {object} [opts.baseline] pre-action frame/gray used to detect the first change
 * @param {number} [opts.minChangeMAD=2.2] MAD that counts as a valid post-action change
 * @param {number} [opts.settleQuietMs=320] continuous quiet window required after change
 * @param {number} [opts.quietDiff=0.6] MAD below which two fresh frames count as quiet
 * @param {number} [opts.timeoutMs=1500] total wait budget (engine passes min(1500, waitAfterActionMs))
 * @param {number} [opts.ignoreTop=0.05] fraction of top rows ignored
 * @param {{x:number,y:number,w:number,h:number}|null} [opts.roi] normalized detection region
 * @param {number} [opts.maxAgeMs=3000] frame freshness age limit
 * @param {number} [opts.pollMs=50] poll interval
 * @param {() => number} [opts.now] injectable clock
 * @param {(ms:number) => Promise<void>} [opts.sleep] injectable sleeper
 * @param {(frame:object, gray:object) => boolean} [opts.isBlack] override black-frame check
 * @returns {Promise<{ok:boolean, settled:boolean, timedOut:boolean, changed:boolean,
 *   frame:object|null, gray:object|null, diff:number, reason:string,
 *   rejected?:boolean}>}
 *   `reason`: 'settled' | 'timeout' | 'no-change' | 'black-frame' | 'size-changed' | 'generation-changed'
 */
export async function waitSettled(opts = {}) {
  const {
    getFrame,
    afterSeq = null,
    afterTimestamp = null,
    baseline = null,
    minChangeMAD = 2.2,
    settleQuietMs = 320,
    quietDiff = 0.6,
    timeoutMs = 1500,
    ignoreTop = 0.05,
    roi = null,
    maxAgeMs = 3000,
    pollMs = 50,
  } = opts;

  if (typeof getFrame !== 'function') throw new Error('waitSettled requires a getFrame function');

  const clock = opts.now
    || (typeof performance !== 'undefined' ? performance.now.bind(performance) : Date.now);
  const sleeper = opts.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const isBlack = opts.isBlack || ((_frame, gray) => isBlackRegion(gray, roi, ignoreTop));

  const baselineGray = baseline ? frameToGray(baseline) : null;
  const deadline = clock() + timeoutMs;

  let latestFrame = null;
  let latestGray = null;
  let ref = null; // {width, height, generation}
  let phase = 'seeking-change';
  let changeDetected = false;
  let prevGray = null;
  let quietStart = null;
  let quietFrame = null;

  for (;;) {
    let frame = null;
    try {
      frame = await getFrame();
    } catch {
      frame = null;
    }

    if (frame && typeof frame === 'object') {
      const staleSeq = afterSeq != null && frame.seq != null && frame.seq <= afterSeq;
      const staleTs = afterTimestamp != null && frame.timestamp != null && frame.timestamp < afterTimestamp;
      const tooOld = frame.timestamp != null && clock() - frame.timestamp > maxAgeMs;

      if (!staleSeq && !staleTs && !tooOld) {
        const g = frameToGray(frame);
        if (g) {
          if (ref && (g.width !== ref.width || g.height !== ref.height)) {
            return {
              ok: false, rejected: true, timedOut: false, changed: changeDetected,
              frame, gray: g, reason: 'size-changed',
            };
          }
          if (ref && ref.generation != null && frame.frameGeneration != null
            && frame.frameGeneration !== ref.generation) {
            return {
              ok: false, rejected: true, timedOut: false, changed: changeDetected,
              frame, gray: g, reason: 'generation-changed',
            };
          }
          if (isBlack(frame, g)) {
            return {
              ok: false, rejected: true, timedOut: false, changed: changeDetected,
              frame, gray: g, reason: 'black-frame',
            };
          }

          if (!ref) ref = { width: g.width, height: g.height, generation: frame.frameGeneration ?? null };
          latestFrame = frame;
          latestGray = g;

          if (phase === 'seeking-change') {
            const diff = baselineGray ? regionMAD(baselineGray, g, roi, ignoreTop) : 0;
            if (!baselineGray || diff >= minChangeMAD) {
              phase = 'settling';
              changeDetected = true;
              prevGray = g;
              quietStart = clock();
              quietFrame = frame;
            }
          } else {
            const diff = regionMAD(prevGray, g, roi, ignoreTop);
            if (diff >= quietDiff) {
              // Fresh obvious change: restart the quiet window.
              quietStart = clock();
              quietFrame = frame;
            } else {
              if (quietStart == null) quietStart = clock();
              quietFrame = frame;
              if (clock() - quietStart >= settleQuietMs) {
                return {
                  ok: true, settled: true, timedOut: false, changed: true,
                  frame: quietFrame, gray: g, diff, reason: 'settled',
                };
              }
            }
            prevGray = g;
          }
        }
      }
    }

    if (clock() >= deadline) {
      return {
        ok: false, timedOut: true, changed: changeDetected,
        frame: latestFrame, gray: latestGray,
        reason: changeDetected ? 'timeout' : 'no-change',
      };
    }
    await sleeper(pollMs);
  }
}
