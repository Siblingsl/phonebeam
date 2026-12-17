import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  waitSettled,
  frameToGray,
  regionMAD,
  isBlackRegion,
} from '../src/web/ai/settle.js';

// ---------------------------------------------------------------------------
// Fixtures / scripted runner
// ---------------------------------------------------------------------------

const W = 20;
const H = 40;

const solid = (v) => Uint8Array.from({ length: W * H }, () => v);
/** Column-wise split: left half = `left`, right half = `right`. */
const colFlip = (left, right) =>
  Uint8Array.from({ length: W * H }, (_, i) => ((i % W) < W / 2 ? left : right));

function makeFrame(seq, gray, extra = {}) {
  return {
    seq,
    timestamp: extra.timestamp ?? 0,
    width: extra.width ?? W,
    height: extra.height ?? H,
    frameGeneration: extra.generation ?? 1,
    gray,
    ...extra,
  };
}

function makeClock(start = 0) {
  return {
    value: start,
    now() { return this.value; },
    sleep(ms) { this.value += ms; },
  };
}

/**
 * Run waitSettled against a scripted frame list with a fake clock.
 * @param {object[]} frames
 * @param {object} opts
 */
async function run(frames, opts = {}) {
  let i = 0;
  const clock = makeClock(opts.start ?? 0);
  return waitSettled({
    getFrame: async () => frames[Math.min(i++, frames.length - 1)],
    afterSeq: opts.afterSeq ?? null,
    afterTimestamp: opts.afterTimestamp ?? null,
    baseline: opts.baseline ?? null,
    minChangeMAD: opts.minChangeMAD ?? 2.2,
    settleQuietMs: opts.settleQuietMs ?? 320,
    quietDiff: opts.quietDiff ?? 0.6,
    timeoutMs: opts.timeoutMs ?? 500,
    ignoreTop: opts.ignoreTop ?? 0.05,
    roi: opts.roi ?? null,
    pollMs: opts.pollMs ?? 50,
    now: clock.now.bind(clock),
    sleep: clock.sleep.bind(clock),
  });
}

// ---------------------------------------------------------------------------
// Frame validation helpers
// ---------------------------------------------------------------------------

test('frameToGray accepts gray and RGBA inputs, rejects mismatched data', () => {
  const gray = solid(100);
  const fromGray = frameToGray({ gray, width: W, height: H });
  assert.equal(fromGray.width, W);
  assert.equal(fromGray.height, H);

  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    rgba[i * 4] = 200;
    rgba[i * 4 + 1] = 100;
    rgba[i * 4 + 2] = 50;
  }
  const fromRgba = frameToGray({ data: rgba, width: W, height: H });
  assert.equal(fromRgba.gray.length, W * H);
  assert.equal(frameToGray(null), null);
  assert.equal(frameToGray({ width: W, height: H }), null);
});

test('isBlackRegion detects black frames and regionMAD honors the ROI', () => {
  const black = { gray: solid(0), width: W, height: H };
  const lit = { gray: solid(100), width: W, height: H };
  assert.equal(isBlackRegion(black), true);
  assert.equal(isBlackRegion(lit), false);

  const roi = { x: 0, y: 0, w: 0.5, h: 1 };
  const outside = { gray: colFlip(100, 160), width: W, height: H }; // left 100, right 160
  const inside = { gray: colFlip(160, 100), width: W, height: H };  // left 160, right 100
  assert.equal(regionMAD(lit, outside, roi) < 0.6, true);
  assert.ok(regionMAD(lit, inside, roi) > 6);
});

// ---------------------------------------------------------------------------
// Wait state machine
// ---------------------------------------------------------------------------

test('pre-action stale frames are ignored; the first fresh changed frame settles', async () => {
  const baseline = makeFrame(0, solid(80));
  const frames = [
    makeFrame(1, solid(80), { timestamp: 0 }),   // stale: seq <= afterSeq
    makeFrame(2, solid(120), { timestamp: 100 }), // change vs baseline
    makeFrame(3, solid(120), { timestamp: 150 }), // quiet repeat
    makeFrame(3, solid(120), { timestamp: 200 }),
  ];
  const res = await run(frames, { afterSeq: 1, baseline });
  assert.equal(res.ok, true);
  assert.equal(res.settled, true);
  assert.equal(res.changed, true);
  assert.equal(res.timedOut, false);
  assert.equal(res.frame.seq, 3);
});

test('first post-action frame still animating: keep waiting through the transition', async () => {
  const baseline = makeFrame(0, solid(80));
  const frames = [
    makeFrame(1, solid(80), { timestamp: 0 }),
    makeFrame(2, solid(120), { timestamp: 100 }), // change
    makeFrame(3, solid(180), { timestamp: 150 }), // animation: big diff resets quiet timer
    makeFrame(4, solid(180), { timestamp: 200 }),
    makeFrame(5, solid(180), { timestamp: 250 }),
    makeFrame(5, solid(180), { timestamp: 300 }),
  ];
  const res = await run(frames, { afterSeq: 1, baseline, timeoutMs: 700 });
  assert.equal(res.ok, true);
  assert.equal(res.settled, true);
  assert.equal(res.frame.seq, 5);
});

