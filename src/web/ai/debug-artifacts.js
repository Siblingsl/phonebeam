/**
 * PhoneBeam AI — step debug artifact collector (P2-C, docs/AI_CONTROL_DEVELOPMENT.md §15.7).
 *
 * Disabled by default: when off every method is a no-op, nothing is buffered, and no `post`
 * call happens. Enabled mode collects per-step images/texts plus actions/metrics, strips secret
 * fields before buffering, and enforces step / byte budgets. `flush()` posts the run bundle;
 * post failures are reported, never thrown.
 */

const SECRET_KEY_RE = /^(api[-_]?key|authorization|bearer|secret|password|token|access[-_]?key)$/i;

function stripSecrets(value) {
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY_RE.test(k)) continue;
      out[k] = stripSecrets(v);
    }
    return out;
  }
  return value;
}

/**
 * @param {object} [options]
 * @param {boolean} [options.enabled=false] master switch; off = no-op and zero post
 * @param {(payload:object) => Promise|object} [options.post] injectable post sink (Node/testing)
 * @param {string} [options.runId] stable run id; generated when omitted
 * @param {() => number} [options.now] injectable clock
 * @param {number} [options.maxBytes] buffered payload budget (default 50 MiB)
 * @param {number} [options.maxSteps] max buffered step entries
 */
export function createDebugArtifacts({
  enabled = false,
  post,
  runId,
  now = () => Date.now(),
  maxBytes = 50 * 1024 * 1024,
  maxSteps = 100,
} = {}) {
  const postImpl = post ?? (typeof fetch === 'function' ? fetch : null);
  let images = [];
  let texts = [];
  let actions = null;
  let metrics = null;

  function budgetUsed() {
    return images.reduce((n, e) => n + JSON.stringify(e).length, 0)
      + texts.reduce((n, e) => n + JSON.stringify(e).length, 0);
  }

  function withinBudget(entry) {
    return budgetUsed() + JSON.stringify(entry).length <= maxBytes;
  }

  return {
    get enabled() {
      return enabled;
    },

    /** Record a step image (before/after/som JPEG data URL). */
    addImage(step, phase, dataUrl) {
      if (!enabled) return;
      if (images.length >= maxSteps) return;
      const entry = { step, phase, kind: 'image', dataUrl };
      if (withinBudget(entry)) images.push(entry);
    },

    /** Record a step text note (UI tree summary, safety conclusion, ...). */
    addText(step, kind, text) {
      if (!enabled) return;
      if (texts.length >= maxSteps) return;
      const entry = { step, kind, text: String(text).slice(0, 300) };
      if (withinBudget(entry)) texts.push(entry);
    },

    /** Attach the actions list; secret fields are stripped before buffering. */
    setActions(next) {
      if (enabled) actions = stripSecrets(next);
    },

    /** Attach timing / guard metrics; secret fields are stripped before buffering. */
    setMetrics(next) {
      if (enabled) metrics = stripSecrets(next);
    },

    /** Post the collected run bundle. Never throws; resolves `{ ok, ... }`. */
    async flush() {
      if (!enabled) return { ok: false, disabled: true };
      if (!postImpl) return { ok: false, error: 'no post implementation' };
      const payload = {
        runId: runId || `run-${now()}`,
        steps: [...images, ...texts].slice(0, maxSteps),
        actions,
        metrics,
      };
      try {
        const result = await postImpl(payload);
        return { ok: true, result };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : 'post failed' };
      }
    },

    /** Drop all buffered artifacts. */
    clear() {
      images = [];
      texts = [];
      actions = null;
      metrics = null;
    },
  };
}

export { stripSecrets };
