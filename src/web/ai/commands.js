/**
 * PhoneBeam AI — command grammar parsing and validation (pure logic, DOM-free).
 *
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §5.3 / §11.1; shared contract §2.1;
 * §15.4.1–15.4.4 (find pagination, limited scroll amplitude, pinch grammar,
 * text length / newline constraints).
 */

/**
 * AI `type` upper bound: 128 UTF-16 code units (measured with `text.length`).
 * This applies only to commands produced through the AI parser. The manual UI
 * input path does not go through this parser and keeps its own separate limit.
 */
export const AI_TYPE_MAX_CHARS = 128;

/**
 * Legacy / manual upper bound kept for compatibility. The AI path enforces the
 * stricter {@link AI_TYPE_MAX_CHARS}; this 2000-char ceiling is not applied to
 * AI `type` commands.
 */
export const MAX_TYPE_CHARS = 2000;

export const AI_KEY_NAMES = [
  'back', 'home', 'recents', 'enter', 'delete',
  'volume_up', 'volume_down', 'mute', 'rotate', 'wake', 'keyboard',
];

const KEY_SET = new Set(AI_KEY_NAMES);

const RANGES = {
  longPressMs: [300, 3000],
  swipeMs: [50, 3000],
  waitMs: [0, 10000],
  pinchMs: [100, 2000],
};

/** §15.4.2: single vertical displacement clamped to ±0.245 normalized. */
export const PRECISE_SCROLL_MAX_VERTICAL = 0.245;
/** §15.4.2: minimum gesture duration when no explicit duration is given. */
const PRECISE_SCROLL_MIN_MS = 280;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const in01 = (v) => finite(v) && v >= 0 && v <= 1;

/** ASCII control characters: C0 (\x00–\x1f, incl. \t \n \r) plus \x7f. */
export const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

function fail(raw, error, extra = {}) {
  return { ok: false, error, raw, ...extra };
}

/** Normalize smart quotes / backticks and strip markdown list prefixes. */
function normalizeLine(raw) {
  let line = String(raw ?? '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .trim();

  // Code fence line → ignored by caller.
  if (/^```/.test(line)) return { line, fence: true };

  // Repeated list prefix: "- ", "* ", "+ ", "1. ", "1) ".
  let prev;
  do {
    prev = line;
    line = line.replace(/^\s*(?:[-*+]\s+|\d+\s*[.)]\s+)/, '').trim();
  } while (line !== prev);

  // Strip inline/wrapping backticks.
  line = line.replace(/`/g, '').trim();
  // Strip a wrapping pair of quotes around the whole line.
  line = line.replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1').trim();
  return { line, fence: false };
}

/** Decode backslash escapes inside a quoted/backtick string. */
function decodeEscapes(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      const n = s[++i];
      if (n === 'n') out += '\n';
      else if (n === 't') out += '\t';
      else if (n === 'r') out += '\r';
      else if (n === '"') out += '"';
      else if (n === "'") out += "'";
      else if (n === '\\') out += '\\';
      else out += n;
    } else {
      out += ch;
    }
  }
  return out;
}

/**
 * Parse a quoted or bare remainder string.
 * @returns {{ok:true, text:string} | {ok:false, error:string}}
 */
function parseString(rest, { maxLen, allowEmpty, label }) {
  const t = rest.trim();
  if (t === '') {
    if (allowEmpty) return { ok: true, text: '' };
    return { ok: false, error: `empty ${label}` };
  }
  const quote = t[0];
  const quoted = quote === '"' || quote === "'" || quote === '`';
  let text;
  if (quoted) {
    const end = t.lastIndexOf(quote);
    if (end <= 0) return { ok: false, error: `unterminated ${label}` };
    text = decodeEscapes(t.slice(1, end));
  } else {
    text = decodeEscapes(t);
  }
  if (text.length > maxLen) return { ok: false, error: `${label} too long` };
  if (!allowEmpty && text === '') return { ok: false, error: `empty ${label}` };
  return { ok: true, text };
}

function parseNumber(token, { clampRange, error }) {
  if (token == null || token === '') return { ok: false, error };
  const n = Number(token);
  if (!finite(n)) return { ok: false, error };
  if (clampRange) return { ok: true, value: clamp(n, clampRange[0], clampRange[1]), raw: n };
  return { ok: true, value: n, raw: n };
}

