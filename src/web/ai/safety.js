/**
 * PhoneBeam AI — safety gate, risk-word tables and secret masking (pure logic).
 *
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §5.9; shared contract §2.2.
 */

import { AI_KEY_NAMES, AI_TYPE_MAX_CHARS, CONTROL_CHAR_RE } from './commands.js';

export const CONFIRM_TIMEOUT_MS = 30000;

export const RISK_ZH = [
  '发送', '提交', '删除', '移除', '支付', '付款', '转账', '确认支付', '购买',
  '充值', '提现', '安装', '卸载', '重置', '清除', '抹掉', '格式化', '恢复出厂',
  '退出登录', '注销', '授权', '允许', '拒绝', '接听', '挂断', '拨打',
];

export const RISK_EN = [
  'send', 'submit', 'delete', 'remove', 'pay', 'buy', 'purchase', 'transfer',
  'checkout', 'install', 'uninstall', 'reset', 'erase', 'format', 'restore',
  'logout', 'sign out', 'authorize', 'allow', 'call',
];

export const RISK_WORDS = [...RISK_ZH, ...RISK_EN];

export const SENSITIVE_PAGE_WORDS = {
  zh: ['支付', '付款', '密码', '验证码', '授权', '权限', '重置', '恢复出厂', '安装', '卸载', '退出登录', '注销'],
  en: ['payment', 'checkout', 'password', 'passcode', 'verification', 'otp', 'authorize', 'permission', 'reset', 'erase', 'install', 'uninstall', 'sign out', 'logout'],
};

const WORD_BOUNDARY = /\b/g;

