/**
 * PhoneBeam AI — multi-step engine (Planner → SafetyGate → Locator → Act).
 *
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §5.4 / §5.5 / §5.6 / §5.9 / §5.10 / §9.1;
 * shared contract §4.
 *
 * The engine is host-agnostic: it talks to an injected `host` object:
 *   - host.capture(opts) -> Promise<{dataUrl,width,height,rotation,seq,gray?}>
 *   - host.fetchUiTree(input) -> Promise<string|null>   (optional; Android XML dump)
 *   - host.requestConfirm(summary, cmd, ctx) -> Promise<boolean>
 *   - host.sendControl(controlMsg) -> void
 *   - host.getState() -> {state, platform, hasFrame, wsOpen} (optional)
 *   - host.fetch (optional), host.platform (optional)
 *
 * No DOM / window access at import time; safe to load under `node --test`.
 */

import {
  parseCommandLine,
  commandToControl,
  describeCommand,
} from './commands.js';
import { evaluateSafety, CONFIRM_TIMEOUT_MS } from './safety.js';
import { FrameGate, meanAbsDiff } from './frame.js';
import { StreamGuard } from './stream-guard.js';
import { MetricsCollector } from './telemetry.js';
import {
  DEFAULT_LIMITS,
  DEFAULT_CONFIG,
  normalizeConfig,
  streamPlanner,
  createLocator,
  createDecider,
  parseUiElements,
} from './providers.js';

const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

// Post-change visual settle budget (capped by limits.waitAfterActionMs).
const SETTLE_AFTER_CHANGE_MS = 1500;

const STATES = new Set([
  'idle', 'planning', 'acting', 'waiting', 'confirming',
  'done', 'stopped', 'error',
]);

const EVENTS = new Set(['state', 'step', 'confirm', 'error', 'done', 'say']);

/**
 * @typedef {Object} StepRecord
 * @property {number} turn
 * @property {string|null} line
 * @property {object|null} cmd
 * @property {'allow'|'confirm'|'deny'} verdict
 * @property {string} reason
 * @property {string|null} source
 * @property {object|null} target
 * @property {boolean} sent
 * @property {boolean} changed
 * @property {boolean} timedOut
 * @property {number} diff
 */

/**
 * @typedef {Object} RunResult
 * @property {'done'|'stopped'|'error'|'max_turns'|'no_change'|'timeout'|'device-not-ready'|'denied'} status
 * @property {string} summary
 * @property {string|null} error
 * @property {number} turns
 * @property {StepRecord[]} steps
 * @property {object[]} metrics
 */

export class PhoneBeamAI {
  /**
   * @param {object} host host adapter (see module header)
   * @param {object} [config] partial config merged onto {@link DEFAULT_CONFIG}
   */
  constructor(host, config) {
    if (!host || typeof host !== 'object') {
      throw new Error('PhoneBeamAI requires a host adapter');
    }
    this._host = host;
    this._config = normalizeConfig(config);
    this._state = 'idle';
    this._listeners = new Map();
    this._metrics = new MetricsCollector({ max: 200 });
    this._steps = [];
    this._cancelled = false;
    this._abort = null;
    this._locator = null;
    this._decider = null;
    this._frameGate = null;
    this._runStart = 0;
    this._prevType = null;
    this._lastFind = null;
  }

  // ---- public getters -------------------------------------------------------

  /** @returns {string} current engine state */
  get state() {
    return this._state;
  }

  /** @returns {typeof DEFAULT_CONFIG} normalized live config (read-only copy) */
  get config() {
    return this._config;
  }

  /** @returns {boolean} true while a run is in progress */
  get busy() {
    return ['planning', 'acting', 'waiting', 'confirming'].includes(this._state);
  }

  /** @returns {object[]} finished metric records (six-stage timing) */
  get metrics() {
    return this._metrics.list();
  }

  // ---- configuration ---------------------------------------------------------

  /**
   * Merge a config patch onto the live config (re-normalized).
   * @param {object} patch
   */
  configure(patch) {
    this._config = normalizeConfig({ ...this._config, ...(patch || {}) });
  }

