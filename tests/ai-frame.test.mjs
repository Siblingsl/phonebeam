import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normRotation,
  displaySize,
  rotateFromFrame,
  rotateToFrame,
  snapshotPointToNorm,
  rgbaToGray,
  meanAbsDiff,
  FrameGate,
} from '../src/web/ai/frame.js';

const approx = (a, b) => Math.abs(a - b) < 1e-9;

test('normRotation snaps to 0/90/180/270', () => {
  assert.equal(normRotation(0), 0);
  assert.equal(normRotation(90), 90);
  assert.equal(normRotation(180), 180);
  assert.equal(normRotation(270), 270);
  assert.equal(normRotation(45), 90);
  assert.equal(normRotation(350), 0);
  assert.equal(normRotation(-90), 270);
});

test('displaySize swaps dimensions at 90/270', () => {
  assert.deepEqual(displaySize(100, 200, 0), { width: 100, height: 200 });
  assert.deepEqual(displaySize(100, 200, 180), { width: 100, height: 200 });
  assert.deepEqual(displaySize(100, 200, 90), { width: 200, height: 100 });
  assert.deepEqual(displaySize(100, 200, 270), { width: 200, height: 100 });
});

test('rotation formulas match contract', () => {
  assert.deepEqual(rotateFromFrame(0.2, 0.3, 0), { x: 0.2, y: 0.3 });
  assert.deepEqual(rotateFromFrame(0.2, 0.3, 90), { x: 1 - 0.3, y: 0.2 });
  assert.deepEqual(rotateFromFrame(0.2, 0.3, 180), { x: 1 - 0.2, y: 1 - 0.3 });
  assert.deepEqual(rotateFromFrame(0.2, 0.3, 270), { x: 0.3, y: 1 - 0.2 });

  assert.deepEqual(rotateToFrame(0.5, 0.6, 90), { x: 0.6, y: 1 - 0.5 });
  assert.deepEqual(rotateToFrame(0.5, 0.6, 270), { x: 1 - 0.6, y: 0.5 });
});

test('rotateFromFrame/rotateToFrame round-trip for all four directions', () => {
  const points = [[0.1, 0.2], [0.5, 0.5], [0.9, 0.1], [0.3, 0.7], [0.0, 0.0]];
  for (const r of [0, 90, 180, 270]) {
    for (const [u, v] of points) {
      const d = rotateFromFrame(u, v, r);
      const back = rotateToFrame(d.x, d.y, r);
      assert.ok(approx(back.x, u), `x r=${r}`);
      assert.ok(approx(back.y, v), `y r=${r}`);
    }
  }
});

test('snapshotPointToNorm clamps to 0..1 (display-oriented snapshot)', () => {
  assert.deepEqual(snapshotPointToNorm(50, 60, 100, 200), { x: 0.5, y: 0.3 });
  assert.deepEqual(snapshotPointToNorm(-5, 300, 100, 200), { x: 0, y: 1 });
  assert.deepEqual(snapshotPointToNorm(150, 50, 100, 200), { x: 1, y: 0.25 });
});

test('rgbaToGray uses 601 luma and meanAbsDiff compares arrays', () => {
  const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]);
  const gray = rgbaToGray(rgba);
  assert.equal(gray.length, 2);
  assert.equal(gray[0], Math.round(0.299 * 255));
  assert.equal(gray[1], Math.round(0.587 * 255));

  const a = Uint8Array.from({ length: 8 }, () => 100);
  const b = Uint8Array.from({ length: 8 }, (_, i) => (i < 4 ? 104 : 96));
  assert.equal(meanAbsDiff(a, a), 0);
  assert.ok(Math.abs(meanAbsDiff(a, b) - 4) < 1e-9);
  assert.equal(meanAbsDiff(new Uint8Array(0), a), 0);
});

const grayOf = (v) => Uint8Array.from({ length: 16 }, () => v);

function captureSequence(frames) {
  let i = 0;
  return async () => frames[Math.min(i++, frames.length - 1)];
}

test('FrameGate: first frame sent, identical frame filtered, changed frame passes', async () => {
  const g0 = grayOf(100);
  const g1 = Uint8Array.from({ length: 16 }, (_, i) => (i < 8 ? 120 : 100));
  const frames = [
    { dataUrl: 'a', width: 100, height: 200, rotation: 0, seq: 1, gray: g0 },
    { dataUrl: 'b', width: 100, height: 200, rotation: 0, seq: 2, gray: g0 },
    { dataUrl: 'c', width: 100, height: 200, rotation: 0, seq: 3, gray: g1 },
  ];
  const gate = new FrameGate({ capture: captureSequence(frames) });

  const first = await gate.observe();
  assert.equal(first.sent, true);
  assert.equal(first.reason, 'first');

  const same = await gate.observe();
  assert.equal(same.sent, false);
  assert.equal(same.frame, null);

  const changed = await gate.observe();
  assert.equal(changed.sent, true);
  assert.equal(changed.reason, 'changed');
  assert.equal(changed.changed, true);
});

