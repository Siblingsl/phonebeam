import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runFindPagination, DEFAULT_MAX_SCROLLS } from '../src/web/ai/find.js';

const TARGET = { x: 0.5, y: 0.5, label: 'Wi-Fi' };

/**
 * Build a hooks object from a queue of locate results and a queue of frame
 * fingerprints. Empty queues keep returning null / the last frame.
 */
function makeHooks({ locateQueue = [], frames = [], safetyCheck, onAttempt, maxScrolls }) {
  const locate = async () => locateQueue.length ? locateQueue.shift() : null;
  const scrollAndWait = async () => frames.length ? frames.shift() : 'stuck';
  return { locate, scrollAndWait, safetyCheck, onAttempt, maxScrolls };
}

test('DEFAULT_MAX_SCROLLS is 5', () => {
  assert.equal(DEFAULT_MAX_SCROLLS, 5);
});

test('finds target on the current page without scrolling', async () => {
  const r = await runFindPagination(makeHooks({ locateQueue: [TARGET] }));
  assert.equal(r.found, true);
  assert.equal(r.located, TARGET);
  assert.equal(r.scrolls, 0);
  assert.equal(r.attempts, 1);
  assert.equal(r.source, 'current-page');
  assert.equal(r.reason, undefined);
});

test('long list: found within the 5-scroll bound and reports scrolls/source', async () => {
  // Page 1: miss; page 2: miss; page 3: hit.
  const r = await runFindPagination(makeHooks({
    locateQueue: [null, null, TARGET],
    frames: ['page-2', 'page-3'],
  }));
  assert.equal(r.found, true);
  assert.equal(r.located, TARGET);
  assert.equal(r.scrolls, 2);
  assert.equal(r.attempts, 3);
  assert.equal(r.source, 'scrolled');
});

test('stops early at the bottom when the page no longer changes', async () => {
  const r = await runFindPagination(makeHooks({
    locateQueue: [null, null],
    frames: ['page-2', 'page-2'],
  }));
  assert.equal(r.found, false);
  assert.equal(r.reason, 'bottom');
  assert.equal(r.located, null);
  assert.equal(r.scrolls, 2);
});

test('stops early when a previously seen page reappears (revisited)', async () => {
  const r = await runFindPagination(makeHooks({
    locateQueue: [null, null, null],
    frames: ['page-2', 'page-3', 'page-2'],
  }));
  assert.equal(r.found, false);
  assert.equal(r.reason, 'revisited');
  assert.equal(r.located, null);
  assert.equal(r.scrolls, 3);
});

test('exactly 5 scrolls with no hit → not-found', async () => {
  const r = await runFindPagination(makeHooks({
    locateQueue: Array(6).fill(null),
    frames: ['p1', 'p2', 'p3', 'p4', 'p5'],
  }));
  assert.equal(r.found, false);
  assert.equal(r.reason, 'not-found');
  assert.equal(r.scrolls, 5);
  assert.equal(r.attempts, 6);
});

test('safetyCheck deny blocks the target and returns no clickable located', async () => {
  const safetyCheck = async () => ({ verdict: 'deny', reason: 'risk-word:删除' });
  const r = await runFindPagination(makeHooks({
    locateQueue: [TARGET],
    safetyCheck,
  }));
  assert.equal(r.found, false);
  assert.equal(r.reason, 'unsafe');
  assert.equal(r.located, null);

  // After a miss on page 1, a denied hit on page 2 still blocks.
  const r2 = await runFindPagination(makeHooks({
    locateQueue: [null, TARGET],
    frames: ['p2'],
    safetyCheck,
  }));
  assert.equal(r2.found, false);
  assert.equal(r2.reason, 'unsafe');
  assert.equal(r2.located, null);
});

test('safetyCheck allow / confirm passes the target through', async () => {
  const allow = await runFindPagination(makeHooks({
    locateQueue: [TARGET],
    safetyCheck: async () => ({ verdict: 'allow' }),
  }));
  assert.equal(allow.found, true);
  assert.equal(allow.located, TARGET);

  const confirm = await runFindPagination(makeHooks({
    locateQueue: [TARGET],
    safetyCheck: async () => ({ verdict: 'confirm' }),
  }));
  assert.equal(confirm.found, true);
  assert.equal(confirm.located, TARGET);
});

test('exceptions in locate stop safely with reason error', async () => {
  const hooks = makeHooks({});
  hooks.locate = async () => { throw new Error('locator boom'); };
  const r = await runFindPagination(hooks);
  assert.equal(r.found, false);
  assert.equal(r.reason, 'error');
  assert.equal(r.located, null);
  assert.ok(r.error instanceof Error);
});

test('exceptions in scrollAndWait stop safely with reason error', async () => {
  const hooks = makeHooks({ locateQueue: [null] });
  hooks.scrollAndWait = async () => { throw new Error('scroll boom'); };
  const r = await runFindPagination(hooks);
  assert.equal(r.found, false);
  assert.equal(r.reason, 'error');
  assert.equal(r.located, null);
  assert.ok(r.error instanceof Error);
});

test('onAttempt fires once per locate attempt with attempt/scrolls/located', async () => {
  const attempts = [];
  const r = await runFindPagination(makeHooks({
    locateQueue: [null, TARGET],
    frames: ['p2'],
    onAttempt: (info) => attempts.push(info),
  }));
  assert.equal(r.found, true);
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0].attempt, 1);
  assert.equal(attempts[0].scrolls, 0);
  assert.equal(attempts[0].located, null);
  assert.equal(attempts[1].attempt, 2);
  assert.equal(attempts[1].scrolls, 1);
  assert.equal(attempts[1].located, TARGET);
});

test('custom maxScrolls bounds the loop', async () => {
  const r = await runFindPagination(makeHooks({
    locateQueue: Array(4).fill(null),
    frames: ['a', 'b'],
    maxScrolls: 2,
  }));
  assert.equal(r.found, false);
  assert.equal(r.reason, 'not-found');
  assert.equal(r.scrolls, 2);
});

test('custom isSamePage controls bottom vs revisited classification', async () => {
  // Treat every fingerprint as the same page → second repeat is bottom.
  const r = await runFindPagination(makeHooks({
    locateQueue: [null, null],
    frames: ['p2', 'p2'],
    isSamePage: () => true,
  }));
  assert.equal(r.reason, 'bottom');
});
