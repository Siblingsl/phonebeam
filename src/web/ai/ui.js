/**
 * PhoneBeam AI — standalone bottom panel + confirm bar (standalone window only).
 *
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §5.1 / §5.9 / §5.10 / §6.4 / §9.2;
 * shared contract §4.5 / §5. The panel is a thin renderer over the AI engine;
 * no AI logic lives in index.html's main script.
 *
 * Secrets: the API key is never written into DOM attributes, logs or console
 * output. Settings password fields start blank; an existing key is retained
 * when the field is left empty, and only a masked form may be shown.
 */

import { createPhoneBeamAI, normalizeConfig, DEFAULT_CONFIG } from './engine.js';
import { describeCommand } from './commands.js';
import { maskSecret, CONFIRM_TIMEOUT_MS } from './safety.js';

const PRIVACY_KEY = 'phonebeamAiPrivacyAck';
const DEBUG_KEY = 'phonebeamAiDebug';
const MAX_LOG_LINES = 50;
const DOUBLE_ESC_MS = 800;
const REASON_LABELS = {
  'repeat-guard': '重复动作已拦截',
  'loop-guard': 'A→B 循环已拦截',
  'pinch-unsupported': '设备不支持 pinch',
  'stale-coordinates': '画面已变化，旧坐标作废',
  'expired-ticket': '画面票据过期',
  'epoch-changed': '控制代次已变更',
  'generation-changed': '画面代次已变更',
  'size-changed': '画面尺寸已变更',
  'black-frame': '黑帧已拒绝',
  'ticket-used': '票据已使用',
};

/** @type {null | {ai: object, open: () => void, close: () => void, toggle: () => void}} */
let mounted = null;

function debugEnabled() {
  try { return localStorage.getItem(DEBUG_KEY) === '1'; } catch (_) { return false; }
}

/** Desensitized console output; never logs raw secrets or image payloads. */
function dbg(...args) {
  if (debugEnabled()) console.debug('[phonebeam-ai]', ...args);
}