  // ---- events ----------------------------------------------------------------

  /**
   * Subscribe to an engine event.
   * @param {'state'|'step'|'confirm'|'error'|'done'|'say'} event
   * @param {Function} handler
   * @returns {() => void} unsubscribe
   */
  on(event, handler) {
    if (!EVENTS.has(event)) throw new Error(`unknown event: ${event}`);
    if (typeof handler !== 'function') throw new Error('handler must be a function');
    if (!this._listeners.has(event)) this._listeners.set(event, new Set());
    this._listeners.get(event).add(handler);
    return () => {
      const set = this._listeners.get(event);
      if (set) set.delete(handler);
    };
  }

  _emit(event, payload) {
    const set = this._listeners.get(event);
    if (!set) return;
    for (const handler of set) {
      try { handler(payload); } catch { /* listener errors must not abort the run */ }
    }
  }

  // ---- lifecycle -------------------------------------------------------------

  /**
   * Stop the current run immediately: abort any pending fetch / stream / wait,
   * clear the queued commands, and never send further device input afterwards.
   */
  stop() {
    if (this._cancelled) return;
    this._cancelled = true;
    if (this._abort) {
      try { this._abort.abort(); } catch { /* noop */ }
    }
    this._setState('stopped');
    this._emit('state', { state: 'stopped' });
  }

  /**
   * Run a natural-language goal to completion.
   * @param {string} goal
   * @param {{mode?: 'dry-run'|'confirm'|'auto'}} [options]
   * @returns {Promise<RunResult>}
   */
  async run(goal, options = {}) {
    if (this.busy) {
      return {
        status: 'error',
        summary: 'AI already running',
        error: 'busy',
        turns: 0,
        steps: [],
        metrics: [],
      };
    }

    const mode = (options && options.mode) || this._config.mode;
    const limits = this._config.limits;

    this._cancelled = false;
    this._abort = new AbortController();
    this._metrics.clear();
    this._steps = [];
    this._prevType = null;
    this._lastFind = null;
    this._runStart = this._now();

    const host = this._host;
    this._locator = createLocator(this._config, {
      fetch: this._fetchImpl(),
      fetchUiTree: typeof host.fetchUiTree === 'function' ? host.fetchUiTree : undefined,
    });
    this._decider = createDecider(this._config, { fetch: this._fetchImpl() });
    this._frameGate = new FrameGate({ capture: (opts) => host.capture(opts) });

    const recentActions = [];
    const recentSummary = [];
    let turn = 0;
    let consecutiveNoChange = 0;
    let status = 'done';
    let errorMsg = null;
    let summary = '';

    try {
      while (turn < limits.maxTurns) {
        if (this._cancelled) { status = 'stopped'; break; }
        if (this._elapsed() > limits.maxSeconds * 1000) { status = 'timeout'; break; }
        turn++;

        const turnOut = await this._runTurn({
          goal: String(goal ?? ''),
          mode,
          turn,
          recentActions,
          recentSummary,
          limits,
        });

        if (turnOut.ended) {
          status = turnOut.status;
          summary = turnOut.summary || '';
          break;
        }

        if (turnOut.noChange) consecutiveNoChange += 1;
        else consecutiveNoChange = 0;
        if (consecutiveNoChange >= limits.maxConsecutiveNoChange) {
          status = 'no_change';
          break;
        }
      }
      if (turn >= limits.maxTurns && status === 'done') status = 'max_turns';
    } catch (err) {
      if (this._isAbort(err)) {
        status = 'stopped';
      } else {
        status = 'error';
        errorMsg = err && err.message ? err.message : String(err);
        this._emit('error', { error: errorMsg });
      }
    } finally {
      // Release per-run resources; no timers or readers stay alive after the run.
      this._abort = null;
      this._frameGate = null;
    }

    const result = {
      status,
      summary,
      error: errorMsg,
      turns: turn,
      steps: [...this._steps],
      metrics: this._metrics.list(),
    };
    if (status === 'done') {
      this._setState('done');
    } else if (status === 'stopped') {
      this._setState('stopped');
    } else {
      this._setState('error');
      if (!errorMsg) {
        errorMsg = status;
        result.error = status;
      }
      this._emit('error', { message: errorMsg, status });
    }
    this._emit('done', result);
    return result;
  }

