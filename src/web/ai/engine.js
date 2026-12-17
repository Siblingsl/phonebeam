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
import { FrameTicketManager } from './ticket.js';
import { ActionGuards, frameFingerprint, fingerprintDistance } from './guards.js';
import { waitSettled } from './settle.js';
import { runFindPagination } from './find.js';
import { annotateImage } from './annotate.js';
import { createMemoryClient } from './memory.js';
import { createDebugArtifacts } from './debug-artifacts.js';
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
    // §15.1: frame tickets, control epoch and frame generation persist across runs.
    this._tickets = new FrameTicketManager();
    this._hostGen = null;
    this._guards = null;
    this._debug = null;
    this._debugStep = 0;
    this._memoryNotes = [];
    this._turnTicket = null;
    this._turnFrame = null;
    this._frameTimes = new WeakMap();
    this._frameMeta = new WeakMap();
  }

  /** @returns {FrameTicketManager} shared ticket/epoch manager (for UI/tests). */
  get tickets() {
    return this._tickets;
  }

  /** @returns {string} current control epoch */
  get controlEpoch() {
    return this._tickets.epoch;
  }

  /** @returns {object} rejection counters keyed by reason (§15.1 rule 7). */
  get ticketMetrics() {
    return this._tickets.rejectionCounts();
  }

  /** @returns {{blockedRepeats:number, blockedLoops:number}} guard counters. */
  get guardMetrics() {
    return {
      blockedRepeats: this._guards ? this._guards.blockedRepeats : 0,
      blockedLoops: this._guards ? this._guards.blockedLoops : 0,
    };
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
    this._tickets.rotateEpoch();
    if (this._guards) this._guards.reset();
    if (this._abort) {
      try { this._abort.abort(); } catch { /* noop */ }
    }
    this._setState('stopped');
    this._emit('state', { state: 'stopped' });
  }

  /** Rotate the control epoch (stop / double-Esc / reconnect); voids pending tickets. */
  rotateEpoch() {
    return this._tickets.rotateEpoch();
  }

  /** Manual UI takeover: void the current AI ticket and rotate the epoch (§15.1 rule 4). */
  markManualInput() {
    if (this._guards) this._guards.reset();
    return this._tickets.markManualInput();
  }

  /** Host-driven frame generation bump (config / size / rotation / reconnect). */
  bumpGeneration() {
    return this._tickets.bumpGeneration();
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
    this._tickets.rotateEpoch();
    this._syncHostEvents();
    this._guards = new ActionGuards({ maxBlocks: 2 });
    this._debugStep = 0;
    this._frameTimes = new WeakMap();
    this._frameMeta = new WeakMap();
    this._debug = this._createDebugCollector();
    this._memoryNotes = [];
    if (this._config.memory && this._config.memory.enabled === true) {
      this._memoryNotes = await this._loadMemoryNotes();
    }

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
          if (turnOut.error) errorMsg = turnOut.error;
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
      this._turnTicket = null;
      this._turnFrame = null;
    }

    const blockedRepeats = this._guards ? this._guards.blockedRepeats : 0;
    const blockedLoops = this._guards ? this._guards.blockedLoops : 0;
    if (this._debug && this._debug.enabled) {
      this._debug.setActions(this._steps);
      this._debug.setMetrics({
        status,
        turns: turn,
        blockedRepeats,
        blockedLoops,
        ticketMetrics: this._tickets.rejectionCounts(),
        metrics: this._metrics.list(),
      });
      try { await this._debug.flush(); } catch { /* debug output never breaks a run */ }
    }
    const result = {
      status,
      summary,
      error: errorMsg,
      turns: turn,
      steps: [...this._steps],
      metrics: this._metrics.list(),
      blockedRepeats,
      blockedLoops,
      ticketMetrics: this._tickets.rejectionCounts(),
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
    this._syncHostEvents(frame);
    this._frameTimes.set(frame, this._now());
    this._frameMeta.set(frame, {
      at: this._now(),
      epoch: this._tickets.epoch,
      generation: this._tickets.generation,
    });
    this._turnFrame = frame;
    this._turnTicket = this._issueTicket(frame);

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

    // §15.5 optional annotation (default none: zero encoding/canvas overhead).
    const annot = await this._annotateForModel(frame, this._config.annotate, elements);
    if (this._debug && this._debug.enabled) {
      this._debug.addImage(turn, 'before', frame.dataUrl);
      if (annot.mode !== 'none') this._debug.addImage(turn, 'som', annot.image.dataUrl);
      if (uiTree) this._debug.addText(turn, 'tree', uiTree);
    }

    const plannerCtx = {
      platform: dev.platform,
      width: frame.width,
      height: frame.height,
      goal,
      turn,
      maxTurns: limits.maxTurns,
      recent: recentSummary.slice(-5).join('; ') || 'none',
      image: { dataUrl: annot.image.dataUrl, width: frame.width, height: frame.height },
      gestures: dev.gestures,
      annotate: annot.mode,
      somElements: annot.somElements,
      preciseScroll: this._config.preciseScroll !== false,
      memoryNotes: this._memoryNotes,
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
    let finalError = null;
    let turnChanged = false;
    let largeChange = false;
    let ticketRejected = false;
    let guardBlocked = false;

    const processLine = async (line) => {
      if (this._cancelled) return { stop: true };
      if (lineIdx >= limits.maxCommandsPerTurn) return { stop: true };

      const parsed = parseCommandLine(line, { preciseScroll: this._config.preciseScroll !== false });
      if (!parsed.ok) {
        this._recordStep({
          turn, line, cmd: null, verdict: 'deny', reason: parsed.error,
          source: null, target: null,
        });
        return { stop: false };
      }
      lineIdx += 1;
      const cmd = parsed.cmd;
      const outcome = await this._executeCommand({
        cmd, frame, uiTree, elements, screenTexts, pageText, dev,
        mode, recentActions, recentSummary, turn, limits,
        ticket: this._turnTicket, ticketFrame: this._turnFrame,
      });
      if (outcome.changed) turnChanged = true;
      if (outcome.largeChange) largeChange = true;
      if (outcome.ticketRejected) ticketRejected = true;
      if (outcome.guardBlocked) guardBlocked = true;
      if (outcome.ended) {
        ended = true;
        endedStatus = outcome.status;
        endedSummary = outcome.summary || '';
        finalError = outcome.error || null;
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
      error: finalError,
      noChange: !turnChanged && !ticketRejected && !guardBlocked,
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
          source: null, target: null,
        });
        return { ended: false, endTurn: false, changed: false, largeChange: false };
      }

      case 'done': {
        // The single `done` event is emitted once with the RunResult after the loop ends.
        this._recordStep({
          turn, line: cmd.raw, cmd, verdict: 'allow', reason: 'done',
          source: null, target: null,
        });
        return { ended: true, status: 'done', summary: cmd.summary, changed: false, largeChange: false };
      }

      case 'wait': {
        this._recordStep({
          turn, line: cmd.raw, cmd, verdict: 'allow', reason: 'wait',
          source: null, target: null,
        });
        if (cmd.ms > 0 && !this._cancelled) {
          await this._sleep(Math.min(cmd.ms, 10000));
        }
        // wait always ends the current turn (doc §5.3).
        return { ended: false, endTurn: true, changed: false, largeChange: false };
      }

      case 'find': {
        // §15.4.1: bounded auto-pagination when the description is not on screen.
        let located = null;
        let scrolls = 0;
        let reason = 'not-found';
        try {
          const paged = await this._findWithPagination({
            description: cmd.description, frame, uiTree, elements: args.elements,
            dev, turn, mode, recentActions, recentSummary, limits: args.limits,
          });
          located = paged.located;
          scrolls = paged.result ? paged.result.scrolls : 0;
          reason = paged.result && paged.result.found ? 'located' : (paged.result ? paged.result.reason : 'error');
        } catch (err) {
          if (this._isAbort(err)) throw err;
          located = null;
        }
        this._lastFind = located;
        this._recordStep({
          turn, line: cmd.raw, cmd,
          verdict: located ? 'allow' : 'deny',
          reason: located ? reason : (reason || 'not-found'),
          source: located ? located.source : null,
          target: located,
          scrolls,
        });
        return { ended: false, endTurn: false, changed: false, largeChange: false, scrolls };
      }

      case 'find_tap': {
        return this._executeFindTap(args);
      }

      default: {
        // §15.4.3: capability negotiation — never send a gesture the device lacks.
        if (cmd.type === 'pinch' && !this._hasGesture(dev, 'pinch')) {
          this._recordStep({
            turn, line: cmd.raw, cmd, verdict: 'deny', reason: 'pinch-unsupported',
            source: null, target: null,
          });
          return { ended: false, endTurn: true, changed: false, largeChange: false };
        }
        return this._executeAction({
          cmd,
          frame,
          ticket: args.ticket,
          ticketFrame: args.ticketFrame,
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

  async _locateWithFrame({ description, frame, uiTree, dev }) {
    let hiFrame = frame;
    try {
      const cap = await this._host.capture({ maxEdge: 1024, quality: 0.72 });
      if (cap && cap.dataUrl) {
        hiFrame = cap;
        const at = this._now();
        this._frameTimes.set(hiFrame, at);
        this._frameMeta.set(hiFrame, { at, epoch: this._tickets.epoch, generation: this._tickets.generation });
      }
    } catch { hiFrame = frame; }
    if (!hiFrame || !hiFrame.dataUrl) hiFrame = frame;
    let image = { dataUrl: hiFrame.dataUrl, width: hiFrame.width, height: hiFrame.height };
    if (this._config.annotate && this._config.annotate !== 'none') {
      const annot = await this._annotateForModel(hiFrame, this._config.annotate, []);
      image = { dataUrl: annot.image.dataUrl, width: hiFrame.width, height: hiFrame.height };
    }
    try {
      const res = await this._locator({
        description,
        image,
        platform: dev.platform,
        uiTree,
        rotation: hiFrame.rotation,
      });
      return { res, frame: hiFrame };
    } catch {
      return { res: null, frame: hiFrame };
    }
  }

  async _locate({ description, frame, uiTree, dev }) {
    const out = await this._locateWithFrame({ description, frame, uiTree, dev });
    return out.res;
  }

  // §15.4.1 bounded find pagination: current page first, then at most findMaxScrolls
  // bounded scroll gestures, each preceded by a fresh frame ticket and followed by a
  // settle wait + new UI tree. Bottom/revisited pages stop early.
  async _findWithPagination({ description, frame, uiTree, elements, dev, turn, mode, recentActions, recentSummary, limits }) {
    // Dry-run is strictly zero device input: locate the current page only and
    // never dispatch pagination scroll gestures (even if the target is absent).
    const maxScrolls = mode === 'dry-run' ? 0
      : (Number.isFinite(this._config.findMaxScrolls) ? this._config.findMaxScrolls : 5);
    let currentFrame = frame;
    let currentTree = uiTree;
    let lastLocateFrame = frame;
    const self = this;

    const locate = async () => {
      const out = await self._locateWithFrame({ description, frame: currentFrame, uiTree: currentTree, dev });
      lastLocateFrame = out.frame || currentFrame;
      const res = out.res;
      // A UI-tree hit clipped by the bottom edge has a center inside the gesture
      // bar; tapping it would miss. Treat it as not-yet-found and scroll on so
      // the row is fully visible before tapping.
      if (res && res.source === 'android-ui' && typeof res.y === 'number' && res.y > 0.96) return null;
      return res;
    };

    const scrollAndWait = async () => {
      let pre = null;
      try { pre = await self._host.capture({ maxEdge: 1024, quality: 0.72, gray: true }); } catch { pre = null; }
      if (!pre || !pre.dataUrl) pre = currentFrame;
      self._syncHostEvents(pre);
      const ticket = self._issueTicket(pre);
      const ti = self._ticketInput(pre);
      const current = ti ? {
        ...(ti.gray ? { gray: ti.gray } : {}),
        ...(ti.data ? { data: ti.data } : {}),
        width: pre.width, height: pre.height,
        grayWidth: ti.width, grayHeight: ti.height,
      } : null;
      const tv = self._tickets.validateAndConsume(ticket, { frame: current });
      if (!tv.ok) throw new Error('pagination scroll rejected: ' + tv.reason);
      const scrollCmd = { type: 'scroll', x: 0.5, y: 0.5, dx: 0, dy: 1, raw: 'scroll 0.5 0.5 1' };
      const control = commandToControl(scrollCmd);
      if (!control || self._host.sendControl(control) === false) throw new Error('pagination scroll not sent');
      const settled = await self._waitForSettled({
        afterSeq: pre.seq, afterTimestamp: pre.timestamp ?? null, baseline: pre, limits,
      });
      let next = null;
      try { next = await self._host.capture({ maxEdge: 1024, quality: 0.72, gray: true }); } catch { next = null; }
      if (next && next.dataUrl) currentFrame = next;
      currentTree = null;
      if (typeof self._host.fetchUiTree === 'function') {
        try { currentTree = await self._host.fetchUiTree({ platform: dev.platform, image: currentFrame }); }
        catch { currentTree = null; }
      }
      const afterFrame = (settled && settled.frame) || self._settleFrame(next || currentFrame);
      return { fingerprint: self._pageFingerprintKey(afterFrame), frame: currentFrame };
    };

    // Pagination never clicks or types by itself; every resolved target is handed
    // to `_executeAction`, where the full SafetyGate (confirm/deny) runs before
    // any input is dispatched. Only cancellation blocks the search here.
    const safetyCheck = async (located) => (located && !this._cancelled ? { verdict: 'allow' } : { verdict: 'deny' });

    const result = await runFindPagination({
      locate,
      scrollAndWait,
      getPageFingerprint: (f) => (f && f.fingerprint) ? f.fingerprint : '',
      safetyCheck,
      maxScrolls,
    });
    return {
      result,
      located: result && result.found ? result.located : null,
      frame: lastLocateFrame || currentFrame,
      uiTree: currentTree,
    };
  }

  async _executeFindTap(args) {
    const { cmd, frame, uiTree, elements, dev, mode, recentActions, recentSummary, screenTexts, pageText, turn, limits } = args;

    const paged = await this._findWithPagination({
      description: cmd.description, frame, uiTree, elements, dev, turn, mode,
      recentActions, recentSummary, limits,
    });
    const located = paged.located;
    const scrolls = paged.result ? paged.result.scrolls : 0;
    this._lastFind = located;
    if (!located) {
      this._recordStep({
        turn, line: cmd.raw, cmd, verdict: 'deny',
        reason: (paged.result && paged.result.reason) || 'not-found',
        source: null, target: null, scrolls,
      });
      // Target missing: end the turn so the next turn re-plans from a fresh frame.
      return { ended: false, endTurn: true, changed: false, largeChange: false };
    }

    // Password-marked target: hard deny, no input is ever injected.
    if (located.password) {
      this._recordStep({
        turn, line: cmd.raw, cmd, verdict: 'deny', reason: 'password-field',
        source: located.source, target: located, scrolls,
      });
      return { ended: true, status: 'denied', summary: '', changed: false, largeChange: false };
    }

    const target = { ...located, label: located.label || cmd.description };
    const tapCmd = {
      type: 'tap',
      x: clamp01(located.x),
      y: clamp01(located.y),
      raw: cmd.raw,
    };
    const actionFrame = paged.frame || frame;
    const ticket = this._issueTicket(actionFrame);

    return this._executeAction({
      cmd: tapCmd,
      recordCmd: cmd,
      frame: actionFrame,
      ticket,
      ticketFrame: actionFrame,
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
      scrolls,
    });
  }

  async _executeAction({
    cmd, recordCmd, frame, ticket, ticketFrame, target, dev, mode, recentActions, recentSummary,
    screenTexts, pageText, turn, limits, source, scrolls = 0,
  }) {
    const actionTicket = this._issueTicket(ticketFrame || frame);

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
        source: source || null, target, scrolls,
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
          source: source || null, target, scrolls,
        });
        return { ended: true, status: 'denied', summary: '', changed: false, largeChange: false };
      }
      approved = true;
    }

    const dryRun = mode === 'dry-run';
    const control = commandToControl(cmd);
    let sent = false;
    let sendFailed = false;
    let checkFrame = null;
    let settle = null;
    let ticketRefreshed = false;

    if (!dryRun && control && !this._cancelled) {
      this._syncHostEvents();
      // §15.1: every control action consumes a single-use frame ticket bound
      // to the snapshot it was planned from, validated against a fresh capture
      // of the current frame right before dispatch.
      const tv = await this._validateActionTicket(actionTicket);
      if (!tv.ok) {
        this._recordStep({
          turn, line: (recordCmd || cmd).raw, cmd: recordCmd || cmd, verdict: 'deny',
          reason: tv.reason, source: source || null, target, scrolls,
          ticketReason: tv.reason, sent: false,
        });
        return { ended: false, endTurn: true, changed: false, largeChange: false, ticketRejected: true };
      }
      checkFrame = tv.checkFrame || ticketFrame || frame;
      ticketRefreshed = Boolean(tv.refreshed);
      if (this._cancelled) {
        return { ended: false, endTurn: true, changed: false, largeChange: false };
      }

      // §15.2: repetition / ping-pong guards (never replace SafetyGate).
      const pageBefore = this._guardFingerprint(checkFrame);
      const gv = this._guards ? this._guards.evaluate({ cmd, pageBefore }) : { block: false };
      if (gv.block) {
        const guardName = gv.reason === 'loop' ? 'loop-guard' : 'repeat-guard';
        if (gv.message) recentSummary.push(gv.message);
        this._recordStep({
          turn, line: (recordCmd || cmd).raw, cmd: recordCmd || cmd, verdict: 'deny',
          reason: guardName, source: source || null, target, scrolls,
          guard: gv.reason || null, sent: false,
        });
        if (gv.limitReached) {
          return {
            ended: true, status: 'error', error: guardName,
            summary: gv.message || guardName, changed: false, largeChange: false, guardBlocked: true,
          };
        }
        return { ended: false, endTurn: true, changed: false, largeChange: false, guardBlocked: true };
      }

      try {
        const ok = this._host.sendControl(control);
        // Contract hosts return a boolean; `undefined` from legacy hosts counts as sent.
        if (ok === false) sendFailed = true;
        else sent = true;
      } catch {
        sendFailed = true;
      }
      if (sendFailed && this._guards) this._guards.reset();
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
        scrolls,
      });
      return { ended: true, status: 'error', summary: '', changed: false, largeChange: false };
    }

    this._prevType = cmd.type;
    const actionRecord = {
      type: cmd.type, x: cmd.x, y: cmd.y,
      ...(cmd.type === 'pinch' ? { cx: cmd.cx, cy: cmd.cy, r1: cmd.r1, r2: cmd.r2 } : {}),
      sent, at: this._now(), ...(scrolls ? { scrolls } : {}),
    };
    recentActions.push(actionRecord);
    recentSummary.push(describeCommand(cmd));

    // §15.3: post-action settle wait (fresh frame + change + 320ms quiet window).
    let changed = false;
    let timedOut = false;
    let diff = 0;
    let settleReason = null;
    let afterFrame = null;
    if (!dryRun && sent) {
      this._setState('waiting');
      settle = await this._waitForSettled({
        afterSeq: checkFrame ? checkFrame.seq : frame.seq,
        afterTimestamp: checkFrame ? (checkFrame.timestamp ?? null) : null,
        baseline: checkFrame || frame,
        limits,
      });
      if (settle) {
        changed = Boolean(settle.changed);
        timedOut = !settle.settled;
        diff = settle.diff || 0;
        settleReason = settle.reason || null;
        afterFrame = settle.frame || null;
        if (timedOut) actionRecord.noChange = !changed;
      }
      if (this._guards) {
        this._guards.recordResult(this._guardFingerprint(afterFrame || checkFrame || frame));
      }
    }

    const largeChange = !dryRun && diff >= 8;
    if (this._debug && this._debug.enabled && sent) {
      let afterUrl = afterFrame && afterFrame.dataUrl;
      if (!afterUrl) {
        try {
          const f = await this._host.capture({ maxEdge: 1024, quality: 0.72 });
          if (f && f.dataUrl) afterUrl = f.dataUrl;
        } catch { afterUrl = null; }
      }
      if (afterUrl) this._debug.addImage(turn, 'after', afterUrl);
    }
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
      scrolls,
      settleReason,
      ...(ticketRefreshed ? { ticketRefreshed: true } : {}),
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

  _syncHostEvents(frame) {
    const host = this._host;
    let gen = null;
    if (typeof host.getFrameGeneration === 'function') {
      try { gen = host.getFrameGeneration(); } catch { gen = null; }
    }
    if (gen == null && frame && typeof frame.frameGeneration === 'number') gen = frame.frameGeneration;
    if (typeof gen === 'number' && Number.isFinite(gen)) {
      if (this._hostGen === null) this._hostGen = gen;
      else if (gen !== this._hostGen) {
        this._hostGen = gen;
        this._tickets.bumpGeneration();
      }
    }
  }

  _ticketInput(frame) {
    if (!frame) return null;
    if (frame.ticket && frame.ticket.gray && frame.ticket.gray.length) {
      return { gray: frame.ticket.gray, width: frame.ticket.width, height: frame.ticket.height };
    }
    if (frame.gray && frame.gray.length) {
      let w = frame.grayWidth, h = frame.grayHeight;
      if (!w || !h) {
        if (frame.width && frame.height) { w = frame.width; h = frame.height; }
        else {
          const n = Math.max(1, Math.round(Math.sqrt(frame.gray.length)));
          w = n; h = Math.max(1, Math.ceil(frame.gray.length / n));
        }
      }
      return { gray: frame.gray, width: w, height: h };
    }
    if (frame.data && frame.width && frame.height) {
      return { data: frame.data, width: frame.width, height: frame.height };
    }
    return null;
  }

  _grayInput(frame) {
    if (!frame) return null;
    // Full 96px thumbnail (kept for settle/guards); ticket thumbnails crop the
    // top 5% separately and stay in `_ticketInput`.
    if (frame.gray && frame.gray.length) {
      let w = frame.grayWidth, h = frame.grayHeight;
      if (!w || !h) {
        if (frame.width && frame.height) { w = frame.width; h = frame.height; }
        else {
          const n = Math.max(1, Math.round(Math.sqrt(frame.gray.length)));
          w = n; h = Math.max(1, Math.ceil(frame.gray.length / n));
        }
      }
      return { gray: frame.gray, width: w, height: h };
    }
    if (frame.ticket && frame.ticket.gray && frame.ticket.gray.length) {
      return { gray: frame.ticket.gray, width: frame.ticket.width, height: frame.ticket.height };
    }
    if (frame.data && frame.width && frame.height) {
      return { data: frame.data, width: frame.width, height: frame.height };
    }
    return null;
  }

  _settleFrame(frame) {
    if (!frame) return null;
    const gi = this._grayInput(frame);
    if (!gi) return null;
    let gray = gi.gray;
    if (!gray && gi.data) {
      const px = gi.width * gi.height;
      gray = new Uint8Array(px);
      for (let i = 0; i < px; i++) {
        gray[i] = Math.round(0.299 * gi.data[i * 4] + 0.587 * gi.data[i * 4 + 1] + 0.114 * gi.data[i * 4 + 2]);
      }
    }
    let w = gi.width, h = gi.height;
    if (gray && gray.length !== w * h && gray.length > 0) {
      let gw = Math.max(1, Math.floor(Math.sqrt(gray.length)));
      while (gw > 1 && gray.length % gw !== 0) gw--;
      const gh = Math.max(1, Math.floor(gray.length / gw));
      w = gw; h = gh;
    }
    return {
      seq: frame.seq,
      timestamp: frame.timestamp,
      width: w, height: h,
      gray,
      frameGeneration: frame.frameGeneration,
    };
  }

  _issueTicket(frame, at) {
    const f = frame || {};
    const ti = this._ticketInput(frame);
    const meta = frame && typeof frame === 'object' ? this._frameMeta.get(frame) : null;
    const snapshot = {
      width: f.width,
      height: f.height,
      seq: f.seq,
      controlEpoch: (meta && meta.epoch) || this._tickets.epoch,
      frameGeneration: meta ? meta.generation : this._tickets.generation,
      now: at ?? (meta && meta.at) ?? this._frameTimes.get(frame) ?? this._now(),
    };
    if (ti && ti.gray) {
      snapshot.gray = ti.gray;
      snapshot.grayWidth = ti.width;
      snapshot.grayHeight = ti.height;
    } else if (ti && ti.data) {
      snapshot.rgba = ti.data;
    }
    return this._tickets.issue(snapshot);
  }

  async _validateActionTicket(ticket) {
    this._syncHostEvents();
    let check = null;
    try { check = await this._host.capture({ maxEdge: 1024, quality: 0.72, gray: true }); }
    catch { check = null; }
    this._syncHostEvents(check);
    let current = null;
    if (check) {
      const ti = this._ticketInput(check);
      if (ti) {
        current = {
          ...(ti.gray ? { gray: ti.gray } : {}),
          ...(ti.data ? { data: ti.data } : {}),
          width: check.width,
          height: check.height,
          grayWidth: ti.width,
          grayHeight: ti.height,
        };
        this._tickets.setCurrentFrame(current);
      }
    }
    // A missing capture fails closed as no-frame; never validate against an old bound frame.
    // §15.1 slow-model path: if the only failed check is ticket age and the
    // freshly captured frame is unchanged vs the model's snapshot (after epoch,
    // generation, size, black-frame and MAD checks), spend the old ticket and
    // mint + consume ONE fresh ticket for this same action. The old ticket can
    // never be replayed; a changed screen still rejects as stale-coordinates.
    const verdict = this._tickets.validateAndConsume(ticket, { frame: current, refreshUnchanged: true, now: this._now() });
    if (verdict.ok && verdict.refreshed && current) {
      const fresh = this._issueTicket(check || current, this._now());
      const freshVerdict = this._tickets.validateAndConsume(fresh, { frame: current, now: this._now() });
      return { ...freshVerdict, refreshed: Boolean(freshVerdict.ok), checkFrame: check };
    }
    return { ...verdict, checkFrame: check };
  }

  _guardFingerprint(frame) {
    const sf = this._settleFrame(frame);
    if (!sf || !sf.gray || !sf.width || !sf.height) return null;
    return { gray: sf.gray, width: sf.width, height: sf.height, ignoreTop: 0.05 };
  }

  _pageFingerprintKey(frame) {
    const sf = this._settleFrame(frame);
    if (!sf || !sf.gray || !sf.gray.length) return '';
    const g = sf.gray;
    // Hash every pixel (4-bit quantized): sparse sampling misses small one-row
    // scroll shifts on long lists and would falsely report the page as bottom.
    let h = 2166136261 >>> 0;
    for (let i = 0; i < g.length; i++) {
      h ^= (g[i] >> 4) & 15;
      h = Math.imul(h, 16777619) >>> 0;
    }
    return `${sf.width}x${sf.height}:${h.toString(16)}`;
  }

  async _waitForSettled({ afterSeq, afterTimestamp, baseline, limits }) {
    const timeoutMs = Math.min(SETTLE_AFTER_CHANGE_MS, limits.waitAfterActionMs);
    const host = this._host;
    const getFrame = async () => {
      if (typeof host.getLatestFrame === 'function') {
        try { return this._settleFrame(await host.getLatestFrame()); } catch { return null; }
      }
      try {
        const f = await host.capture({ maxEdge: 1024, quality: 0.72, gray: true });
        return this._settleFrame(f);
      } catch { return null; }
    };
    try {
      return await waitSettled({
        getFrame,
        afterSeq: afterSeq ?? null,
        afterTimestamp: afterTimestamp ?? null,
        baseline: this._settleFrame(baseline),
        minChangeMAD: 2.2,
        settleQuietMs: 320,
        quietDiff: 0.6,
        timeoutMs,
        maxAgeMs: 3000,
        pollMs: 50,
        now: () => this._now(),
      });
    } catch { return null; }
  }

  _hasGesture(dev, gesture) {
    if (dev && Array.isArray(dev.gestures)) return dev.gestures.includes(gesture);
    if (gesture === 'pinch') return (dev && dev.platform) !== 'ios';
    return true;
  }

  _somElements(elements) {
    if (!Array.isArray(elements) || !elements.length) return [];
    let treeW = 0, treeH = 0;
    for (const el of elements) {
      const b = el && el.bounds;
      if (b && Number.isFinite(b.x2) && Number.isFinite(b.y2)) {
        treeW = Math.max(treeW, b.x2);
        treeH = Math.max(treeH, b.y2);
      }
    }
    if (!treeW || !treeH) return [];
    const out = [];
    for (const el of elements) {
      if (out.length >= 40) break;
      const b = el && el.bounds;
      if (!el || el.password || !el.label || !b || !(b.x2 > b.x1) || !(b.y2 > b.y1)) continue;
      out.push({
        id: out.length + 1,
        label: String(el.label).slice(0, 60),
        bounds: {
          x1: clamp01(b.x1 / treeW), y1: clamp01(b.y1 / treeH),
          x2: clamp01(b.x2 / treeW), y2: clamp01(b.y2 / treeH),
        },
      });
    }
    return out;
  }

  async _annotateForModel(frame, mode, elements) {
    if (!mode || mode === 'none' || !frame || !frame.dataUrl) {
      return { image: frame, mode: 'none', somElements: null };
    }
    const somElements = mode === 'som' ? this._somElements(elements) : [];
    if (typeof document === 'undefined' && typeof Image === 'undefined') {
      return { image: frame, mode: 'none', somElements: null };
    }
    try {
      let source = frame.dataUrl;
      if (typeof Image !== 'undefined') {
        source = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('annotate image load failed'));
          img.src = frame.dataUrl;
        });
      }
      const res = annotateImage(source, {
        mode,
        width: frame.width,
        height: frame.height,
        elements: somElements,
      });
      if (!res || !res.dataUrl || res.dataUrl === frame.dataUrl) {
        return { image: frame, mode: 'none', somElements: null };
      }
      return {
        image: { ...frame, dataUrl: res.dataUrl },
        mode: res.mode,
        somElements: res.mode === 'som' ? somElements : null,
      };
    } catch {
      return { image: frame, mode: 'none', somElements: null };
    }
  }

  async _loadMemoryNotes() {
    const fetchImpl = this._fetchImpl();
    if (typeof fetchImpl !== 'function') return [];
    try {
      const client = createMemoryClient({ enabled: true, fetchImpl });
      const dev = this._readDevice();
      const res = await client.list(dev.deviceName || dev.platform || 'device');
      const entries = Array.isArray(res && res.entries) ? res.entries : (Array.isArray(res) ? res : []);
      return entries.slice(0, 3).map((e) => ({
        page: e.page || '',
        summary: e.summary || '',
        lines: Array.isArray(e.lines) ? e.lines : [],
      }));
    } catch {
      return [];
    }
  }

  _createDebugCollector() {
    const cfg = this._config.debugArtifacts || {};
    if (cfg.enabled !== true) return null;
    const fetchImpl = this._fetchImpl();
    if (typeof fetchImpl !== 'function') return null;
    const runId = `run-${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
    return createDebugArtifacts({
      enabled: true,
      runId,
      post: (bundle) => this._postDebugBundle(bundle, fetchImpl),
    });
  }

  async _postDebugBundle(bundle, fetchImpl) {
    const send = async (file, data) => {
      const res = await fetchImpl('/ai/debug-artifacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: bundle.runId, file, data }),
      });
      if (res && res.ok === false) throw new Error(`debug artifact ${file}: HTTP ${res.status}`);
    };
    for (const entry of (bundle.steps || [])) {
      if (entry.kind === 'image') {
        const phase = entry.phase === 'after' || entry.phase === 'som' ? entry.phase : 'before';
        await send(`step-${entry.step}-${phase}.jpg`, entry.dataUrl);
      } else if (entry.kind === 'tree') {
        await send(`step-${entry.step}-tree.txt`, entry.text);
      }
    }
    if (bundle.actions != null) await send('actions.json', JSON.stringify(bundle.actions));
    if (bundle.metrics != null) await send('metrics.json', JSON.stringify(bundle.metrics));
    return { ok: true };
  }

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
    const gestures = Array.isArray(s.gestures) ? s.gestures.slice() : null;
    const deviceName = s.deviceName || s.device || '';
    return { state, platform, hasFrame, wsOpen, gestures, deviceName };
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
    if (fields.sent) handle.mark('app_response', now);
    handle.finish({
      reason: fields.reason,
      sent: fields.sent ?? false,
      timedOut: fields.timedOut ?? false,
      ...(fields.ticketReason ? { ticketReason: fields.ticketReason } : {}),
      ...(fields.ticketRefreshed ? { refreshed: true } : {}),
      ...(fields.guard ? { guard: fields.guard } : {}),
      ...(fields.scrolls ? { scrolls: fields.scrolls } : {}),
      ...(fields.settleReason ? { settle: fields.settleReason } : {}),
    });

    const step = {
      turn: fields.turn,
      line: fields.line,
      cmd: fields.cmd,
      verdict: fields.verdict,
      reason: fields.reason,
      source: fields.source,
      target: fields.target,
      sent: fields.sent ?? false,
      changed: fields.changed ?? false,
      timedOut: fields.timedOut ?? false,
      diff: fields.diff ?? 0,
      ...(fields.ticketReason ? { ticketReason: fields.ticketReason } : {}),
      ...(fields.ticketRefreshed ? { ticketRefreshed: true } : {}),
      ...(fields.guard ? { guard: fields.guard } : {}),
      ...(fields.scrolls ? { scrolls: fields.scrolls } : {}),
      ...(fields.settleReason ? { settleReason: fields.settleReason } : {}),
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