/**
 * §15.4.2 duration formula: max(280ms, 2 * abs(distance_0_1000)), where the
 * normalized displacement maps to a 0..1000 distance; then clamp to the
 * existing gesture range.
 * @param {number} dyNorm normalized vertical displacement (0..1)
 * @returns {number} duration_ms
 */
function preciseScrollDuration(dyNorm) {
  const distance01000 = Math.abs(dyNorm) * 1000;
  const ms = Math.max(PRECISE_SCROLL_MIN_MS, 2 * distance01000);
  return clamp(ms, RANGES.swipeMs[0], RANGES.swipeMs[1]);
}

/**
 * Validate AI type text against §15.4.4: UTF-16 code-unit length ≤ 128 and no
 * ASCII control characters (newline / tab / \x00–\x1f / \x7f).
 * @param {string} text
 * @returns {{ok:true} | {ok:false, error:string}}
 */
function validateAiTypeText(text) {
  if (typeof text !== 'string' || text.length === 0) return { ok: false, error: 'empty text' };
  if (text.length > AI_TYPE_MAX_CHARS) {
    return {
      ok: false,
      error: `text too long: max ${AI_TYPE_MAX_CHARS} UTF-16 code units; shorten it or split into several commands`,
    };
  }
  if (CONTROL_CHAR_RE.test(text)) {
    return {
      ok: false,
      error: 'text contains a control character: newline, carriage return, tab and other \\x00-\\x1f / \\x7f characters are not allowed; use a separate "key enter" command if needed',
    };
  }
  return { ok: true };
}

/**
 * Parse one raw command line.
 * @param {string} raw
 * @param {object} [opts]
 * @param {boolean} [opts.preciseScroll=true] §15.4.2: clamp vertical swipe/scroll
 *   amplitude and derive the gesture duration. Pass `false` to disable.
 * @returns {{ok:true, cmd:object, raw:string} | {ok:false, error:string, ignored?:boolean, raw:string}}
 */