  // ---- public locate ---------------------------------------------------------

  /**
   * Locate a target on the current screen without sending any input.
   * @param {string} description
   * @returns {Promise<{x:number,y:number,source:string,label?:string,password?:boolean,confidence?:number}|null>}
   */
  async findTap(description) {
    if (typeof description !== 'string' || !description.trim()) return null;
    if (!this._locator) {
      this._locator = createLocator(this._config, {
        fetch: this._fetchImpl(),
        fetchUiTree: typeof this._host.fetchUiTree === 'function' ? this._host.fetchUiTree : undefined,
      });
    }
    const dev = this._readDevice();
    let frame = null;
    try {
      frame = await this._host.capture({ maxEdge: 1024, quality: 0.72 });
    } catch { frame = null; }
    if (!frame || !frame.dataUrl) return null;

    let uiTree = null;
    if (typeof this._host.fetchUiTree === 'function') {
      try { uiTree = await this._host.fetchUiTree({ platform: dev.platform, image: frame }); }
      catch { uiTree = null; }
    }

    let res = null;
    try {
      res = await this._locator({
        description,
        image: { dataUrl: frame.dataUrl, width: frame.width, height: frame.height },
        platform: dev.platform,
        uiTree,
        rotation: frame.rotation,
      });
    } catch { res = null; }
    if (!res) return null;
    return {
      x: clamp01(res.x),
      y: clamp01(res.y),
      source: res.source,
      label: res.label,
      password: Boolean(res.password),
      confidence: res.confidence,
    };
  }

  /**
   * Export the collected metric records as a JSON string.
   * @returns {string}
   */
  exportMetrics() {
    return this._metrics.toJSON();
  }

  // ---- internal: one planning / acting turn ----------------------------------

  async _runTurn({ goal, mode, turn, recentActions, recentSummary, limits }) {
    this._setState('planning');
    // `find` results are valid for the current turn only; drop any stale cache.
    this._lastFind = null;

    // 1. Device state check: must be streaming with a valid frame and open WS.
    const dev = this._readDevice();
    if (dev.state !== 'streaming' || dev.hasFrame === false || dev.wsOpen === false) {
      return { ended: true, status: 'device-not-ready', summary: '', noChange: true };
    }

    // 2. Planner frame: 1024 / q0.72, display orientation, with gray for diff.
    const obs = await this._frameGate.observe({
      force: true,
      opts: { maxEdge: 1024, quality: 0.72, gray: true },
    });
    const frame = obs.frame;
    if (!frame || !frame.dataUrl) {
      return { ended: true, status: 'error', summary: '', noChange: true };
    }

    // 3. Android UI tree (optional, degradable) + prompt element block.
    let uiTree = null;
    let elements = [];
    if (typeof this._host.fetchUiTree === 'function') {
      try {
        uiTree = await this._host.fetchUiTree({ platform: dev.platform, image: frame });
      } catch { uiTree = null; }
    }
    if (uiTree) elements = parseUiElements(uiTree);
    const screenTexts = elements
      .map((el) => [el.label, el.text, el.contentDesc].filter(Boolean).join(' '))
      .filter(Boolean);
    const pageText = screenTexts.join(' ');

    const plannerCtx = {
      platform: dev.platform,
      width: frame.width,
      height: frame.height,
      goal,
      turn,
      maxTurns: limits.maxTurns,
      recent: recentSummary.slice(-5).join('; ') || 'none',
      image: { dataUrl: frame.dataUrl, width: frame.width, height: frame.height },
    };

    const deps = {
      signal: this._abort ? this._abort.signal : undefined,
      fetch: this._fetchImpl(),
      elements,
    };

    const guard = new StreamGuard();
    let lineIdx = 0;
    let ended = false;
    let endedStatus = 'done';
    let endedSummary = '';
    let turnChanged = false;
    let largeChange = false;

    const processLine = async (line) => {
      if (this._cancelled) return { stop: true };
      if (lineIdx >= limits.maxCommandsPerTurn) return { stop: true };

      const parsed = parseCommandLine(line);
      if (!parsed.ok) {
        this._recordStep({
          turn, line, cmd: null, verdict: 'deny', reason: parsed.error,
          source: null, target: null, sent: false, changed: false, timedOut: false, diff: 0,
        });
        return { stop: false };
      }
      lineIdx += 1;
      const cmd = parsed.cmd;
      const outcome = await this._executeCommand({
        cmd, frame, uiTree, elements, screenTexts, pageText, dev,
        mode, recentActions, recentSummary, turn, limits,
      });
      if (outcome.changed) turnChanged = true;
      if (outcome.largeChange) largeChange = true;
      if (outcome.ended) {
        ended = true;
        endedStatus = outcome.status;
        endedSummary = outcome.summary || '';
        return { stop: true };
      }
      if (outcome.endTurn) return { stop: true };
      return { stop: false };
    };

    let gen;
    try {
      gen = streamPlanner(this._config, plannerCtx, deps);
      for await (const raw of gen) {
        if (this._cancelled) break;
        // The planner yields already-complete lines; terminate each one so the
        // StreamGuard chunk splitter emits it as a single line (no joining).
        const chunk = raw.endsWith('\n') ? raw : `${raw}\n`;
        const pushed = guard.push(chunk);
        if (pushed.needsReplan) break;
        for (const line of pushed.lines) {
          const r = await processLine(line);
          if (r.stop) break;
        }
        if (ended || largeChange) break;
      }
      for (const line of guard.flush().lines) {
        const r = await processLine(line);
        if (r.stop) break;
      }
    } catch (err) {
      if (this._isAbort(err)) return { ended: true, status: 'stopped', summary: '', noChange: true };
      throw err;
    }

    return {
      ended,
      status: endedStatus,
      summary: endedSummary,
      noChange: !turnChanged,
      largeChange,
    };
  }

