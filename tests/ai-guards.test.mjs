import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  POINT_TOL,
  SWIPE_TOL,
  REPEAT_MESSAGE,
  LOOP_MESSAGE,
  simpleHash,
  makeActionSignature,
  actionsSame,
  pageFingerprint,
  frameFingerprint,
  fingerprintDistance,
  isSamePage,
  RepetitionGuard,
  LoopGuard,
  ActionGuards,
} from '../src/web/ai/guards.js';

// ---------------------------------------------------------------------------
// Fixtures: small synthetic grayscale thumbnails
// ---------------------------------------------------------------------------

const W = 20;
const H = 40;

function makeGray(variant) {
  const gray = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    let v = 100;
    if (variant === 1 && i < (W * H) / 2) v = 160;
    else if (variant === 2 && i < (W * H) / 2) v = 40;
    gray[i] = v;
  }
  return gray;
}

const fp = (variant = 0) => ({ gray: makeGray(variant), width: W, height: H, ignoreTop: 0.05 });

// ---------------------------------------------------------------------------
// Action signatures
// ---------------------------------------------------------------------------

test('point signature clusters within 0.035 tolerance, splits beyond it', () => {
  const p1 = makeActionSignature({ type: 'tap', x: 0.5, y: 0.5 });
  const inside = makeActionSignature({ type: 'tap', x: 0.5 + POINT_TOL - 0.001, y: 0.5 });
  const outside = makeActionSignature({ type: 'tap', x: 0.5 + POINT_TOL + 0.001, y: 0.5 });
  assert.equal(actionsSame(p1, inside), true);
  assert.equal(actionsSame(p1, outside), false);
});

test('point tap and long_press are different actions', () => {
  const tap = makeActionSignature({ type: 'tap', x: 0.5, y: 0.5 });
  const long = makeActionSignature({ type: 'long_press', x: 0.5, y: 0.5, duration_ms: 650 });
  assert.equal(actionsSame(tap, long), false);
});

test('swipe signature clusters four endpoints within 0.05 tolerance', () => {
  const s1 = makeActionSignature({ type: 'swipe', x1: 0.2, y1: 0.3, x2: 0.7, y2: 0.6 });
  const s2 = makeActionSignature({ type: 'swipe', x1: 0.24, y1: 0.3, x2: 0.74, y2: 0.6 });
  const s3 = makeActionSignature({ type: 'swipe', x1: 0.3, y1: 0.3, x2: 0.7, y2: 0.6 });
  assert.equal(actionsSame(s1, s2), true);
  assert.equal(actionsSame(s1, s3), false);
  void SWIPE_TOL;
});

test('key names match exactly (case-insensitive), text matches by stable hash', () => {
  const back1 = makeActionSignature({ type: 'key', name: 'BACK' });
  const back2 = makeActionSignature({ type: 'key', name: 'back' });
  const home = makeActionSignature({ type: 'key', name: 'home' });
  assert.equal(actionsSame(back1, back2), true);
  assert.equal(actionsSame(back1, home), false);

  const t1 = makeActionSignature({ type: 'type', text: 'hello' });
  const t2 = makeActionSignature({ type: 'type', text: 'hello' });
  const t3 = makeActionSignature({ type: 'type', text: 'world' });
  assert.equal(actionsSame(t1, t2), true);
  assert.equal(actionsSame(t1, t3), false);
  assert.equal(t1.hash, simpleHash('hello'));
  // Same text must hash identically across calls (no crypto, no randomness).
  assert.equal(simpleHash('repeat me'), simpleHash('repeat me'));
});

test('find_tap resolves to a point signature once coordinates are known', () => {
  const found = makeActionSignature({ type: 'find_tap', description: 'Wi-Fi', x: 0.4, y: 0.5 });
  const tap = makeActionSignature({ type: 'tap', x: 0.42, y: 0.5 });
  const unresolved = makeActionSignature({ type: 'find_tap', description: 'Wi-Fi' });
  assert.equal(actionsSame(found, tap), true);
  assert.equal(actionsSame(found, unresolved), false);
});