export function parseCommandLine(raw, opts = {}) {
  const preciseScroll = opts.preciseScroll !== false;

  const { line, fence } = normalizeLine(raw);
  if (fence) return fail(raw, 'fence', { ignored: true });
  if (line === '') return fail(raw, 'empty', { ignored: true });

  // Call form: tap(0.1, 0.2), key(back), wait(500).
  const call = line.match(/^([a-z_]+)\((.*)\)\s*$/i);
  let verb;
  let args;
  let rest;
  if (call) {
    verb = call[1].toLowerCase();
    const inner = call[2];
    args = inner === '' ? [] : inner.split(',').map((s) => s.trim());
    rest = args.join(',');
  } else {
    const parts = line.split(/\s+/);
    verb = parts[0].toLowerCase();
    args = parts.slice(1);
    rest = line.slice(line.indexOf(parts[0]) + parts[0].length).trim();
  }

  const needCoords = (label) => {
    const x = Number(args[0]);
    const y = Number(args[1]);
    if (!in01(x) || !in01(y)) return { ok: false, error: `${label} coordinates out of range` };
    return { ok: true, x, y };
  };

  switch (verb) {
    case 'tap': {
      const c = needCoords('tap');
      if (!c.ok) return fail(raw, c.error);
      return { ok: true, cmd: { type: 'tap', x: c.x, y: c.y }, raw };
    }
    case 'long_press': {
      const c = needCoords('long_press');
      if (!c.ok) return fail(raw, c.error);
      const dur = args[2] == null
        ? { ok: true, value: 650 }
        : parseNumber(args[2], {
          name: 'duration_ms',
          clampRange: RANGES.longPressMs,
          error: 'invalid long_press duration',
        });
      if (!dur.ok) return fail(raw, dur.error);
      return {
        ok: true,
        cmd: { type: 'long_press', x: c.x, y: c.y, duration_ms: dur.value },
        raw,
      };
    }
    case 'swipe': {
      const x1 = Number(args[0]);
      const y1 = Number(args[1]);
      const x2 = Number(args[2]);
      const y2 = Number(args[3]);
      if (![x1, y1, x2, y2].every(in01)) return fail(raw, 'swipe coordinates out of range');

      const dx = x2 - x1;
      const dy = y2 - y1;
      const horizontal = Math.abs(dx) > Math.abs(dy);

      let endY = y2;
      let duration;
      if (preciseScroll && !horizontal) {
        // §15.4.2: clamp only the vertical displacement; keep direction and x.
        const maxV = PRECISE_SCROLL_MAX_VERTICAL;
        const clampedV = clamp(dy, -maxV, maxV);
        endY = y1 + clampedV;
        duration = preciseScrollDuration(clampedV);
      } else {
        duration = args[4] == null
          ? { ok: true, value: 220 }
          : parseNumber(args[4], {
            name: 'duration_ms',
            clampRange: RANGES.swipeMs,
            error: 'invalid swipe duration',
          });
        if (!duration.ok) return fail(raw, duration.error);
        duration = duration.value;
      }
      return {
        ok: true,
        cmd: { type: 'swipe', x1, y1, x2, y2: endY, duration_ms: duration },
        raw,
      };
    }
    case 'scroll': {
      const x = Number(args[0]);
      const y = Number(args[1]);
      if (!in01(x) || !in01(y)) return fail(raw, 'scroll coordinates out of range');
      const dy = Number(args[2]);
      if (!finite(dy) || dy === 0) return fail(raw, 'invalid scroll dy');
      let clampedDy = dy;
      let duration_ms;
      if (preciseScroll) {
        clampedDy = clamp(dy, -PRECISE_SCROLL_MAX_VERTICAL, PRECISE_SCROLL_MAX_VERTICAL);
        duration_ms = preciseScrollDuration(clampedDy);
      } else {
        duration_ms = 220;
      }
      return { ok: true, cmd: { type: 'scroll', x, y, dy: clampedDy, duration_ms }, raw };
    }
    case 'type': {
      // Length is enforced against AI_TYPE_MAX_CHARS in validateAiTypeText so
      // the overlong error carries the 128-unit hint.
      const t = parseString(rest, { maxLen: Number.MAX_SAFE_INTEGER, allowEmpty: false, label: 'text' });
      if (!t.ok) return fail(raw, t.error);
      const checked = validateAiTypeText(t.text);
      if (!checked.ok) return fail(raw, checked.error);
      return { ok: true, cmd: { type: 'type', text: t.text }, raw };
    }
    case 'key': {
      const name = String(args[0] ?? '').toLowerCase();
      if (!KEY_SET.has(name)) return fail(raw, `unknown key: ${name}`);
      return { ok: true, cmd: { type: 'key', name }, raw };
    }
    case 'wait': {
      const ms = parseNumber(args[0], {
        name: 'ms',
        clampRange: RANGES.waitMs,
        error: 'invalid wait ms',
      });
      if (!ms.ok) return fail(raw, ms.error);
      return { ok: true, cmd: { type: 'wait', ms: ms.value }, raw };
    }
    case 'pinch': {
      // §15.4.3: pinch CX CY R1 R2 [MS] — center + start/end radii, all 0..1.
      const cx = Number(args[0]);
      const cy = Number(args[1]);
      const r1 = Number(args[2]);
      const r2 = Number(args[3]);
      if (![cx, cy, r1, r2].every(in01)) return fail(raw, 'pinch coordinates out of range');
      const dur = args[4] == null
        ? { ok: true, value: 360 }
        : parseNumber(args[4], {
          name: 'duration_ms',
          clampRange: RANGES.pinchMs,
          error: 'invalid pinch duration',
        });
      if (!dur.ok) return fail(raw, dur.error);
      return {
        ok: true,
        cmd: { type: 'pinch', cx, cy, r1, r2, duration_ms: dur.value },
        raw,
      };
    }
    case 'find_tap':
    case 'find': {
      const t = parseString(rest, { maxLen: 500, allowEmpty: false, label: 'description' });
      if (!t.ok) return fail(raw, t.error);
      return { ok: true, cmd: { type: verb, description: t.text }, raw };
    }
    case 'say': {
      const t = parseString(rest, { maxLen: 500, allowEmpty: false, label: 'message' });
      if (!t.ok) return fail(raw, t.error);
      return { ok: true, cmd: { type: 'say', text: t.text }, raw };
    }
    case 'done': {
      const t = parseString(rest, { maxLen: 1000, allowEmpty: true, label: 'summary' });
      if (!t.ok) return fail(raw, t.error);
      return { ok: true, cmd: { type: 'done', summary: t.text }, raw };
    }
    default:
      return fail(raw, `unknown verb: ${verb}`);
  }
}