  // ---- internal: command dispatch --------------------------------------------

  async _executeCommand(args) {
    const { cmd, frame, uiTree, dev, mode, recentActions, recentSummary, turn } = args;

    switch (cmd.type) {
      case 'say': {
        this._emit('say', { text: cmd.text, turn });
        this._recordStep({
          turn, line: cmd.raw, cmd, verdict: 'allow', reason: 'say',
          source: null, target: null, sent: false, changed: false, timedOut: false, diff: 0,
        });
        return { ended: false, endTurn: false, changed: false, largeChange: false };
      }

      case 'done': {
        // The single `done` event is emitted once with the RunResult after the loop ends.
        this._recordStep({
          turn, line: cmd.raw, cmd, verdict: 'allow', reason: 'done',
          source: null, target: null, sent: false, changed: false, timedOut: false, diff: 0,
        });
        return { ended: true, status: 'done', summary: cmd.summary, changed: false, largeChange: false };
      }

      case 'wait': {
        this._recordStep({
          turn, line: cmd.raw, cmd, verdict: 'allow', reason: 'wait',
          source: null, target: null, sent: false, changed: false, timedOut: false, diff: 0,
        });
        if (cmd.ms > 0 && !this._cancelled) {
          await this._sleep(Math.min(cmd.ms, 10000));
        }
        // wait always ends the current turn (doc §5.3).
        return { ended: false, endTurn: true, changed: false, largeChange: false };
      }

      case 'find': {
        const located = await this._locate({ description: cmd.description, frame, uiTree, dev });
        this._lastFind = located;
        this._recordStep({
          turn, line: cmd.raw, cmd,
          verdict: located ? 'allow' : 'deny',
          reason: located ? 'located' : 'not-found',
          source: located ? located.source : null,
          target: located, sent: false, changed: false, timedOut: false, diff: 0,
        });
        return { ended: false, endTurn: false, changed: false, largeChange: false };
      }

      case 'find_tap': {
        return this._executeFindTap(args);
      }

      default: {
        return this._executeAction({
          cmd,
          frame,
          target: this._lastFind || null,
          dev,
          mode,
          recentActions,
          recentSummary,
          screenTexts: args.screenTexts,
          pageText: args.pageText,
          turn,
          limits: args.limits,
          source: null,
        });
      }
    }
  }

