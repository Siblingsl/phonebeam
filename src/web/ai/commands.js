/**
 * PhoneBeam AI — command grammar parsing and validation (pure logic, DOM-free).
 *
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §5.3 / §11.1; shared contract §2.1.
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
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const in01 = (v) => finite(v) && v >= 0 && v <= 1;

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

function parseNumber(token, { name, clampRange, error }) {
  if (token == null || token === '') return { ok: false, error };
  const n = Number(token);
  if (!finite(n)) return { ok: false, error };
  if (clampRange) return { ok: true, value: clamp(n, clampRange[0], clampRange[1]), raw: n };
  return { ok: true, value: n, raw: n };
}

/**
 * Parse one raw command line.
 * @param {string} raw
 * @returns {{ok:true, cmd:object, raw:string} | {ok:false, error:string, ignored?:boolean, raw:string}}
 */
export function parseCommandLine(raw) {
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
      const dur = args[4] == null
        ? { ok: true, value: 220 }
        : parseNumber(args[4], {
            name: 'duration_ms',
            clampRange: RANGES.swipeMs,
            error: 'invalid swipe duration',
          });
      if (!dur.ok) return fail(raw, dur.error);
      return {
        ok: true,
        cmd: { type: 'swipe', x1, y1, x2, y2, duration_ms: dur.value },
        raw,
      };
    }
    case 'scroll': {
      const x = Number(args[0]);
      const y = Number(args[1]);
      if (!in01(x) || !in01(y)) return fail(raw, 'scroll coordinates out of range');
      const dy = Number(args[2]);
      if (!finite(dy) || dy === 0) return fail(raw, 'invalid scroll dy');
      return { ok: true, cmd: { type: 'scroll', x, y, dy }, raw };
    }
    case 'type': {
      const t = parseString(rest, { maxLen: MAX_TYPE_CHARS, allowEmpty: false, label: 'text' });
      if (!t.ok) return fail(raw, t.error);
      return { ok: true, cmd: { type: 'type', text: t.text }, raw };
    }
    case 'key': {
      let name;
      if (call) {
        name = String(args[0] ?? '').toLowerCase();
      } else {
        name = String(args[0] ?? '').toLowerCase();
      }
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
 * @returns {Array<ReturnType<typeof parseCommandLine>>}
 */
export function parseCommandBlock(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => parseCommandLine(line));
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
  return ['tap', 'long_press', 'swipe', 'scroll', 'type', 'key'].includes(cmd.type);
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