/**
 * Parse a block (multi-line streamed text) into per-line results.
 * @param {string} text
 * @param {object} [opts] forwarded to {@link parseCommandLine}
 * @returns {Array<ReturnType<typeof parseCommandLine>>}
 */
export function parseCommandBlock(text, opts) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => parseCommandLine(line, opts));
}

/**
 * Convert a parsed command to the existing WS ControlMsg, or null for
 * non-device commands (wait/find_tap/find/say/done).
 * @param {object} cmd
 * @returns {object|null}
 */
export function commandToControl(cmd) {
  if (!cmd || typeof cmd !== 'object') return null;
  switch (cmd.type) {
    case 'tap':
      return { type: 'tap', x: cmd.x, y: cmd.y };
    case 'long_press':
      return { type: 'long_press', x: cmd.x, y: cmd.y, duration_ms: cmd.duration_ms };
    case 'swipe':
      return { type: 'swipe', x1: cmd.x1, y1: cmd.y1, x2: cmd.x2, y2: cmd.y2, duration_ms: cmd.duration_ms };
    case 'scroll':
      return { type: 'scroll', x: cmd.x, y: cmd.y, dx: 0, dy: cmd.dy > 0 ? -1 : 1 };
    case 'pinch':
      return {
        type: 'pinch',
        cx: cmd.cx, cy: cmd.cy, r1: cmd.r1, r2: cmd.r2,
        duration_ms: cmd.duration_ms,
      };
    case 'type':
      return { type: 'text', text: cmd.text };
    case 'key':
      return { type: 'key', name: cmd.name };
    default:
      return null;
  }
}

/**
 * @param {object} cmd
 * @returns {boolean} true for commands that reach the device input path.
 */
export function isActionCommand(cmd) {
  if (!cmd || typeof cmd !== 'object') return false;
  return ['tap', 'long_press', 'swipe', 'scroll', 'type', 'key', 'pinch'].includes(cmd.type);
}

function truncate(s, n = 40) {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

/**
 * Human-readable summary for logs / confirm bar.
 * @param {object} cmd
 * @returns {string}
 */
export function describeCommand(cmd) {
  if (!cmd || typeof cmd !== 'object') return '(empty)';
  switch (cmd.type) {
    case 'tap':
      return `tap ${cmd.x.toFixed(2)}, ${cmd.y.toFixed(2)}`;
    case 'long_press':
      return `long_press ${cmd.x.toFixed(2)}, ${cmd.y.toFixed(2)} ${cmd.duration_ms}ms`;
    case 'swipe':
      return `swipe ${cmd.x1.toFixed(2)}, ${cmd.y1.toFixed(2)} → ${cmd.x2.toFixed(2)}, ${cmd.y2.toFixed(2)}`;
    case 'scroll':
      return `scroll ${cmd.x.toFixed(2)}, ${cmd.y.toFixed(2)} dy ${cmd.dy}`;
    case 'pinch':
      return `pinch ${cmd.cx.toFixed(2)}, ${cmd.cy.toFixed(2)} r ${cmd.r1.toFixed(2)}→${cmd.r2.toFixed(2)} ${cmd.duration_ms}ms`;
    case 'type':
      return `type "${truncate(cmd.text)}"`;
    case 'key':
      return `key ${cmd.name}`;
    case 'wait':
      return `wait ${cmd.ms}ms`;
    case 'find_tap':
      return `find_tap "${truncate(cmd.description)}"`;
    case 'find':
      return `find "${truncate(cmd.description)}"`;
    case 'say':
      return `say "${truncate(cmd.text)}"`;
    case 'done':
      return `done "${truncate(cmd.summary || '')}"`;
    default:
      return cmd.type || '(unknown)';
  }
}