test('FrameGate: heartbeat sends an otherwise static frame', async () => {
  let clock = 0;
  const g = grayOf(100);
  const frame = { dataUrl: 'a', width: 100, height: 200, rotation: 0, seq: 1, gray: g };
  const gate = new FrameGate({
    capture: async () => frame,
    now: () => clock,
    heartbeatMs: 2000,
  });

  const first = await gate.observe();
  assert.equal(first.sent, true);

  clock = 2100;
  const hb = await gate.observe();
  assert.equal(hb.sent, true);
  assert.equal(hb.reason, 'heartbeat');
  assert.equal(hb.heartbeat, true);
});

test('FrameGate: rotation/size/seq regression resets baseline', async () => {
  const g = grayOf(100);
  const frames = [
    { dataUrl: 'a', width: 100, height: 200, rotation: 0, seq: 1, gray: g },
    { dataUrl: 'b', width: 200, height: 100, rotation: 90, seq: 2, gray: g },
  ];
  const gate = new FrameGate({ capture: captureSequence(frames) });
  await gate.observe();
  const reset = await gate.observe();
  assert.equal(reset.sent, true);
  assert.equal(reset.reason, 'rotation-reset');
});

test('FrameGate.waitForChange detects change and times out', async () => {
  const g0 = grayOf(100);
  const g1 = Uint8Array.from({ length: 16 }, (_, i) => (i < 8 ? 130 : 100));
  let n = 0;
  const seqs = [1, 2, 3];
  const grays = [g0, g0, g1];
  const capture = async () => {
    const f = { seq: seqs[Math.min(n, 2)], gray: grays[Math.min(n, 2)], width: 100, height: 200, rotation: 0 };
    n++;
    return f;
  };
  const gate = new FrameGate({ capture, now: () => Date.now() });

  const okRes = await gate.waitForChange({ prevSeq: 1, timeoutMs: 500, pollMs: 5 });
  assert.equal(okRes.changed, true);
  assert.equal(okRes.timedOut, false);
  assert.equal(okRes.seq, 3);
  assert.ok(okRes.diff >= 2.0);

  // Static screen → timeout with latest frame retained.
  n = 0;
  const staticCapture = async () => ({ seq: 2, gray: g0, width: 100, height: 200, rotation: 0 });
  const staticGate = new FrameGate({ capture: staticCapture });
  const to = await staticGate.waitForChange({ prevSeq: 2, timeoutMs: 60, pollMs: 10 });
  assert.equal(to.changed, false);
  assert.equal(to.timedOut, true);
  assert.ok(to.frame);
});

test('FrameGate.waitForStable waits for consecutive equal frames', async () => {
  const gA = grayOf(100);
  const gB = Uint8Array.from({ length: 16 }, (_, i) => (i < 8 ? 160 : 100));
  const seq = [gA, gB, gB, gB, gB];
  let i = 0;
  const gate = new FrameGate({ capture: async () => ({ seq: ++i, gray: seq[Math.min(i - 1, seq.length - 1)], width: 100, height: 200, rotation: 0 }) });
  const res = await gate.waitForStable({ timeoutMs: 300, pollMs: 5 });
  assert.equal(res.stable, true);
  assert.ok(i >= 3, `should need at least 3 captures, got ${i}`);

  let flip = 0;
  const busy = new FrameGate({ capture: async () => ({ seq: ++flip, gray: (flip % 2 ? gA : gB), width: 100, height: 200, rotation: 0 }) });
  const to = await busy.waitForStable({ timeoutMs: 40, pollMs: 5, minDiff: 0.5 });
  assert.equal(to.stable, false);
});

test('FrameGate.reset clears baseline state', async () => {
  const g = grayOf(100);
  const frame = { dataUrl: 'a', width: 100, height: 200, rotation: 0, seq: 1, gray: g };
  const gate = new FrameGate({ capture: async () => frame });
  await gate.observe();
  assert.ok(gate.last);
  gate.reset();
  assert.equal(gate.last, null);
  assert.equal(gate.lastGray, null);
});