test('pinch signature clusters center and radii within tolerance', () => {
  const p1 = makeActionSignature({ type: 'pinch', cx: 0.5, cy: 0.5, r1: 0.1, r2: 0.3 });
  const p2 = makeActionSignature({ type: 'pinch', cx: 0.52, cy: 0.5, r1: 0.12, r2: 0.3 });
  const p3 = makeActionSignature({ type: 'pinch', cx: 0.7, cy: 0.5, r1: 0.1, r2: 0.3 });
  assert.equal(actionsSame(p1, p2), true);
  assert.equal(actionsSame(p1, p3), false);
});

// ---------------------------------------------------------------------------
// Page fingerprints
// ---------------------------------------------------------------------------

test('fingerprint distance is 0 for the same page and large for a different page', () => {
  assert.equal(fingerprintDistance(fp(0), fp(0)), 0);
  const diff = fingerprintDistance(fp(0), fp(1));
  assert.ok(diff > 6, `expected distance > 6, got ${diff}`);
  assert.equal(isSamePage(fp(0), fp(0)), true);
  assert.equal(isSamePage(fp(0), fp(1)), false);
});

test('fingerprint distance is Infinity for missing or mismatched sizes', () => {
  assert.equal(fingerprintDistance(null, fp(0)), Infinity);
  const small = { gray: new Uint8Array(4), width: 2, height: 2 };
  assert.equal(fingerprintDistance(small, fp(0)), Infinity);
});

test('pageFingerprint accepts RGBA input and downscales to a thumbnail', () => {
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    rgba[i * 4] = 200;
    rgba[i * 4 + 1] = 100;
    rgba[i * 4 + 2] = 50;
    rgba[i * 4 + 3] = 255;
  }
  const f = pageFingerprint(rgba, W, H, { maxEdge: 280 });
  assert.ok(f.width <= W && f.height <= H);
  assert.equal(f.gray.length, f.width * f.height);
  const fromFrame = frameFingerprint({ data: rgba, width: W, height: H });
  assert.ok(fromFrame);
  assert.equal(fingerprintDistance(f, fromFrame), 0);
  assert.equal(frameFingerprint(null), null);
});

// ---------------------------------------------------------------------------
// RepetitionGuard
// ---------------------------------------------------------------------------

test('RepeatGuard blocks the second identical action that left the screen unchanged', () => {
  const g = new ActionGuards();
  const base = fp(0);
  const tapA = { type: 'tap', x: 0.5, y: 0.5 };

  let r = g.evaluate({ cmd: tapA, pageBefore: base, pageAfter: base });
  assert.equal(r.block, false);

  r = g.evaluate({ cmd: tapA, pageBefore: base, pageAfter: base });
  assert.equal(r.block, true);
  assert.equal(r.reason, 'repeat');
  assert.equal(r.message, REPEAT_MESSAGE);
  assert.equal(g.blockedRepeats, 1);
  assert.equal(g.blockedLoops, 0);
});

test('RepeatGuard does not block when the previous action changed the page', () => {
  const g = new ActionGuards();
  const base = fp(0);
  const other = fp(1);
  const tapA = { type: 'tap', x: 0.5, y: 0.5 };

  g.evaluate({ cmd: tapA, pageBefore: base, pageAfter: other });
  const r = g.evaluate({ cmd: tapA, pageBefore: other, pageAfter: other });
  assert.equal(r.block, false);
});

test('standalone RepetitionGuard records blocked repeats', () => {
  const guard = new RepetitionGuard();
  const base = fp(0);
  const tapA = { type: 'tap', x: 0.5, y: 0.5 };
  guard.evaluate({ cmd: tapA, pageBefore: base, pageAfter: base });
  const r = guard.evaluate({ cmd: tapA, pageBefore: base, pageAfter: base });
  assert.equal(r.block, true);
  assert.equal(guard.blockedRepeats, 1);
});

// ---------------------------------------------------------------------------
// LoopGuard
// ---------------------------------------------------------------------------