test('a fresh change after quiet starts resets the 320ms window', async () => {
  const baseline = makeFrame(0, solid(80));
  const frames = [
    makeFrame(1, solid(80), { timestamp: 0 }),
    makeFrame(2, solid(120), { timestamp: 100 }), // change
    makeFrame(3, solid(120), { timestamp: 150 }), // quiet 50ms
    makeFrame(4, solid(120), { timestamp: 200 }), // quiet 100ms
    makeFrame(5, solid(180), { timestamp: 250 }), // fresh change → reset
    makeFrame(6, solid(180), { timestamp: 300 }),
    makeFrame(7, solid(180), { timestamp: 350 }),
    makeFrame(7, solid(180), { timestamp: 400 }),
  ];
  const res = await run(frames, { afterSeq: 1, baseline, timeoutMs: 700 });
  assert.equal(res.ok, true);
  assert.equal(res.settled, true);
  assert.equal(res.frame.seq, 7);
});

test('ROI: changes outside the detection region do not trigger or block settling', async () => {
  const roi = { x: 0, y: 0, w: 0.5, h: 1 };
  const baseline = makeFrame(0, solid(100));
  const outsideFlip = colFlip(100, 160); // left 100 (ROI), right 160 (outside)
  const insideFlip = colFlip(160, 100);  // left 160 (ROI), right 100
  const insideStable = colFlip(160, 200); // left 160 stable, right changed outside

  const frames = [
    makeFrame(1, solid(100), { timestamp: 0 }),
    makeFrame(2, outsideFlip, { timestamp: 100 }),  // outside-only change: no trigger
    makeFrame(3, insideFlip, { timestamp: 150 }),   // inside change: trigger
    makeFrame(4, insideStable, { timestamp: 200 }), // outside changes, ROI quiet
    makeFrame(4, insideStable, { timestamp: 250 }),
  ];
  const res = await run(frames, { afterSeq: 1, baseline, roi, timeoutMs: 700 });
  assert.equal(res.ok, true);
  assert.equal(res.settled, true);
  assert.equal(res.frame.seq, 4);
});

test('static unchanged screen times out with the latest frame retained', async () => {
  const baseline = makeFrame(0, solid(100));
  const frames = [
    makeFrame(1, solid(100), { timestamp: 0 }),
    makeFrame(2, solid(100), { timestamp: 10 }),
  ];
  const res = await run(frames, { afterSeq: 0, baseline, timeoutMs: 200, pollMs: 50 });
  assert.equal(res.timedOut, true);
  assert.equal(res.changed, false);
  assert.equal(res.reason, 'no-change');
  assert.ok(res.frame);
});

test('black frame is rejected without throwing', async () => {
  const baseline = makeFrame(0, solid(100));
  const frames = [makeFrame(1, solid(0), { timestamp: 0 })];
  const res = await run(frames, { afterSeq: 0, baseline, timeoutMs: 300 });
  assert.equal(res.ok, false);
  assert.equal(res.rejected, true);
  assert.equal(res.reason, 'black-frame');
});

test('frame size change is rejected', async () => {
  const wide = new Uint8Array(30 * H);
  wide.fill(100);
  const frames = [
    makeFrame(1, solid(100), { timestamp: 0 }),
    makeFrame(2, wide, { timestamp: 10, width: 30, height: H }),
  ];
  const res = await run(frames, { afterSeq: 0, timeoutMs: 300 });
  assert.equal(res.ok, false);
  assert.equal(res.rejected, true);
  assert.equal(res.reason, 'size-changed');
});

test('frame generation change is rejected', async () => {
  const frames = [
    makeFrame(1, solid(100), { timestamp: 0, generation: 1 }),
    makeFrame(2, solid(100), { timestamp: 10, generation: 2 }),
  ];
  const res = await run(frames, { afterSeq: 0, timeoutMs: 300 });
  assert.equal(res.ok, false);
  assert.equal(res.rejected, true);
  assert.equal(res.reason, 'generation-changed');
});

test('VFR sparse stream: one fresh frame kept quiet returns after the quiet window', async () => {
  const baseline = makeFrame(0, solid(80));
  const frames = [
    makeFrame(1, solid(80), { timestamp: 0 }),
    makeFrame(2, solid(120), { timestamp: 100 }),  // the one fresh frame
    makeFrame(2, solid(120), { timestamp: 300 }),  // heartbeat repeat, quiet
    makeFrame(2, solid(120), { timestamp: 500 }),
  ];
  const res = await run(frames, { afterSeq: 1, baseline });
  assert.equal(res.ok, true);
  assert.equal(res.settled, true);
  assert.equal(res.frame.seq, 2);
});

test('without a baseline the first fresh frame starts the settle window', async () => {
  const frames = [
    makeFrame(1, solid(100), { timestamp: 0 }),
    makeFrame(2, solid(100), { timestamp: 100 }),
    makeFrame(2, solid(100), { timestamp: 150 }),
  ];
  const res = await run(frames, { afterSeq: 1 });
  assert.equal(res.ok, true);
  assert.equal(res.settled, true);
  assert.equal(res.frame.seq, 2);
});

test('timeout after a detected change returns the latest frame with reason timeout', async () => {
  const baseline = makeFrame(0, solid(80));
  const frames = [
    makeFrame(1, solid(80), { timestamp: 0 }),
    makeFrame(2, solid(120), { timestamp: 100 }), // change detected
    makeFrame(3, solid(150), { timestamp: 140 }), // keeps animating
    makeFrame(3, solid(170), { timestamp: 180 }),
  ];
  const res = await run(frames, { afterSeq: 1, baseline, timeoutMs: 220, pollMs: 50 });
  assert.equal(res.timedOut, true);
  assert.equal(res.changed, true);
  assert.equal(res.reason, 'timeout');
  assert.ok(res.frame);
});