  async _locate({ description, frame, uiTree, dev }) {
    let hiFrame = frame;
    try {
      hiFrame = await this._host.capture({ maxEdge: 1024, quality: 0.72 });
    } catch { hiFrame = frame; }
    if (!hiFrame || !hiFrame.dataUrl) hiFrame = frame;
    try {
      const res = await this._locator({
        description,
        image: { dataUrl: hiFrame.dataUrl, width: hiFrame.width, height: hiFrame.height },
        platform: dev.platform,
        uiTree,
        rotation: hiFrame.rotation,
      });
      return res;
    } catch {
      return null;
    }
  }

  async _executeFindTap(args) {
    const { cmd, frame, uiTree, dev, mode, recentActions, recentSummary, screenTexts, pageText, turn, limits } = args;

    const located = await this._locate({ description: cmd.description, frame, uiTree, dev });
    this._lastFind = located;
    if (!located) {
      this._recordStep({
        turn, line: cmd.raw, cmd, verdict: 'deny', reason: 'not-found',
        source: null, target: null, sent: false, changed: false, timedOut: false, diff: 0,
      });
      // Target missing: end the turn so the next turn re-plans from a fresh frame.
      return { ended: false, endTurn: true, changed: false, largeChange: false };
    }

    // Password-marked target: hard deny, no input is ever injected.
    if (located.password) {
      this._recordStep({
        turn, line: cmd.raw, cmd, verdict: 'deny', reason: 'password-field',
        source: located.source, target: located, sent: false, changed: false, timedOut: false, diff: 0,
      });
      return { ended: true, status: 'denied', summary: '', changed: false, largeChange: false };
    }

    // Pre-execution re-capture: if the screen moved since locating, drop the
    // stale coordinates and replan (diff ≥ 2.0 with a newer seq).
    let checkFrame = null;
    try {
      checkFrame = await this._host.capture({ maxEdge: 1024, quality: 0.72, gray: true });
    } catch { checkFrame = null; }
    if (checkFrame && checkFrame.dataUrl) {
      const diff = this._frameDiff(frame, checkFrame);
      if (checkFrame.seq !== frame.seq && diff >= 2) {
        this._recordStep({
          turn, line: cmd.raw, cmd, verdict: 'deny', reason: 'stale-coordinates',
          source: located.source, target: located, sent: false,
          changed: false, timedOut: false, diff,
        });
        return { ended: false, endTurn: true, changed: false, largeChange: false };
      }
    }

    const target = { ...located, label: located.label || cmd.description };
    const tapCmd = {
      type: 'tap',
      x: clamp01(located.x),
      y: clamp01(located.y),
      raw: cmd.raw,
    };

    return this._executeAction({
      cmd: tapCmd,
      recordCmd: cmd,
      frame,
      target,
      dev,
      mode,
      recentActions,
      recentSummary,
      screenTexts,
      pageText,
      turn,
      limits,
      source: located.source,
    });
  }