test('LoopGuard blocks A -> B -> A -> B with no page progress', () => {
  const g = new ActionGuards();
  const base = fp(0);
  const A = { type: 'tap', x: 0.2, y: 0.3 };
  const B = { type: 'tap', x: 0.7, y: 0.6 };

  g.evaluate({ cmd: A, pageBefore: base });
  g.evaluate({ cmd: B, pageBefore: base });
  g.evaluate({ cmd: A, pageBefore: base });
  const r = g.evaluate({ cmd: B, pageBefore: base });

  assert.equal(r.block, true);
  assert.equal(r.reason, 'loop');
  assert.equal(r.message, LOOP_MESSAGE);
  assert.equal(g.blockedLoops, 1);
});

test('LoopGuard does not flag the same coordinates on genuinely different pages', () => {
  const g = new ActionGuards();
  const base = fp(0);
  const other = fp(1);
  const A = { type: 'tap', x: 0.2, y: 0.3 };
  const B = { type: 'tap', x: 0.7, y: 0.6 };

  g.evaluate({ cmd: A, pageBefore: base });
  g.evaluate({ cmd: B, pageBefore: other });
  g.evaluate({ cmd: A, pageBefore: other });
  const r = g.evaluate({ cmd: B, pageBefore: other });
  assert.equal(r.block, false);
});

test('standalone LoopGuard records blocked loops', () => {
  const guard = new LoopGuard();
  const base = fp(0);
  const A = { type: 'tap', x: 0.2, y: 0.3 };
  const B = { type: 'tap', x: 0.7, y: 0.6 };
  guard.evaluate({ cmd: A, pageBefore: base });
  guard.evaluate({ cmd: B, pageBefore: base });
  guard.evaluate({ cmd: A, pageBefore: base });
  const r = guard.evaluate({ cmd: B, pageBefore: base });
  assert.equal(r.block, true);
  assert.equal(guard.blockedLoops, 1);
});

// ---------------------------------------------------------------------------
// Combined guard: block budget and reset
// ---------------------------------------------------------------------------

test('ActionGuards reaches limitReached after maxBlocks blocks', () => {
  const g = new ActionGuards({ maxBlocks: 2 });
  const base = fp(0);
  const tapA = { type: 'tap', x: 0.5, y: 0.5 };

  g.evaluate({ cmd: tapA, pageBefore: base, pageAfter: base });
  const r1 = g.evaluate({ cmd: tapA, pageBefore: base, pageAfter: base });
  const r2 = g.evaluate({ cmd: tapA, pageBefore: base, pageAfter: base });

  assert.equal(r1.block, true);
  assert.equal(r1.limitReached, false);
  assert.equal(r2.block, true);
  assert.equal(r2.limitReached, true);
  assert.equal(r2.limitReason, 'repeat');
  assert.equal(g.limitReached, true);
  assert.equal(g.limitReason, 'repeat');
});

test('reset clears history, counters and limit state', () => {
  const g = new ActionGuards({ maxBlocks: 2 });
  const base = fp(0);
  const tapA = { type: 'tap', x: 0.5, y: 0.5 };
  g.evaluate({ cmd: tapA, pageBefore: base, pageAfter: base });
  g.evaluate({ cmd: tapA, pageBefore: base, pageAfter: base });
  g.reset();
  assert.equal(g.blockedRepeats, 0);
  assert.equal(g.blockedLoops, 0);
  assert.equal(g.limitReached, false);
  assert.equal(g.limitReason, null);

  // After reset the same action runs again rather than being carried over.
  const r = g.evaluate({ cmd: tapA, pageBefore: base, pageAfter: base });
  assert.equal(r.block, false);
});

test('recordResult attaches the settled post-action fingerprint to the last action', () => {
  const g = new ActionGuards();
  const base = fp(0);
  const other = fp(1);
  const tapA = { type: 'tap', x: 0.5, y: 0.5 };
  g.evaluate({ cmd: tapA, pageBefore: base });
  g.recordResult(other);
  // Previous action did change the page → repeat must not fire.
  const r = g.evaluate({ cmd: tapA, pageBefore: other, pageAfter: other });
  assert.equal(r.block, false);
});
