import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhoneBeamAI } from '../src/web/ai/engine.js';
import { REPEAT_MESSAGE, LOOP_MESSAGE } from '../src/web/ai/guards.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const gray = (v) => Uint8Array.from({ length: 16 }, () => v);

function makeFrame(seq, v = 100, extra = {}) {
  const g = gray(v);
  return {
    dataUrl: `data:image/jpeg;base64,frame-${seq}-${v}`,
    width: 360, height: 760, rotation: 0, seq,
    gray: g, grayWidth: 4, grayHeight: 4,
    ticket: { gray: gray(v), width: 4, height: 4 },
    timestamp: Date.now(),
    ...extra,
  };
}

const XML_DELETE = '<hierarchy><node index="0" text="Delete chat" content-desc="Delete chat" class="android.widget.Button" clickable="true" enabled="true" focusable="false" focused="false" password="false" bounds="[40,400][300,440]"/></hierarchy>';
const XML_SETTINGS = '<hierarchy><node index="0" text="Settings" content-desc="Settings" class="android.widget.Button" clickable="true" enabled="true" focusable="false" focused="false" password="false" bounds="[150,200][210,260]"/></hierarchy>';
const XML_EMPTY = '<hierarchy><node index="0" text="List" class="android.widget.FrameLayout" clickable="false" enabled="true" focusable="false" focused="false" password="false" bounds="[0,0][1080,2280]"/></hierarchy>';

function sseResponse(lines) {
  const enc = new TextEncoder();
  const chunks = lines.map((line) => enc.encode(
    `data: ${JSON.stringify({ choices: [{ delta: { content: `${line}\n` } }] })}\n`,
  ));
  chunks.push(enc.encode('data: [DONE]\n'));
  let i = 0;
  return {
    ok: true, status: 200, statusText: 'OK',
    headers: { get: () => 'text/event-stream' },
    body: {
      getReader: () => ({
        read: async () => (i < chunks.length ? { value: chunks[i++], done: false } : { done: true }),
      }),
    },
    json: async () => ({}),
  };
}

/** Planner fetch returning one script per successive request; records prompts. */
function scriptedFetch(turns) {
  const prompts = [];
  let call = 0;
  const fn = async (_url, opts) => {
    try {
      const body = JSON.parse(opts && opts.body ? opts.body : '{}');
      prompts.push(JSON.stringify(body.messages || []));
    } catch { prompts.push(''); }
    const lines = turns[Math.min(call, turns.length - 1)] || [];
    call += 1;
    return sseResponse(lines);
  };
  fn.prompts = prompts;
  fn.calls = () => call;
  return fn;
}

function makeHost(opts = {}) {
  const {
    frames = () => makeFrame(1, 100),
    uiTree = async () => null,
    state = () => ({ state: 'streaming', platform: 'android', hasFrame: true, wsOpen: true }),
    fetch = null,
    onSend = null,
    onConfirm = null,
    capture = null,
    frameGeneration = null,
  } = opts;
  const sent = [];
  const confirms = [];
  let seq = 0;
  const host = {
    sent,
    confirms,
    platform: 'android',
    fetch,
    getState: () => ({ state: 'streaming', platform: 'android', hasFrame: true, wsOpen: true, ...state() }),
    getFrameGeneration: frameGeneration || undefined,
    fetchUiTree: async () => uiTree(),
    capture: async (capOpts) => {
      if (capture) return capture(capOpts, { sentCount: sent.length, seq: ++seq });
      return frames({ sentCount: sent.length, seq: ++seq, opts: capOpts });
    },
    sendControl: (msg) => {
      sent.push(msg);
      if (onSend) onSend(msg, sent.length);
      return true;
    },
    requestConfirm: onConfirm
      ? async (summary, cmd, ctx) => {
          confirms.push({ summary, cmd, ctx });
          return onConfirm(summary, cmd, ctx);
        }
      : undefined,
  };
  return host;
}