  async _executeAction({
    cmd, recordCmd, frame, target, dev, mode, recentActions, recentSummary,
    screenTexts, pageText, turn, limits, source,
  }) {
    // Fast risk Decider (fail-closed on error).
    let riskScore = null;
    let riskError = false;
    try {
      const risk = await this._decider.decide('risk', {
        command: cmd,
        target: target || {},
        recentActions,
      });
      riskScore = typeof risk.score === 'number' ? risk.score : null;
    } catch {
      riskError = true;
    }

    const ctx = {
      mode,
      cancelled: this._cancelled,
      timedOut: this._elapsed() > limits.maxSeconds * 1000,
      streaming: dev.state === 'streaming',
      deviceState: dev.state,
      wsOpen: dev.wsOpen !== false,
      hasFrame: true,
      hasConfirmHandler: typeof this._host.requestConfirm === 'function',
      target: target || null,
      pageText,
      screenTexts,
      recentActions,
      prevCmdType: this._prevType,
      riskScore,
      riskError,
    };

    const verdict = evaluateSafety(cmd, ctx);

    if (verdict.verdict === 'deny') {
      this._recordStep({
        turn, line: (recordCmd || cmd).raw, cmd: recordCmd || cmd, verdict: 'deny', reason: verdict.reason,
        source: source || null, target, sent: false, changed: false, timedOut: false, diff: 0,
      });
      // Reject / deny cancels the rest of this turn (doc §5.9).
      return { ended: true, status: 'denied', summary: '', changed: false, largeChange: false };
    }

    let approved = verdict.verdict === 'allow';
    if (verdict.verdict === 'confirm') {
      this._setState('confirming');
      const summary = describeCommand(cmd);
      const decision = await this._requestConfirm(summary, cmd, ctx);
      this._emit('confirm', {
        summary, cmd, verdict: verdict.verdict, reason: verdict.reason, approved: decision.allowed,
      });
      if (!decision.allowed) {
        this._recordStep({
          turn, line: (recordCmd || cmd).raw, cmd: recordCmd || cmd, verdict: 'deny',
          reason: decision.timeout ? 'confirm-timeout' : 'confirm-rejected',
          source: source || null, target, sent: false, changed: false, timedOut: false, diff: 0,
        });
        return { ended: true, status: 'denied', summary: '', changed: false, largeChange: false };
      }
      approved = true;
    }

    const dryRun = mode === 'dry-run';
    const control = commandToControl(cmd);
    let sent = false;
    let sendFailed = false;
    if (!dryRun && control && !this._cancelled) {
      try {
        const ok = this._host.sendControl(control);
        // Contract hosts return a boolean; `undefined` from legacy hosts counts as sent.
        if (ok === false) sendFailed = true;
        else sent = true;
      } catch {
        sendFailed = true;
      }
    }
    if (sendFailed) {
      this._recordStep({
        turn,
        line: (recordCmd || cmd).raw,
        cmd: recordCmd || cmd,
        verdict: 'deny',
        reason: 'ws-not-open',
        source: source || null,
        target,
        sent: false,
        changed: false,
        timedOut: false,
        diff: 0,
      });
      return { ended: true, status: 'error', summary: '', changed: false, largeChange: false };
    }

    this._prevType = cmd.type;
    const actionRecord = { type: cmd.type, x: cmd.x, y: cmd.y, sent, at: this._now() };
    recentActions.push(actionRecord);
    recentSummary.push(describeCommand(cmd));

    // Post-action wait: 1.5s; timeout records app_response=timeout.
    let changed = false;
    let timedOut = false;
    let diff = 0;
    if (!dryRun) {
      this._setState('waiting');
      const wait = await this._frameGate.waitForChange({
        prevSeq: frame.seq,
        timeoutMs: limits.waitAfterActionMs,
      });
      changed = wait.changed;
      timedOut = wait.timedOut;
      diff = wait.diff || 0;
      if (!changed) actionRecord.noChange = true;
      // A change can be the first frame of a page transition / app launch
      // animation. Wait until consecutive frames settle before the next turn
      // captures its observation, otherwise the planner may act on a stale
      // mid-transition screen (e.g. pressing Back/Home twice or missing a row).
      if (changed && !this._cancelled) {
        try {
          await this._frameGate.waitForStable({
            timeoutMs: Math.min(SETTLE_AFTER_CHANGE_MS, limits.waitAfterActionMs),
          });
        } catch { /* stabilization is best-effort */ }
      }
    }

    const largeChange = !dryRun && diff >= 8;
    this._recordStep({
      turn,
      line: (recordCmd || cmd).raw,
      cmd: recordCmd || cmd,
      verdict: approved ? (verdict.verdict === 'confirm' ? 'confirm' : 'allow') : 'deny',
      reason: verdict.reason,
      source: source || null,
      target,
      sent,
      changed,
      timedOut,
      diff,
    });

    return {
      ended: false,
      // A large change ends the turn early; the next turn re-plans on the fresh frame.
      endTurn: largeChange,
      changed,
      largeChange,
    };
  }