export async function mountStandalonePanel(bridge, opts = {}) {
  if (mounted) return mounted;

  const $ = (id) => document.getElementById(id);
  const els = {
    btn: $('ai-btn'),
    panel: $('ai-panel'),
    provider: $('ai-provider'),
    mode: $('ai-mode'),
    goal: $('ai-goal'),
    runBtn: $('ai-run-btn'),
    log: $('ai-log'),
    error: $('ai-error'),
    toggleLog: $('ai-toggle-log'),
    settingsBtn: $('ai-settings-btn'),
    metricsBtn: $('ai-metrics-btn'),
    closeBtn: $('ai-close-btn'),
    confirm: $('ai-confirm'),
    confirmSummary: $('ai-confirm-summary'),
    confirmCount: $('ai-confirm-count'),
    confirmCancel: $('ai-confirm-cancel'),
    confirmOk: $('ai-confirm-ok'),
    privacy: $('ai-privacy'),
    privacyAck: $('ai-privacy-ack'),
    privacyClose: $('ai-privacy-close'),
    settings: $('ai-settings'),
    settingsClose: $('ai-settings-close'),
    settingsCancel: $('ai-settings-cancel'),
    settingsSave: $('ai-settings-save'),
  };

  const state = {
    config: normalizeConfig(DEFAULT_CONFIG),
    ai: null,
    running: false,
    confirmResolve: null,
    confirmTimer: null,
    lastEscAt: 0,
    offs: [],
  };

  // -------------------------------------------------------------------------
  // Logging / UI helpers
  // -------------------------------------------------------------------------

  function addLog(text, kind = '') {
    if (!els.log) return;
    const line = document.createElement('div');
    line.className = 'log-line' + (kind ? ' log-' + kind : '');
    line.textContent = text;
    els.log.appendChild(line);
    while (els.log.children.length > MAX_LOG_LINES) els.log.removeChild(els.log.firstChild);
    els.log.scrollTop = els.log.scrollHeight;
  }

  function setError(text) { if (els.error) els.error.textContent = text || ''; }

  function providerLabel(cfg) {
    const p = cfg.planner || {};
    if (!p.provider || p.provider === 'fake') return '演练模式（离线）';
    return p.provider + (p.model ? ' · ' + p.model : '');
  }

  function refreshProvider() {
    if (els.provider) els.provider.textContent = providerLabel(state.config);
  }

  function syncRunning(engineState) {
    const running = ['planning', 'acting', 'waiting', 'confirming'].includes(engineState);
    state.running = running;
    if (els.runBtn) els.runBtn.textContent = running ? '停止' : '运行';
    if (els.btn) els.btn.classList.toggle('running', running);
    refreshProvider();
  }

  // -------------------------------------------------------------------------
  // Privacy first-run notice
  // -------------------------------------------------------------------------

  function privacyAcknowledged() {
    try { return localStorage.getItem(PRIVACY_KEY) === '1'; } catch (_) { return true; }
  }

  function showPrivacy() { if (els.privacy) els.privacy.hidden = false; }

  function ackPrivacy() {
    try { localStorage.setItem(PRIVACY_KEY, '1'); } catch (_) {}
    if (els.privacy) els.privacy.hidden = true;
  }

  // -------------------------------------------------------------------------
  // Settings form
  // -------------------------------------------------------------------------

  function fillForm(cfg) {
    const set = (id, value) => { const el = $(id); if (el) el.value = value; };
    set('cfg-planner-provider', cfg.planner.provider);
    set('cfg-planner-baseUrl', cfg.planner.baseUrl || '');
    const keyEl = $('cfg-planner-apiKey');
    if (keyEl) {
      // Leave the password blank; show only a masked placeholder.
      keyEl.value = '';
      keyEl.placeholder = cfg.planner.apiKey ? maskSecret(cfg.planner.apiKey) : 'sk-…';
    }
    set('cfg-planner-model', cfg.planner.model || '');
    set('cfg-planner-temperature', cfg.planner.temperature);
    set('cfg-planner-maxTokens', cfg.planner.maxTokens);
    set('cfg-planner-proxyUrl', cfg.planner.proxyUrl || '');

    set('cfg-locator-provider', cfg.locator.provider);
    set('cfg-locator-manina-url', cfg.locator.manina.url || '');
    const maninaKey = $('cfg-locator-manina-apiKey');
    if (maninaKey) { maninaKey.value = ''; maninaKey.placeholder = cfg.locator.manina.apiKey ? maskSecret(cfg.locator.manina.apiKey) : ''; }
    set('cfg-locator-vision-baseUrl', cfg.locator.vision.baseUrl || '');
    const visionKey = $('cfg-locator-vision-apiKey');
    if (visionKey) { visionKey.value = ''; visionKey.placeholder = cfg.locator.vision.apiKey ? maskSecret(cfg.locator.vision.apiKey) : ''; }
    set('cfg-locator-vision-model', cfg.locator.vision.model || '');
    set('cfg-locator-timeoutMs', cfg.locator.timeoutMs);

    set('cfg-decider-provider', cfg.decider.provider);
    set('cfg-decider-baseUrl', cfg.decider.baseUrl || '');
    const deciderKey = $('cfg-decider-apiKey');
    if (deciderKey) { deciderKey.value = ''; deciderKey.placeholder = cfg.decider.apiKey ? maskSecret(cfg.decider.apiKey) : ''; }
    set('cfg-decider-model', cfg.decider.model || '');

    set('cfg-limits-maxTurns', cfg.limits.maxTurns);
    set('cfg-limits-maxSeconds', cfg.limits.maxSeconds);
    set('cfg-limits-maxCommandsPerTurn', cfg.limits.maxCommandsPerTurn);
    set('cfg-limits-waitAfterActionMs', cfg.limits.waitAfterActionMs);
    set('cfg-limits-maxConsecutiveNoChange', cfg.limits.maxConsecutiveNoChange);

    set('cfg-mode', cfg.mode);
    const consent = $('cfg-auto-consent');
    if (consent) consent.checked = cfg.mode === 'auto';

    set('cfg-annotate', cfg.annotate || 'none');
    set('cfg-find-max-scrolls', cfg.findMaxScrolls ?? 5);
    const precise = $('cfg-precise-scroll');
    if (precise) precise.checked = cfg.preciseScroll !== false;
    const memoryEl = $('cfg-memory-enabled');
    if (memoryEl) memoryEl.checked = !!(cfg.memory && cfg.memory.enabled === true);
    const debugEl = $('cfg-debug-enabled');
    if (debugEl) debugEl.checked = !!(cfg.debugArtifacts && cfg.debugArtifacts.enabled === true);
  }

  function readForm() {
    const num = (id, fallback) => {
      const n = Number($(id) ? $(id).value : NaN);
      return Number.isFinite(n) ? n : fallback;
    };
    const cfg = normalizeConfig(state.config);
    cfg.planner.provider = $('cfg-planner-provider') ? $('cfg-planner-provider').value : cfg.planner.provider;
    cfg.planner.baseUrl = $('cfg-planner-baseUrl') ? $('cfg-planner-baseUrl').value.trim() : '';
    const plannerKey = $('cfg-planner-apiKey');
    if (plannerKey && plannerKey.value) cfg.planner.apiKey = plannerKey.value;
    cfg.planner.model = $('cfg-planner-model') ? $('cfg-planner-model').value.trim() : '';
    cfg.planner.temperature = num('cfg-planner-temperature', cfg.planner.temperature);
    cfg.planner.maxTokens = num('cfg-planner-maxTokens', cfg.planner.maxTokens);
    cfg.planner.proxyUrl = $('cfg-planner-proxyUrl') ? $('cfg-planner-proxyUrl').value.trim() || null : null;

    cfg.locator.provider = $('cfg-locator-provider') ? $('cfg-locator-provider').value : cfg.locator.provider;
    cfg.locator.manina.url = $('cfg-locator-manina-url') ? $('cfg-locator-manina-url').value.trim() : '';
    const maninaKey = $('cfg-locator-manina-apiKey');
    if (maninaKey && maninaKey.value) cfg.locator.manina.apiKey = maninaKey.value;
    cfg.locator.vision.baseUrl = $('cfg-locator-vision-baseUrl') ? $('cfg-locator-vision-baseUrl').value.trim() : '';
    const visionKey = $('cfg-locator-vision-apiKey');
    if (visionKey && visionKey.value) cfg.locator.vision.apiKey = visionKey.value;
    cfg.locator.vision.model = $('cfg-locator-vision-model') ? $('cfg-locator-vision-model').value.trim() : '';
    cfg.locator.timeoutMs = num('cfg-locator-timeoutMs', cfg.locator.timeoutMs);

    cfg.decider.provider = $('cfg-decider-provider') ? $('cfg-decider-provider').value : cfg.decider.provider;
    cfg.decider.baseUrl = $('cfg-decider-baseUrl') ? $('cfg-decider-baseUrl').value.trim() : '';
    const deciderKey = $('cfg-decider-apiKey');
    if (deciderKey && deciderKey.value) cfg.decider.apiKey = deciderKey.value;
    cfg.decider.model = $('cfg-decider-model') ? $('cfg-decider-model').value.trim() : '';

    cfg.limits.maxTurns = num('cfg-limits-maxTurns', cfg.limits.maxTurns);
    cfg.limits.maxSeconds = num('cfg-limits-maxSeconds', cfg.limits.maxSeconds);
    cfg.limits.maxCommandsPerTurn = num('cfg-limits-maxCommandsPerTurn', cfg.limits.maxCommandsPerTurn);
    cfg.limits.waitAfterActionMs = num('cfg-limits-waitAfterActionMs', cfg.limits.waitAfterActionMs);
    cfg.limits.maxConsecutiveNoChange = num('cfg-limits-maxConsecutiveNoChange', cfg.limits.maxConsecutiveNoChange);

    cfg.mode = $('cfg-mode') ? $('cfg-mode').value : cfg.mode;
    cfg.annotate = $('cfg-annotate') ? $('cfg-annotate').value : (cfg.annotate || 'none');
    cfg.findMaxScrolls = Math.min(10, Math.max(0, Math.round(num('cfg-find-max-scrolls', cfg.findMaxScrolls ?? 5))));
    cfg.preciseScroll = $('cfg-precise-scroll') ? $('cfg-precise-scroll').checked : cfg.preciseScroll !== false;
    cfg.memory = { enabled: !!($('cfg-memory-enabled') && $('cfg-memory-enabled').checked) };
    cfg.debugArtifacts = { enabled: !!($('cfg-debug-enabled') && $('cfg-debug-enabled').checked) };
    cfg.privacy.showFirstRunNotice = true;
    return cfg;
  }

  function openSettings() { fillForm(state.config); if (els.settings) els.settings.hidden = false; }
  function closeSettings() { if (els.settings) els.settings.hidden = true; }

  async function saveSettings() {
    const cfg = readForm();
    const consent = $('cfg-auto-consent');
    if (cfg.mode === 'auto' && !(consent && consent.checked)) {
      cfg.mode = 'confirm';
      bridge.toast('自动模式需先勾选“允许自动执行”');
    }
    const ok = await bridge.saveSettings(cfg);
    if (!ok) {
      setError('配置保存失败：请检查本机服务是否在线；模型接口存在 CORS 限制时请填写 Proxy URL。');
      return;
    }
    state.config = cfg;
    // Never keep a typed API key in the password input after saving: clear it
    // and show only the masked placeholder.
    fillForm(cfg);
    if (els.mode) els.mode.value = cfg.mode;
    refreshProvider();
    if (state.ai && typeof state.ai.configure === 'function') state.ai.configure(cfg);
    closeSettings();
    bridge.toast('配置已保存');
  }

  // -------------------------------------------------------------------------
  // AI engine wiring
  // -------------------------------------------------------------------------

  function wireAI(ai) {
    const on = (event, handler) => {
      if (ai && typeof ai.on === 'function') {
        const off = ai.on(event, handler);
        if (typeof off === 'function') state.offs.push(off);
      }
    };
    on('state', (s) => syncRunning(typeof s === 'string' ? s : (s && s.state) || 'idle'));
    on('step', (step) => {
      if (!step || typeof step !== 'object') { addLog(String(step || ''), 'step'); return; }
      const cmd = step.cmd || step.command;
      const what = cmd ? describeCommand(cmd) : String(step.line || step.reason || '');
      const notes = [];
      if (step.verdict === 'deny') notes.push('拒绝');
      else if (step.verdict === 'confirm') notes.push('已确认');
      if (step.reason && !['allow', 'risk-low'].includes(step.reason)) notes.push(REASON_LABELS[step.reason] || step.reason);
      if (step.sent) notes.push(step.timedOut ? '无画面变化' : '已执行');
      else if (step.verdict === 'allow' && cmd) notes.push('未发送');
      const text = what + (notes.length ? '（' + notes.join(' · ') + '）' : '');
      const lvl = step.verdict === 'deny' ? 'warn' : (step.reason === 'done' ? 'ok' : 'step');
      addLog(text, lvl);
    });
    // The engine emits this after the host requestConfirm resolves; it is
    // informational only — approval flows through bridge.requestConfirm below.
    on('confirm', (info) => {
      if (info && info.approved === false) addLog('已拒绝：' + (info.summary || ''), 'warn');
    });
    on('error', (err) => {
      const text = err && err.message ? err.message : String(err);
      setError(text);
      addLog('错误：' + text, 'error');
    });
    on('done', (res) => {
      if (!res) return;
      if (res.status === 'done') {
        addLog('完成：' + (res.summary || 'done'), 'ok');
      } else if (res.status === 'stopped') {
        /* stop() already logged「已停止」 */
      } else {
        const reason = res.error || res.status || 'error';
        setError('任务结束：' + reason);
        addLog('结束：' + reason, 'warn');
      }
    });
  }

  async function ensureAI() {
    if (state.ai) return state.ai;
    const ai = createPhoneBeamAI(bridge, state.config);
    state.ai = ai;
    // Standalone panel acts as the host confirm handler: 30s countdown,
    // cancel / confirm / timeout / stop all resolve to false.
    bridge.requestConfirm = (summary, cmd) => requestConfirm(summary, cmd);
    // Manual canvas/keyboard/text operations rotate the control epoch so any
    // pending AI ticket is rejected as epoch-changed (§15.1 rule 4).
    bridge.onManualInput = () => {
      if (state.ai && typeof state.ai.markManualInput === 'function') state.ai.markManualInput();
    };
    wireAI(ai);
    if (typeof opts.onAI === 'function') opts.onAI(ai);
    window.phoneBeamAI = ai;
    return ai;
  }

  // -------------------------------------------------------------------------
  // Run / stop
  // -------------------------------------------------------------------------

  async function run() {
    const goal = els.goal ? els.goal.value.trim() : '';
    if (!goal) { setError('请先输入目标'); return; }
    const planner = state.config.planner || {};
    const configured = state.config.configured || planner.baseUrl || planner.apiKey;
    if (!configured && planner.provider !== 'fake') {
      addLog('尚未配置模型，请先打开配置；可选择 fake 进行离线演练', 'warn');
      openSettings();
      return;
    }
    await ensureAI();
    setError('');
    if (typeof state.ai.configure === 'function') state.ai.configure(state.config);
    const mode = els.mode ? els.mode.value : state.config.mode;
    try {
      await state.ai.run(goal, { mode });
    } catch (e) {
      const text = e && e.message ? e.message : String(e);
      setError(text);
      addLog('运行失败：' + text, 'error');
    }
  }

  function stop() {
    finishConfirm(false);
    if (state.ai) state.ai.stop();
    addLog('已停止', 'warn');
  }

  // -------------------------------------------------------------------------
  // Confirm bar (30s countdown; cancel / confirm / timeout / stop → false)
  // -------------------------------------------------------------------------

  function requestConfirm(summary, cmd) {
    return new Promise((resolve) => {
      state.confirmResolve = resolve;
      if (els.confirmSummary) {
        els.confirmSummary.textContent = summary || describeCommand(cmd);
      }
      if (els.confirm) els.confirm.classList.add('show');
      const deadline = Date.now() + CONFIRM_TIMEOUT_MS;
      const tick = () => {
        const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        if (els.confirmCount) els.confirmCount.textContent = left + 's';
        if (left <= 0) { finishConfirm(false); return; }
        state.confirmTimer = setTimeout(tick, 250);
      };
      tick();
    });
  }

  function finishConfirm(accepted) {
    if (state.confirmTimer) { clearTimeout(state.confirmTimer); state.confirmTimer = null; }
    if (els.confirm) els.confirm.classList.remove('show');
    const resolve = state.confirmResolve;
    state.confirmResolve = null;
    if (resolve) resolve(accepted);
  }

  // -------------------------------------------------------------------------
  // Metrics export
  // -------------------------------------------------------------------------

  function exportMetrics() {
    let data = '[]';
    if (state.ai && typeof state.ai.exportMetrics === 'function') {
      data = state.ai.exportMetrics();
    } else if (state.ai && Array.isArray(state.ai.metrics)) {
      data = JSON.stringify(state.ai.metrics);
    }
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    a.href = url;
    a.download = 'phonebeam-ai-metrics-' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    bridge.toast('已导出调试指标');
  }

  // -------------------------------------------------------------------------
  // Panel open / close (close hides only; it never interrupts the task)
  // -------------------------------------------------------------------------

  function open() {
    bridge.closeTextBar();
    if (els.panel) els.panel.classList.add('open');
    if (!privacyAcknowledged() && state.config.privacy.showFirstRunNotice) showPrivacy();
    refreshProvider();
    if (els.goal) setTimeout(() => els.goal.focus(), 0);
  }

  function close() { if (els.panel) els.panel.classList.remove('open'); }
  function toggle() {
    if (els.panel && els.panel.classList.contains('open')) close();
    else open();
  }

  // -------------------------------------------------------------------------
  // DOM listeners
  // -------------------------------------------------------------------------

  if (els.runBtn) {
    els.runBtn.addEventListener('click', () => { state.running ? stop() : run(); });
  }
  if (els.goal) {
    els.goal.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); state.running ? stop() : run(); }
      e.stopPropagation();
    });
  }
  if (els.mode) {
    els.mode.addEventListener('change', () => {
      const consent = $('cfg-auto-consent');
      if (els.mode.value === 'auto' && !(consent && consent.checked)) {
        els.mode.value = 'confirm';
        bridge.toast('自动模式需先勾选“允许自动执行”');
      }
      state.config.mode = els.mode.value;
    });
  }
  if (els.toggleLog) els.toggleLog.addEventListener('click', () => els.panel.classList.toggle('expanded'));
  if (els.settingsBtn) els.settingsBtn.addEventListener('click', openSettings);
  if (els.metricsBtn) els.metricsBtn.addEventListener('click', exportMetrics);
  if (els.closeBtn) els.closeBtn.addEventListener('click', close);

  if (els.confirmCancel) els.confirmCancel.addEventListener('click', () => finishConfirm(false));
  if (els.confirmOk) els.confirmOk.addEventListener('click', () => finishConfirm(true));

  if (els.privacyAck) els.privacyAck.addEventListener('click', ackPrivacy);
  if (els.privacyClose) els.privacyClose.addEventListener('click', ackPrivacy);

  if (els.settingsClose) els.settingsClose.addEventListener('click', closeSettings);
  if (els.settingsCancel) els.settingsCancel.addEventListener('click', closeSettings);
  if (els.settingsSave) els.settingsSave.addEventListener('click', saveSettings);
  if (els.settings) {
    els.settings.addEventListener('click', (e) => { if (e.target === els.settings) closeSettings(); });
  }

  // Double Esc (within 800ms) stops the AI task; single Esc keeps the existing
  // "back to phone" behaviour handled by index.html's main script.
  // Capture phase: fires even when a focused input (e.g. #ai-goal) stops bubbling.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const now = Date.now();
    if (now - state.lastEscAt <= DOUBLE_ESC_MS) {
      if (state.running) stop();
      state.lastEscAt = 0;
    } else {
      state.lastEscAt = now;
    }
  }, true);

  // Load persisted config (best effort); the engine stays lazy until first run.
  (async () => {
    try {
      const remote = await bridge.getSettings();
      if (remote && (remote.configured || remote.planner)) state.config = normalizeConfig(remote);
      if (els.mode) els.mode.value = state.config.mode;
      refreshProvider();
    } catch (e) {
      dbg('load settings failed', e && e.message);
    }
  })();

  mounted = { get ai() { return state.ai; }, open, close, toggle };
  return mounted;
}