const SSE = { planner: { provider: 'openai-compatible', baseUrl: 'https://llm.test/v1', apiKey: 'sk-test', model: 'm' }, decider: { provider: 'heuristic' } };

function configure(ai, extra = {}) {
  ai.configure({
    limits: { waitAfterActionMs: 40, maxTurns: 12, maxConsecutiveNoChange: 99, ...(extra.limits || {}) },
    ...extra,
  });
}

// ---------------------------------------------------------------------------
// P0-A frame tickets / epoch / generation / black-frame
// ---------------------------------------------------------------------------

test('§15.1 stale-coordinates: changed screen rejects the old snapshot and sends no control', async () => {
  const fA = makeFrame(1, 100);
  const fB = makeFrame(2, 200);
  let capCount = 0;
  const plan = scriptedFetch([['tap 0.5 0.5'], ['done "ok"']]);
  const host = makeHost({
    fetch: plan,
    capture: () => (++capCount === 1 ? fA : fB),
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  const result = await ai.run('tap');
  assert.equal(result.status, 'done');
  assert.equal(host.sent.length, 0, 'stale ticket must not dispatch control');
  const stale = result.steps.find((s) => s.reason === 'stale-coordinates');
  assert.ok(stale, 'stale-coordinates rejection recorded');
  assert.equal(stale.sent, false);
  assert.equal(stale.ticketReason, 'stale-coordinates');
  assert.ok((ai.ticketMetrics['stale-coordinates'] || 0) >= 1);
});

test('§15.1 epoch-changed: manual takeover during confirm voids the ticket and sends nothing', async () => {
  const plan = scriptedFetch([['find_tap "Delete chat"'], ['done "ok"']]);
  let ai = null;
  const host = makeHost({
    fetch: plan,
    uiTree: async () => XML_DELETE,
    onConfirm: async () => { ai.markManualInput(); return true; },
  });
  ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  const result = await ai.run('delete');
  assert.equal(result.status, 'done');
  assert.equal(host.sent.length, 0);
  const step = result.steps.find((s) => s.reason === 'epoch-changed');
  assert.ok(step, 'epoch-changed rejection recorded');
  assert.equal(step.sent, false);
});

test('§15.1 generation-changed: frame generation bump during confirm rejects the ticket', async () => {
  let gen = 0;
  const plan = scriptedFetch([['find_tap "Delete chat"'], ['done "ok"']]);
  const host = makeHost({
    fetch: plan,
    uiTree: async () => XML_DELETE,
    frameGeneration: () => gen,
    onConfirm: async () => { gen += 1; return true; },
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  const result = await ai.run('delete');
  assert.equal(result.status, 'done');
  assert.equal(host.sent.length, 0);
  assert.ok(result.steps.some((s) => s.reason === 'generation-changed'));
});

test('§15.1 slow model: expired ticket on an unchanged fresh frame is refreshed once and executes', async () => {
  let offset = 0;
  let capCount = 0;
  const fA = makeFrame(1, 100);
  const plan = scriptedFetch([['tap 0.5 0.5'], ['done "ok"']]);
  const host = makeHost({
    fetch: plan,
    capture: () => {
      capCount += 1;
      if (capCount === 2) offset = 3101; // planner response took > 3000ms (clock keeps advancing)
      return fA;
    },
  });
  const ai = new PhoneBeamAI(host, SSE);
  ai._now = () => Date.now() + offset;
  configure(ai);
  const result = await ai.run('tap');
  assert.equal(result.status, 'done');
  assert.equal(host.sent.length, 1, 'unchanged screen refreshes the ticket and sends the action');
  const step = result.steps.find((s) => s.sent === true);
  assert.ok(step, 'executed step recorded');
  assert.equal(step.ticketRefreshed, true);
  assert.equal(ai.ticketMetrics['expired-ticket'] ?? 0, 0, 'refresh is not counted as an expired rejection');
});

test('§15.1 slow model: expired ticket on a changed fresh frame is still rejected stale-coordinates', async () => {
  let offset = 0;
  let capCount = 0;
  const fA = makeFrame(1, 100);
  const fB = makeFrame(2, 200);
  const plan = scriptedFetch([['tap 0.5 0.5'], ['done "ok"']]);
  const host = makeHost({
    fetch: plan,
    capture: () => {
      capCount += 1;
      if (capCount === 1) return fA;
      if (capCount === 2) offset = 3101; // slow model, then screen changed
      return fB;
    },
  });
  const ai = new PhoneBeamAI(host, SSE);
  ai._now = () => Date.now() + offset;
  configure(ai);
  const result = await ai.run('tap');
  assert.equal(result.status, 'done');
  assert.equal(host.sent.length, 0, 'changed screen must never be clicked with old coordinates');
  const stale = result.steps.find((s) => s.reason === 'stale-coordinates');
  assert.ok(stale, 'stale-coordinates rejection recorded');
  assert.equal(stale.sent, false);
  assert.equal(stale.ticketRefreshed, undefined);
  assert.ok((ai.ticketMetrics['stale-coordinates'] || 0) >= 1);
  assert.equal(ai.ticketMetrics['expired-ticket'] ?? 0, 0);
});

test('§15.1 slow model: expired ticket cannot refresh after manual takeover (epoch changed)', async () => {
  let offset = 0;
  let capCount = 0;
  let ai = null;
  const fA = makeFrame(1, 100);
  const plan = scriptedFetch([['tap 0.5 0.5'], ['done "ok"']]);
  const host = makeHost({
    fetch: async (...args) => {
      ai.markManualInput(); // user touches the canvas while the slow model is thinking
      return plan(...args);
    },
    capture: () => {
      capCount += 1;
      if (capCount === 2) offset = 3101;
      return fA;
    },
  });
  ai = new PhoneBeamAI(host, SSE);
  ai._now = () => Date.now() + offset;
  configure(ai);
  const result = await ai.run('tap');
  assert.equal(result.status, 'done');
  assert.equal(host.sent.length, 0, 'manual takeover during a slow response must still block dispatch');
  assert.ok(result.steps.some((s) => s.reason === 'epoch-changed'));
  assert.equal(ai.ticketMetrics['expired-ticket'] ?? 0, 0);
});

test('§15.1 fresh capture failure fails closed with no-frame (never reuses a previous frame)', async () => {
  let capCount = 0;
  const fA = makeFrame(1, 100);
  const plan = scriptedFetch([['tap 0.5 0.5'], ['done "ok"']]);
  const host = makeHost({
    fetch: plan,
    capture: () => {
      capCount += 1;
      return capCount === 2 ? null : fA; // only the pre-action fresh capture fails
    },
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  const result = await ai.run('tap');
  assert.equal(result.status, 'done');
  assert.equal(host.sent.length, 0);
  assert.ok(result.steps.some((s) => s.reason === 'no-frame'));
});

test('§15.1 black-frame: an all-black current frame rejects the action', async () => {
  const fBlack = makeFrame(2, 0);
  let capCount = 0;
  const plan = scriptedFetch([['tap 0.5 0.5'], ['done "ok"']]);
  const host = makeHost({
    fetch: plan,
    capture: () => (++capCount === 1 ? makeFrame(1, 100) : fBlack),
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  const result = await ai.run('tap');
  assert.equal(result.status, 'done');
  assert.equal(host.sent.length, 0);
  assert.ok(result.steps.some((s) => s.reason === 'black-frame'));
});

test('§15.1 stop() rotates the control epoch', async () => {
  const ai = new PhoneBeamAI(makeHost({ fetch: scriptedFetch([['done "x"']]) }), SSE);
  const before = ai.controlEpoch;
  ai.stop();
  assert.notEqual(ai.controlEpoch, before);
});

// ---------------------------------------------------------------------------
// P0-B guards
// ---------------------------------------------------------------------------

test('§15.2 RepeatGuard blocks the second identical unchanged tap and feeds correction text to the planner', async () => {
  const plan = scriptedFetch([['tap 0.5 0.5'], ['tap 0.5 0.5'], ['done "recovered"']]);
  let tick = 100;
  const host = makeHost({
    fetch: plan,
    capture: () => makeFrame(1, 100, { timestamp: (tick += 1) }),
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  const result = await ai.run('tap page');
  assert.equal(result.status, 'done');
  assert.equal(host.sent.length, 1, 'only the first tap is dispatched');
  assert.equal(result.blockedRepeats, 1);
  const blocked = result.steps.find((s) => s.reason === 'repeat-guard');
  assert.ok(blocked);
  assert.equal(blocked.verdict, 'deny');
  assert.equal(blocked.guard, 'repeat');
  assert.equal(blocked.sent, false);
  assert.ok(plan.prompts.some((p) => p.includes('Not done (RepeatGuard)')), 'correction text reaches the model context');
});

test('§15.2 RepeatGuard limit (2 blocks) ends the run with the RepeatGuard message', async () => {
  const plan = scriptedFetch([['tap 0.5 0.5', 'tap 0.5 0.5'], ['tap 0.5 0.5']]);
  const host = makeHost({
    fetch: plan,
    capture: () => makeFrame(1, 100, { timestamp: Date.now() }),
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  const result = await ai.run('tap page');
  assert.equal(result.status, 'error');
  assert.equal(result.error, 'repeat-guard');
  assert.equal(result.summary, REPEAT_MESSAGE);
  assert.equal(result.blockedRepeats, 2);
  assert.equal(host.sent.length, 1);
});

test('§15.2 LoopGuard blocks A -> B -> A -> B on an unchanged page', async () => {
  const plan = scriptedFetch([
    ['tap 0.1 0.1'],
    ['tap 0.9 0.9'],
    ['tap 0.1 0.1'],
    ['tap 0.9 0.9'],
    ['done "stopped loop"'],
  ]);
  const host = makeHost({
    fetch: plan,
    capture: () => makeFrame(1, 100, { timestamp: Date.now() }),
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  const result = await ai.run('ping pong');
  assert.equal(result.status, 'done');
  assert.equal(host.sent.length, 3, 'fourth ping-pong tap is blocked');
  assert.equal(result.blockedLoops, 1);
  const blocked = result.steps.find((s) => s.reason === 'loop-guard');
  assert.ok(blocked);
  assert.equal(blocked.guard, 'loop');
  assert.ok(plan.prompts.some((p) => p.includes('Not done (LoopGuard)')), 'LoopGuard correction reaches the planner');
  assert.ok(LOOP_MESSAGE.includes('A -> B -> A -> B'));
});

test('§15.2 same coordinates on genuinely different pages are not blocked by LoopGuard', async () => {
  const frameA = makeFrame(1, 100);
  const frameB = makeFrame(2, 230);
  let sent = 0;
  const plan = scriptedFetch([
    ['tap 0.1 0.1', 'tap 0.9 0.9', 'tap 0.1 0.1', 'tap 0.9 0.9'],
    ['done "ok"'],
  ]);
  const host = makeHost({
    fetch: plan,
    // Each dispatched action changes the page fingerprint, so A->B->A->B makes progress.
    capture: ({ sentCount }) => (sentCount === 0 ? frameA : makeFrame(3 + sentCount, 220)),
    onSend: () => { sent += 1; },
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai, { limits: { waitAfterActionMs: 500, maxTurns: 4 } });
  // use host getLatestFrame to expose the post-action changed page quickly
  host.getLatestFrame = () => {
    const f = sent >= 1 ? makeFrame(3, 240) : frameA;
    return { seq: f.seq, timestamp: Date.now(), width: 4, height: 4, gray: f.ticket.gray, frameGeneration: 0 };
  };
  const result = await ai.run('different pages');
  assert.equal(result.blockedLoops, 0, 'different pages must not trigger LoopGuard');
  assert.ok(result.steps.every((s) => s.reason !== 'loop-guard'));
});

// ---------------------------------------------------------------------------
// P1-A stable-frame settle
// ---------------------------------------------------------------------------

test('§15.3 settle wait returns only after a fresh changed frame and quiet window; timeout returns latest without replay', async () => {
  const f0 = makeFrame(1, 100);
  let cur = f0;
  let sentCount = 0;
  const plan = scriptedFetch([['tap 0.5 0.5'], ['done "ok"']]);
  const host = makeHost({
    fetch: plan,
    capture: () => cur,
    onSend: () => { sentCount += 1; cur = makeFrame(2, 180); },
  });
  host.getLatestFrame = () => ({ seq: cur.seq, timestamp: Date.now(), width: 4, height: 4, gray: cur.ticket.gray, frameGeneration: 0 });
  const ai = new PhoneBeamAI(host, SSE);
  // default waitAfterActionMs=1500 so the 320ms quiet window can complete
  ai.configure({ limits: { maxTurns: 3, maxConsecutiveNoChange: 99 } });
  const result = await ai.run('tap');
  assert.equal(result.status, 'done');
  assert.equal(sentCount, 1);
  const step = result.steps.find((s) => s.sent);
  assert.ok(step);
  assert.equal(step.changed, true);
  assert.equal(step.timedOut, false);
  assert.equal(step.settleReason, 'settled');

  // Timeout case: no new frames at all, action is not replayed.
  const host2 = makeHost({ fetch: scriptedFetch([['tap 0.5 0.5'], ['done "ok"']]), capture: () => f0 });
  host2.getLatestFrame = () => ({ seq: 1, timestamp: Date.now(), width: 4, height: 4, gray: f0.ticket.gray, frameGeneration: 0 });
  const ai2 = new PhoneBeamAI(host2, SSE);
  configure(ai2);
  const result2 = await ai2.run('tap');
  assert.equal(result2.status, 'done');
  const timed = result2.steps.find((s) => s.sent);
  assert.ok(timed);
  assert.equal(timed.timedOut, true);
  assert.equal(host2.sent.length, 1, 'timeout never replays the action');
});

// ---------------------------------------------------------------------------
// P1-B pagination / preciseScroll / pinch / type limit
// ---------------------------------------------------------------------------

test('§15.4.1 find_tap paginates with bounded scrolls, then locates and taps', async () => {
  let scrolled = false;
  const plan = scriptedFetch([['find_tap "Settings"'], ['done "ok"']]);
  const host = makeHost({
    fetch: plan,
    capture: () => makeFrame(1, 100, { timestamp: Date.now() }),
    uiTree: async () => (scrolled ? XML_SETTINGS : XML_EMPTY),
    onSend: (msg) => { if (msg && msg.type === 'scroll') scrolled = true; },
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  const result = await ai.run('find settings');
  assert.equal(result.status, 'done');
  const scrolls = host.sent.filter((m) => m.type === 'scroll');
  assert.equal(scrolls.length, 1, 'one bounded scroll finds the second page');
  assert.equal(scrolls[0].dy, -1);
  assert.ok(host.sent.some((m) => m.type === 'tap'));
  const step = result.steps.find((s) => s.cmd && s.cmd.type === 'find_tap');
  assert.ok(step);
  assert.equal(step.sent, true);
  assert.equal(step.scrolls, 1);
});

test('§15.4.1 find stops at the bottom without looping more than 5 scrolls', async () => {
  const plan = scriptedFetch([['find "Missing"'], ['done "ok"']]);
  const host = makeHost({
    fetch: plan,
    capture: () => makeFrame(1, 100, { timestamp: Date.now() }),
    uiTree: async () => XML_EMPTY,
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai, { findMaxScrolls: 5 });
  const result = await ai.run('find missing');
  const scrolls = host.sent.filter((m) => m.type === 'scroll');
  assert.ok(scrolls.length >= 1 && scrolls.length <= 5, `bounded scroll count (${scrolls.length})`);
  const step = result.steps.find((s) => s.cmd && s.cmd.type === 'find');
  assert.ok(step);
  assert.equal(step.verdict, 'deny');
  assert.ok(['bottom', 'revisited', 'not-found'].includes(step.reason));
});

test('§15.4.2 vertical AI scroll/swipe is clamped to 0.245 with the formula duration', async () => {
  const plan = scriptedFetch([['swipe 0.5 0.9 0.5 0.1 100'], ['done "ok"']]);
  const host = makeHost({
    fetch: plan,
    capture: () => makeFrame(1, 100, { timestamp: Date.now() }),
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  const result = await ai.run('scroll down');
  const swipe = host.sent.find((m) => m.type === 'swipe');
  assert.ok(swipe, 'clamped swipe dispatched');
  assert.ok(Math.abs(swipe.y2 - swipe.y1) <= 0.2450001, `delta ${Math.abs(swipe.y2 - swipe.y1)}`);
  assert.ok(swipe.duration_ms >= 280);
  assert.equal(result.status, 'done');
});

test('§15.4.2 preciseScroll=false disables the vertical clamp', async () => {
  const plan = scriptedFetch([['swipe 0.5 0.9 0.5 0.1 100'], ['done "ok"']]);
  const host = makeHost({ fetch: plan, capture: () => makeFrame(1, 100, { timestamp: Date.now() }) });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai, { preciseScroll: false });
  await ai.run('scroll');
  const swipe = host.sent.find((m) => m.type === 'swipe');
  assert.ok(swipe);
  assert.ok(Math.abs(swipe.y2 - swipe.y1) > 0.5);
});

test('§15.4.3 pinch: Android sends pinch control; iOS without capability rejects pinch-unsupported and hides it from prompt', async () => {
  // Android supports pinch.
  const planA = scriptedFetch([['pinch 0.5 0.5 0.4 0.2'], ['done "ok"']]);
  const hostA = makeHost({
    fetch: planA,
    capture: () => makeFrame(1, 100, { timestamp: Date.now() }),
    state: () => ({ state: 'streaming', platform: 'android', gestures: ['tap', 'swipe', 'long_press', 'pinch'] }),
  });
  const aiA = new PhoneBeamAI(hostA, SSE);
  configure(aiA);
  const resA = await aiA.run('zoom');
  assert.equal(resA.status, 'done');
  const pinch = hostA.sent.find((m) => m.type === 'pinch');
  assert.ok(pinch, 'pinch control dispatched on Android');
  assert.equal(pinch.cx, 0.5);
  assert.equal(pinch.cy, 0.5);
  assert.equal(pinch.r1, 0.4);
  assert.equal(pinch.r2, 0.2);
  assert.equal(pinch.duration_ms, 360);
  assert.ok(planA.prompts.some((p) => p.includes('pinch CX CY R1 R2')));

  // iOS lacks pinch capability.
  const planI = scriptedFetch([['pinch 0.5 0.5 0.4 0.2'], ['done "ok"']]);
  const hostI = makeHost({
    fetch: planI,
    capture: () => makeFrame(1, 100, { timestamp: Date.now() }),
    state: () => ({ state: 'streaming', platform: 'ios', gestures: ['tap', 'swipe', 'long_press'] }),
  });
  const aiI = new PhoneBeamAI(hostI, SSE);
  configure(aiI);
  const resI = await aiI.run('zoom');
  assert.equal(resI.status, 'done');
  assert.equal(hostI.sent.filter((m) => m.type === 'pinch').length, 0);
  assert.ok(resI.steps.some((s) => s.reason === 'pinch-unsupported'));
  assert.ok(planI.prompts.every((p) => !p.includes('pinch CX CY R1 R2')), 'iOS prompt hides pinch');
});

test('§15.4.4 AI type >128 UTF-16 and newline/control characters are rejected', async () => {
  const long = 'a'.repeat(129);
  const plan = scriptedFetch([[`type "${long}"`, 'type "line1\\nline2"'], ['done "ok"']]);
  const host = makeHost({ fetch: plan, capture: () => makeFrame(1, 100, { timestamp: Date.now() }) });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  const result = await ai.run('type');
  assert.equal(result.status, 'done');
  assert.equal(host.sent.length, 0, 'no invalid text is sent');
  assert.ok(result.steps.some((s) => /128/.test(s.reason || '')), 'overlong error mentions 128 code units');
  assert.ok(result.steps.some((s) => /control|newline|multiline/i.test(s.reason || '')), 'control-char error recorded');
});

// ---------------------------------------------------------------------------
// P2 default-off / opt-in wiring
// ---------------------------------------------------------------------------

test('§15.5–15.7 default-off P2: zero memory/debug network calls, prompt image untouched', async () => {
  const fetchCalls = [];
  const host = makeHost({
    fetch: async (url, opts) => {
      fetchCalls.push(String(url));
      return sseResponse(['done "ok"']);
    },
    capture: () => makeFrame(1, 100, { timestamp: Date.now() }),
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai);
  await ai.run('ping', { mode: 'dry-run' });
  assert.ok(fetchCalls.every((u) => u.includes('/chat/completions')), 'no memory/debug endpoints contacted by default');
  assert.equal(ai.config.annotate, 'none');
  assert.equal(ai.config.memory.enabled, false);
  assert.equal(ai.config.debugArtifacts.enabled, false);
});

test('§15.6–15.7 opt-in memory loads notes; opt-in debug artifacts posts step files without secrets', async () => {
  const urls = [];
  const posted = [];
  const fetchImpl = async (url, opts) => {
    const u = String(url);
    urls.push(u);
    if (u.startsWith('/ai/memory')) {
      return { ok: true, status: 200, json: async () => ({ entries: [{ page: 'settings', summary: 'Display is row 2', lines: ['tap row 2'] }] }), text: async () => JSON.stringify({ entries: [{ page: 'settings', summary: 'Display is row 2', lines: ['tap row 2'] }] }) };
    }
    if (u === '/ai/debug-artifacts') {
      posted.push(JSON.parse(opts.body));
      return { ok: true, status: 200, text: async () => '{}' };
    }
    return sseResponse(['tap 0.5 0.5', 'say "hi"', 'done "ok"']);
  };
  const host = makeHost({
    fetch: fetchImpl,
    uiTree: async () => XML_SETTINGS,
    capture: () => makeFrame(1, 100, { timestamp: Date.now() }),
  });
  const ai = new PhoneBeamAI(host, SSE);
  configure(ai, { memory: { enabled: true }, debugArtifacts: { enabled: true } });
  const result = await ai.run('open settings');
  assert.equal(result.status, 'done');
  assert.ok(urls.some((u) => u.startsWith('/ai/memory')), 'memory endpoint queried when explicitly enabled');
  const files = posted.map((p) => p.file);
  assert.ok(files.includes('actions.json') && files.includes('metrics.json'), 'debug run writes actions/metrics JSON');
  assert.ok(files.some((f) => /^step-\d+-before\.jpg$/.test(f)), 'debug run writes before screenshot');
  assert.ok(files.some((f) => /^step-\d+-after\.jpg$/.test(f)), 'debug run writes after screenshot');
  for (const p of posted) {
    if (p.file.endsWith('.json')) assert.doesNotMatch(p.data, /sk-test/, 'API key is not posted in debug artifacts');
  }
});