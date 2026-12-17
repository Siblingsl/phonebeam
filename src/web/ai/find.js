/**
 * PhoneBeam AI — `find` automatic bounded pagination (pure logic, DOM/device-free).
 *
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §15.4.1.
 *
 * The caller supplies the concrete locate / scroll / fingerprint / safety
 * callbacks; this module only owns the control flow: first check the current
 * page, then scroll at most `maxScrolls` times, stop early when the page does
 * not change (bottom) or a previously seen page fingerprint reappears, and
 * gate any clickable target through `safetyCheck`.
 */

/**
 * @typedef {Object} FindResult
 * @property {boolean} found
 * @property {object|null} located target returned by `locate`, or null when not found
 * @property {number} scrolls number of scrolls actually performed
 * @property {number} attempts number of `locate` calls
 * @property {'current-page'|'scrolled'} [source] how the target was located
 * @property {'not-found'|'bottom'|'revisited'|'unsafe'|'error'} [reason]
 * @property {unknown} [error] thrown error when reason is `error`
 */

const DEFAULT_MAX_SCROLLS = 5;

/** Coerce an arbitrary frame to a stable string fingerprint. */
function fingerprintOf(frame) {
  if (frame == null) return '';
  if (typeof frame === 'string') return frame;
  if (typeof frame === 'object') {
    if (typeof frame.fingerprint === 'string') return frame.fingerprint;
    if (typeof frame.seq === 'number') return String(frame.seq);
  }
  return String(frame);
}

/**
 * Run bounded find pagination.
 *
 * @param {object} hooks
 * @param {() => Promise<object|null|undefined>} hooks.locate
 *   Locate the target on the current page; returns the located target or a
 *   falsy value when absent. May throw.
 * @param {() => Promise<unknown>} hooks.scrollAndWait
 *   Scrolls one step and waits for a stable new frame; returns the new frame
 *   (used to compute the fingerprint). May throw.
 * @param {(frame:unknown) => string} [hooks.getPageFingerprint]
 *   Optional explicit fingerprint extractor.
 * @param {(located:object) => Promise<{verdict:'allow'|'confirm'|'deny'}|object|null|undefined>} [hooks.safetyCheck]
 *   Safety gate for a located clickable target. `deny` blocks the target;
 *   `allow` / `confirm` treat it as found. The callback owns the confirm/deny
 *   decision.
 * @param {number} [hooks.maxScrolls=5] upper bound on scrolls (`findMaxScrolls`).
 * @param {(a:string,b:string) => boolean} [hooks.isSamePage]
 *   Optional same-page comparison; default strict fingerprint equality.
 * @param {(info:{attempt:number, scrolls:number, located:object|null, fingerprint:string}) => void} [hooks.onAttempt]
 *   Optional hook invoked after each locate attempt.
 * @returns {Promise<FindResult>}
 */
export async function runFindPagination(hooks = {}) {
  const {
    locate,
    scrollAndWait,
    getPageFingerprint,
    safetyCheck,
    maxScrolls = DEFAULT_MAX_SCROLLS,
    isSamePage,
    onAttempt,
  } = hooks;

  if (typeof locate !== 'function') throw new TypeError('runFindPagination: locate is required');
  if (typeof scrollAndWait !== 'function') throw new TypeError('runFindPagination: scrollAndWait is required');

  const samePage = isSamePage || ((a, b) => a === b);
  const seen = new Set();
  let lastFingerprint = null;
  let currentFingerprint = '';
  let scrolls = 0;
  let attempts = 0;

  const locateOnce = async () => {
    attempts += 1;
    const located = await locate();
    if (typeof onAttempt === 'function') {
      onAttempt({ attempt: attempts, scrolls, located: located ?? null, fingerprint: currentFingerprint });
    }
    return located ?? null;
  };

  const safetyPass = async (located) => {
    if (typeof safetyCheck !== 'function') return true;
    const verdict = await safetyCheck(located);
    if (verdict && typeof verdict === 'object' && verdict.verdict === 'deny') return false;
    return true;
  };

  const notFound = (reason, extra = {}) => ({
    found: false,
    located: null,
    scrolls,
    attempts,
    reason,
    ...extra,
  });

  try {
    // 1. Current page first.
    let located = await locateOnce();
    if (located) {
      if (await safetyPass(located)) {
        return { found: true, located, scrolls, attempts, source: 'current-page' };
      }
      return notFound('unsafe');
    }

    // 2. Bounded scroll loop.
    while (scrolls < maxScrolls) {
      const frame = await scrollAndWait();
      scrolls += 1;
      const fingerprint = getPageFingerprint ? getPageFingerprint(frame) : fingerprintOf(frame);

      if (seen.has(fingerprint)) {
        // Same page as the previous step → bottom; an earlier one → revisited.
        const reason = lastFingerprint !== null && samePage(fingerprint, lastFingerprint)
          ? 'bottom'
          : 'revisited';
        return notFound(reason);
      }
      seen.add(fingerprint);
      lastFingerprint = fingerprint;
      currentFingerprint = fingerprint;

      located = await locateOnce();
      if (located) {
        if (await safetyPass(located)) {
          return { found: true, located, scrolls, attempts, source: 'scrolled' };
        }
        return notFound('unsafe');
      }
    }

    return notFound('not-found');
  } catch (error) {
    return {
      found: false,
      located: null,
      scrolls,
      attempts,
      reason: 'error',
      error,
    };
  }
}

export { DEFAULT_MAX_SCROLLS };