function enWordMatch(word, text) {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b${esc.replace(/ /g, '\\s+')}\\b`, 'i');
  return re.test(text);
}

/**
 * Match a risk word against free text. Chinese = substring; English = word
 * boundary, case-insensitive. Returns the matched word or null.
 * @param {string} text
 * @returns {string|null}
 */
export function matchRiskWord(text) {
  if (!text || typeof text !== 'string') return null;
  for (const w of RISK_ZH) {
    if (text.includes(w)) return w;
  }
  for (const w of RISK_EN) {
    if (enWordMatch(w, text)) return w;
  }
  return null;
}

/**
 * Match a sensitive-page marker in page text. Returns matched word or null.
 * @param {string} text
 * @returns {string|null}
 */
export function isSensitivePage(text) {
  if (!text || typeof text !== 'string') return null;
  for (const w of SENSITIVE_PAGE_WORDS.zh) {
    if (text.includes(w)) return w;
  }
  for (const w of SENSITIVE_PAGE_WORDS.en) {
    if (enWordMatch(w, text)) return w;
  }
  return null;
}

/**
 * Mask a secret for logs / UI display. `sk-...abcd`; length ≤ 8 → all stars;
 * empty → ''.
 * @param {string} s
 * @returns {string}
 */
export function maskSecret(s) {
  if (s == null) return '';
  const str = String(s);
  if (str === '') return '';
  if (str.length <= 8) return '*'.repeat(str.length);
  return `${str.slice(0, 3)}...${str.slice(-4)}`;
}

function deny(reason, extra = {}) {
  return { verdict: 'deny', reason, ...extra };
}

function confirm(reason, extra = {}) {
  return { verdict: 'confirm', reason, requiresConfirm: true, ...extra };
}

const ACTION_TYPES = new Set(['tap', 'long_press', 'swipe', 'scroll', 'type', 'key', 'pinch']);

const in01Num = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/**
 * Re-validate parsed command shape (range/whitelist) before the gate rules.
 * @returns {string|null} error reason or null when valid.
 */
function validateCommand(cmd) {
  if (!cmd || typeof cmd !== 'object' || !cmd.type) return 'invalid-command';
  switch (cmd.type) {
    case 'tap':
    case 'long_press':
    case 'swipe':
    case 'scroll': {
      const coords = cmd.type === 'swipe'
        ? [cmd.x1, cmd.y1, cmd.x2, cmd.y2]
        : [cmd.x, cmd.y];
      if (!coords.every(in01Num)) {
        return 'coordinate-out-of-range';
      }
      return null;
    }
    case 'pinch': {
      const coords = [cmd.cx, cmd.cy, cmd.r1, cmd.r2];
      if (!coords.every(in01Num)) return 'coordinate-out-of-range';
      if (typeof cmd.duration_ms !== 'number' || !Number.isFinite(cmd.duration_ms)) return 'invalid-text';
      return null;
    }
    case 'type': {
      if (typeof cmd.text !== 'string' || cmd.text.length === 0) return 'invalid-text';
      if (cmd.text.length > AI_TYPE_MAX_CHARS) return 'invalid-text';
      if (CONTROL_CHAR_RE.test(cmd.text)) return 'control-character';
      return null;
    }
    case 'key':
      if (!AI_KEY_NAMES.includes(cmd.name)) return 'forbidden-key';
      return null;
    case 'wait':
    case 'find_tap':
    case 'find':
    case 'say':
    case 'done':
      return null;
    default:
      return 'unknown-command';
  }
}

/**
 * Evaluate a command against the safety gate.
 * @param {object} cmd parsed command from commands.js
 * @param {object} ctx see contract §2.2
 * @returns {{verdict:'allow'|'confirm'|'deny', reason:string, risk?:string, requiresConfirm?:boolean}}
 */
export function evaluateSafety(cmd, ctx = {}) {
  // 1. Syntax / shape validation.
  const invalid = validateCommand(cmd);
  if (invalid) return deny(invalid);

  // 2. Hard denies.
  if (cmd.type === 'key' && (cmd.name === 'power' || cmd.name === 'lock')) {
    return deny('forbidden-key');
  }
  if (ctx.cancelled || ctx.timedOut) return deny('stopped-or-timed-out');
  if (
    ctx.streaming === false ||
    (ctx.deviceState && ctx.deviceState !== 'streaming') ||
    ctx.wsOpen === false
  ) {
    return deny('device-not-streaming');
  }
  if (ctx.hasFrame === false) return deny('no-frame');
  if (cmd.type === 'type' && ctx.target && ctx.target.password) {
    return deny('password-field');
  }

  // Repeated same tap on a static screen: ≥3 consecutive no-change repeats → deny.
  const recent = Array.isArray(ctx.recentActions) ? ctx.recentActions : [];
  let repeats = 0;
  for (let i = recent.length - 1; i >= 0; i--) {
    const a = recent[i];
    if (a.type !== 'tap' || a.noChange !== true) break;
    if (cmd.x == null || Math.abs(a.x - cmd.x) > 1e-3 || Math.abs(a.y - cmd.y) > 1e-3) break;
    repeats++;
  }
  if (repeats >= 3) return deny('repeated-tap-no-change');

  // 3. Must-confirm rules.
  let decision = null;

  // §15.4.4: type text with newline / control characters is already denied by
  // validateCommand; reaching here means the text is plain single-line input.
  if (cmd.type === 'key' && cmd.name === 'enter' && ctx.prevCmdType === 'type') {
    decision = confirm('type-then-enter');
  } else {
    // Risk words: target label/text/description; type text itself is excluded
    // (newline case already handled above).
    const target = ctx.target || null;
    const riskSource = [
      target && target.label,
      target && target.text,
      target && target.contentDesc,
      cmd.type === 'find_tap' ? cmd.description : null,
    ].filter(Boolean).join(' ');
    const hit = matchRiskWord(riskSource);
    if (hit) decision = confirm(`risk-word:${hit}`, { risk: hit });
  }

  if (!decision && ACTION_TYPES.has(cmd.type)) {
    const pageText = [ctx.pageText, ...(Array.isArray(ctx.screenTexts) ? ctx.screenTexts : [])].filter(Boolean).join(' ');
    const sensitive = isSensitivePage(pageText);
    const enterKey = cmd.type === 'key' && cmd.name === 'enter';
    if (sensitive && (cmd.type !== 'key' || enterKey)) {
      decision = confirm(`sensitive-page:${sensitive}`);
    }
  }

  if (!decision && ctx.mode === 'confirm') {
    if (cmd.type === 'type' || (cmd.type === 'key' && cmd.name === 'enter')) {
      decision = confirm('confirm-mode-input');
    }
  }

  if (!decision && ACTION_TYPES.has(cmd.type)) {
    if ((typeof ctx.riskScore === 'number' && ctx.riskScore >= 0.7) || ctx.riskError === true) {
      decision = confirm('risk-decider');
    }
  }

  // 4. Dry-run: denies stay deny; pending confirm downgraded to allow (engine
  // records the step without sending device input).
  if (decision && decision.verdict === 'confirm' && ctx.mode === 'dry-run') {
    return { verdict: 'allow', reason: 'dry-run', requiresConfirm: true };
  }

  // 5. Confirm with no host handler → deny.
  if (decision && decision.verdict === 'confirm' && ctx.hasConfirmHandler === false) {
    return { verdict: 'deny', reason: 'no-confirm-handler', requiresConfirm: true };
  }

  if (decision) return decision;

  return { verdict: 'allow', reason: 'ok' };
}