  // ---- internal: confirm -------------------------------------------------------

  async _requestConfirm(summary, cmd, ctx) {
    const host = this._host;
    if (typeof host.requestConfirm !== 'function') {
      return { allowed: false, timeout: false, reason: 'no-confirm-handler' };
    }
    const signal = this._abort ? this._abort.signal : null;

    let timer = null;
    try {
      const decision = await Promise.race([
        host.requestConfirm(summary, cmd, ctx),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(Object.assign(new Error('confirm timeout'), { name: 'TimeoutError' }));
          }, CONFIRM_TIMEOUT_MS);
          if (signal) {
            signal.addEventListener('abort', () => {
              clearTimeout(timer);
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
            });
          }
        }),
      ]);
      return { allowed: decision === true, timeout: false };
    } catch (err) {
      if (this._isAbort(err)) return { allowed: false, timeout: true, aborted: true };
      return { allowed: false, timeout: true };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // ---- internal: helpers -------------------------------------------------------

  _readDevice() {
    const host = this._host;
    let a = typeof host.getState === 'function' ? host.getState() : null;
    let b = typeof host.getDeviceState === 'function' ? host.getDeviceState() : null;
    // Older bridge shape: getDeviceState() returns just the state string.
    if (typeof a === 'string') a = { state: a };
    if (typeof b === 'string') b = { state: b };
    const s = {
      ...(b && typeof b === 'object' ? b : {}),
      ...(a && typeof a === 'object' ? a : {}),
    };
    if (!a && !b && typeof host.state === 'string') s.state = host.state;
    const state = s.state || s.deviceState || 'streaming';
    const platform = s.platform || host.platform || 'android';
    const hasFrame = s.hasFrame !== false && s.ready !== false;
    const wsOpen = s.wsOpen !== false;
    return { state, platform, hasFrame, wsOpen };
  }

  _frameDiff(a, b) {
    if (!a || !b) return 0;
    if (a.gray && b.gray) return meanAbsDiff(a.gray, b.gray);
    return 0;
  }

  _recordStep(fields) {
    const handle = this._metrics.begin({
      line: fields.line,
      turn: fields.turn,
      cmd: fields.cmd ? describeCommand(fields.cmd) : null,
      source: fields.source ?? null,
      verdict: fields.verdict,
    });
    const now = this._now();
    handle.mark('frame_ready', now);
    handle.mark('request_sent', now);
    handle.mark('line_complete', now);
    if (fields.sent) handle.mark('dispatched', now);
    handle.finish({ reason: fields.reason, sent: fields.sent ?? false });

    const step = {
      turn: fields.turn,
      line: fields.line,
      cmd: fields.cmd,
      verdict: fields.verdict,
      reason: fields.reason,
      source: fields.source,
      target: fields.target,
      sent: fields.sent,
      changed: fields.changed,
      timedOut: fields.timedOut,
      diff: fields.diff,
    };
    this._steps.push(step);
    this._emit('step', step);
  }

  _setState(next) {
    if (!STATES.has(next)) return;
    if (this._state === next) return;
    this._state = next;
    this._emit('state', { state: next });
  }

  _fetchImpl() {
    if (typeof this._host.fetch === 'function') return this._host.fetch;
    return typeof globalThis !== 'undefined' ? globalThis.fetch : null;
  }

  _now() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  _elapsed() {
    return this._runStart ? this._now() - this._runStart : 0;
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
  }

  _isAbort(err) {
    return Boolean(err && (err.name === 'AbortError' || err.name === 'CanceledError'));
  }
}

/**
 * Factory matching the public contract.
 * @param {object} host
 * @param {object} [config]
 * @returns {PhoneBeamAI}
 */
export function createPhoneBeamAI(host, config) {
  return new PhoneBeamAI(host, config);
}

// Re-export provider-layer configuration for the standalone panel / embed API.
export { DEFAULT_LIMITS, DEFAULT_CONFIG, normalizeConfig };
