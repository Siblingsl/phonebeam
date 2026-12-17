import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REASON,
  ALL_REASONS,
  TICKET_MAX_AGE_MS,
  STALE_MAD_THRESHOLD,
  BLACK_FRAME_MAX_PIXEL,
  grayThumbnailFromRGBA,
  computeMAD,
  isBlackFrame,
  frameMAD,
  FrameTicketManager,
  createFrameTicketManager,
} from '../src/web/ai/ticket.js';

// ---- helpers ----------------------------------------------------------------

function makeRgba(w, h, pixel) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b] = typeof pixel === 'function' ? pixel(x, y) : [pixel, pixel, pixel];
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

const hex32 = /^[0-9a-f]{32}$/;

test('module exports the fixed rejection reasons and defaults', () => {
  assert.ok(ALL_REASONS.includes('expired-ticket'));
  assert.ok(ALL_REASONS.includes('epoch-changed'));
  assert.ok(ALL_REASONS.includes('generation-changed'));
  assert.ok(ALL_REASONS.includes('size-changed'));
  assert.ok(ALL_REASONS.includes('stale-coordinates'));
  assert.ok(ALL_REASONS.includes('black-frame'));
  assert.ok(ALL_REASONS.includes('ticket-used'));
  assert.ok(ALL_REASONS.includes('no-frame'));
  assert.equal(TICKET_MAX_AGE_MS, 3000);
  assert.equal(STALE_MAD_THRESHOLD, 12);
  assert.equal(BLACK_FRAME_MAX_PIXEL, 8);
});

test('issue records snapshot fields and seq is monotonic', () => {
  const manager = new FrameTicketManager();
  const rgba = makeRgba(100, 200, 128);
  const t1 = manager.issue({ width: 100, height: 200, rgba, now: 1000 });
  const t2 = manager.issue({ width: 100, height: 200, rgba, now: 1001 });

  assert.match(t1.frameId, hex32);
  assert.match(t2.frameId, hex32);
  assert.notEqual(t1.frameId, t2.frameId);
  assert.equal(t1.controlEpoch, manager.epoch);
  assert.equal(t1.frameGeneration, manager.generation);
  assert.equal(t1.width, 100);
  assert.equal(t1.height, 200);
  assert.equal(t1.capturedAt, 1000);
  assert.equal(t2.seq, t1.seq + 1);
  assert.ok(t1.gray.length > 0);
});

test('ticket older than 3000ms is rejected expired-ticket', () => {
  let clock = 0;
  const manager = new FrameTicketManager({ now: () => clock });
  const rgba = makeRgba(100, 200, 128);
  const ticket = manager.issue({ width: 100, height: 200, rgba });

  clock = TICKET_MAX_AGE_MS + 1;
  const verdict = manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, REASON.EXPIRED);

  // Rejected tickets are spent: reuse reports ticket-used, not expired-ticket.
  const retry = manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(retry.ok, false);
  assert.equal(retry.reason, REASON.TICKET_USED);
  const counts = manager.rejectionCounts();
  assert.equal(counts[REASON.EXPIRED], 1);
  assert.equal(counts[REASON.TICKET_USED], 1);
});

test('expired ticket + refreshUnchanged + identical frame refreshes once without expired rejection', () => {
  let clock = 0;
  const manager = new FrameTicketManager({ now: () => clock });
  const rgba = makeRgba(100, 200, 128);
  const ticket = manager.issue({ width: 100, height: 200, rgba });

  clock = TICKET_MAX_AGE_MS + 1;
  const verdict = manager.validateAndConsume(ticket, {
    frame: { data: rgba, width: 100, height: 200 },
    refreshUnchanged: true,
  });
  assert.equal(verdict.ok, true);
  assert.equal(verdict.refreshed, true);
  assert.equal(verdict.mad, 0);

  // Age was the only failed check; no expired-ticket metric is recorded.
  assert.equal(manager.rejectionCounts()[REASON.EXPIRED] ?? 0, 0);

  // The old ticket is spent by the refresh and can never be replayed.
  const retry = manager.validateAndConsume(ticket, {
    frame: { data: rgba, width: 100, height: 200 },
    refreshUnchanged: true,
  });
  assert.equal(retry.ok, false);
  assert.equal(retry.reason, REASON.TICKET_USED);
});

test('expired ticket + refreshUnchanged + changed frame still rejects stale-coordinates', () => {
  let clock = 0;
  const manager = new FrameTicketManager({ now: () => clock });
  const prev = makeRgba(100, 200, 128);
  const next = makeRgba(100, 200, 200);
  const ticket = manager.issue({ width: 100, height: 200, rgba: prev });

  clock = TICKET_MAX_AGE_MS + 1;
  const verdict = manager.validateAndConsume(ticket, {
    frame: { data: next, width: 100, height: 200 },
    refreshUnchanged: true,
  });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, REASON.STALE_COORDINATES);
  assert.equal(verdict.refreshed, undefined);
  assert.ok(verdict.mad >= STALE_MAD_THRESHOLD, `mad=${verdict.mad}`);
  const counts = manager.rejectionCounts();
  assert.equal(counts[REASON.STALE_COORDINATES], 1);
  assert.equal(counts[REASON.EXPIRED] ?? 0, 0);

  const retry = manager.validateAndConsume(ticket, {
    frame: { data: next, width: 100, height: 200 },
    refreshUnchanged: true,
  });
  assert.equal(retry.reason, REASON.TICKET_USED);
});

test('expired ticket + refreshUnchanged cannot bypass epoch/generation/size/black-frame checks', () => {
  const rgba = makeRgba(100, 200, 128);
  const frame = { data: rgba, width: 100, height: 200 };

  let clock = 0;
  const mEpoch = new FrameTicketManager({ now: () => clock });
  const tEpoch = mEpoch.issue({ width: 100, height: 200, rgba });
  mEpoch.markManualInput({ reason: 'manual-canvas' });
  clock = TICKET_MAX_AGE_MS + 1;
  const vEpoch = mEpoch.validateAndConsume(tEpoch, { frame, refreshUnchanged: true });
  assert.equal(vEpoch.ok, false);
  assert.equal(vEpoch.reason, REASON.EPOCH_CHANGED);
  assert.equal(mEpoch.rejectionCounts()[REASON.EXPIRED] ?? 0, 0);

  clock = 0;
  const mGen = new FrameTicketManager({ now: () => clock });
  const tGen = mGen.issue({ width: 100, height: 200, rgba });
  mGen.bumpGeneration();
  clock = TICKET_MAX_AGE_MS + 1;
  const vGen = mGen.validateAndConsume(tGen, { frame, refreshUnchanged: true });
  assert.equal(vGen.ok, false);
  assert.equal(vGen.reason, REASON.GENERATION_CHANGED);

  clock = 0;
  const mSize = new FrameTicketManager({ now: () => clock });
  const tSize = mSize.issue({ width: 100, height: 200, rgba });
  clock = TICKET_MAX_AGE_MS + 1;
  const vSize = mSize.validateAndConsume(tSize, {
    frame: { data: makeRgba(100, 180, 128), width: 100, height: 180 },
    refreshUnchanged: true,
  });
  assert.equal(vSize.ok, false);
  assert.equal(vSize.reason, REASON.SIZE_CHANGED);

  clock = 0;
  const mBlack = new FrameTicketManager({ now: () => clock });
  const tBlack = mBlack.issue({ width: 100, height: 200, rgba });
  clock = TICKET_MAX_AGE_MS + 1;
  const vBlack = mBlack.validateAndConsume(tBlack, {
    frame: { data: makeRgba(100, 200, 0), width: 100, height: 200 },
    refreshUnchanged: true,
  });
  assert.equal(vBlack.ok, false);
  assert.equal(vBlack.reason, REASON.BLACK_FRAME);
});

test('expired ticket + refreshUnchanged fails closed when thumbnail comparison is impossible', () => {
  let clock = 0;
  const manager = new FrameTicketManager({ now: () => clock });
  const rgba = makeRgba(100, 200, 128);
  const ticket = manager.issue({ width: 100, height: 200 }); // no snapshot pixels
  clock = TICKET_MAX_AGE_MS + 1;
  const verdict = manager.validateAndConsume(ticket, {
    frame: { data: rgba, width: 100, height: 200 },
    refreshUnchanged: true,
  });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, REASON.STALE_COORDINATES);
});

test('MAD >= 12 rejects with stale-coordinates', () => {
  const manager = new FrameTicketManager();
  const prev = makeRgba(100, 200, 128);
  const next = makeRgba(100, 200, 200);
  const ticket = manager.issue({ width: 100, height: 200, rgba: prev });

  const verdict = manager.validateAndConsume(ticket, { frame: { data: next, width: 100, height: 200 } });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, REASON.STALE_COORDINATES);
  assert.ok(verdict.mad >= STALE_MAD_THRESHOLD, `mad=${verdict.mad}`);
});

test('change confined to the top 5% status bar does not reject', () => {
  const w = 100;
  const h = 200;
  const topRows = Math.floor(0.05 * h); // 10
  const prev = makeRgba(w, h, 128);
  const next = makeRgba(w, h, (x, y) => (y < topRows ? [220, 220, 220] : [128, 128, 128]));

  const manager = new FrameTicketManager();
  const ticket = manager.issue({ width: w, height: h, rgba: prev });
  const verdict = manager.validateAndConsume(ticket, { frame: { data: next, width: w, height: h } });

  assert.equal(verdict.ok, true);
  assert.ok(verdict.mad < STALE_MAD_THRESHOLD, `mad=${verdict.mad}`);
  assert.equal(verdict.mad, 0);
});

test('size mismatch rejects with size-changed', () => {
  const manager = new FrameTicketManager();
  const ticket = manager.issue({ width: 100, height: 200, rgba: makeRgba(100, 200, 128) });
  const other = { data: makeRgba(100, 180, 128), width: 100, height: 180 };

  const verdict = manager.validateAndConsume(ticket, { frame: other });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, REASON.SIZE_CHANGED);
});

test('frameGeneration mismatch rejects with generation-changed', () => {
  const manager = new FrameTicketManager();
  const rgba = makeRgba(100, 200, 128);
  const ticket = manager.issue({ width: 100, height: 200, rgba });

  manager.bumpGeneration();
  const verdict = manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, REASON.GENERATION_CHANGED);
});

test('controlEpoch mismatch rejects with epoch-changed and does not consume', () => {
  const manager = new FrameTicketManager();
  const rgba = makeRgba(100, 200, 128);
  const ticket = manager.issue({ width: 100, height: 200, rgba });

  manager.rotateEpoch('stop');
  const verdict = manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, REASON.EPOCH_CHANGED);

  // The rejected ticket was never spent as a success; a second attempt is ticket-used.
  const retry = manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(retry.ok, false);
  assert.equal(retry.reason, REASON.TICKET_USED);
});

test('markManualInput voids the current AI ticket and rotates the epoch', () => {
  const manager = new FrameTicketManager();
  const rgba = makeRgba(100, 200, 128);
  const ticket = manager.issue({ width: 100, height: 200, rgba });

  const epochBefore = manager.epoch;
  const epochAfter = manager.markManualInput({ reason: 'manual-canvas' });
  assert.notEqual(epochAfter, epochBefore);
  assert.equal(manager.epoch, epochAfter);

  const verdict = manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, REASON.EPOCH_CHANGED);

  // markManualInput can keep the epoch when configured to; the ticket is still
  // voided and cannot be consumed.
  const manager2 = new FrameTicketManager();
  const ticket2 = manager2.issue({ width: 100, height: 200, rgba });
  const ep = manager2.markManualInput({ rotateEpoch: false });
  assert.equal(ep, manager2.epoch);
  const v2 = manager2.validateAndConsume(ticket2, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(v2.ok, false);
  assert.equal(v2.reason, REASON.EPOCH_CHANGED);
});

test('ticket is single-use: second consumption reports ticket-used', () => {
  const manager = new FrameTicketManager();
  const rgba = makeRgba(100, 200, 128);
  const ticket = manager.issue({ width: 100, height: 200, rgba });

  const first = manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(first.ok, true);
  const second = manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(second.ok, false);
  assert.equal(second.reason, REASON.TICKET_USED);
});

test('black frame rejects with black-frame', () => {
  const manager = new FrameTicketManager();
  const ticket = manager.issue({ width: 100, height: 200, rgba: makeRgba(100, 200, 128) });
  const black = { data: makeRgba(100, 200, 0), width: 100, height: 200 };

  const verdict = manager.validateAndConsume(ticket, { frame: black });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, REASON.BLACK_FRAME);
});

test('missing current frame rejects with no-frame', () => {
  const manager = new FrameTicketManager();
  const ticket = manager.issue({ width: 100, height: 200, rgba: makeRgba(100, 200, 128) });

  const verdict = manager.validateAndConsume(ticket, { frame: null });
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, REASON.NO_FRAME);

  // Default bound frame is also null when setCurrentFrame was not called.
  const manager2 = new FrameTicketManager();
  const t2 = manager2.issue({ width: 100, height: 200, rgba: makeRgba(100, 200, 128) });
  const v2 = manager2.validateAndConsume(t2);
  assert.equal(v2.ok, false);
  assert.equal(v2.reason, REASON.NO_FRAME);
});

test('rotateEpoch voids all outstanding unconsumed tickets', () => {
  const manager = new FrameTicketManager();
  const rgba = makeRgba(100, 200, 128);
  const a = manager.issue({ width: 100, height: 200, rgba });
  const b = manager.issue({ width: 100, height: 200, rgba });

  manager.rotateEpoch('reconnect');

  for (const ticket of [a, b]) {
    const v = manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });
    assert.equal(v.ok, false);
    assert.equal(v.reason, REASON.EPOCH_CHANGED);
  }

  // A fresh ticket issued after the rotation validates against the new epoch.
  const fresh = manager.issue({ width: 100, height: 200, rgba });
  const ok = manager.validateAndConsume(fresh, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(ok.ok, true);
});

test('invalidateAll clears outstanding tickets without rotating epoch', () => {
  const manager = new FrameTicketManager();
  const rgba = makeRgba(100, 200, 128);
  const ticket = manager.issue({ width: 100, height: 200, rgba });
  manager.invalidateAll('reset');

  const v = manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(v.ok, false);
  assert.equal(v.reason, REASON.EPOCH_CHANGED);
  assert.equal(manager.rejectionCounts().reset, 1);
});

// ---- pure image functions ---------------------------------------------------

test('grayThumbnailFromRGBA keeps aspect ratio on a tiny image', () => {
  const rgba = makeRgba(2, 3, 128);
  const thumb = grayThumbnailFromRGBA(rgba, 2, 3);
  assert.ok(thumb.width >= 1);
  assert.ok(thumb.height >= 1);
  assert.equal(thumb.data.length, thumb.width * thumb.height);
  // Proportional: 2:3 aspect preserved (within rounding).
  const ratio = thumb.width / thumb.height;
  assert.ok(Math.abs(ratio - 2 / 3) < 0.01, `ratio=${ratio}`);
});

test('grayThumbnailFromRGBA handles empty / invalid input without throwing', () => {
  const empty = { data: new Uint8Array(0), width: 0, height: 0 };
  assert.deepEqual(grayThumbnailFromRGBA(null, 10, 10), empty);
  assert.deepEqual(grayThumbnailFromRGBA(undefined, 10, 10), empty);
  assert.deepEqual(grayThumbnailFromRGBA(makeRgba(4, 4, 128), 0, 4), empty);
  assert.deepEqual(grayThumbnailFromRGBA(makeRgba(4, 4, 128), 4, -2), empty);
  // Buffer shorter than width*height.
  assert.deepEqual(grayThumbnailFromRGBA(new Uint8Array(8), 4, 4), empty);
  // Zero-height crop after top ignore: still safe.
  assert.deepEqual(grayThumbnailFromRGBA(makeRgba(4, 1, 128), 4, 1, { ignoreTop: 1 }), empty);
});

test('computeMAD compares equal / differing arrays safely', () => {
  const a = Uint8Array.from({ length: 16 }, () => 100);
  const b = Uint8Array.from({ length: 16 }, (_, i) => (i < 8 ? 104 : 96));
  assert.equal(computeMAD(a, a), 0);
  assert.ok(Math.abs(computeMAD(a, b) - 4) < 1e-9);
  assert.equal(computeMAD(new Uint8Array(0), a), 0);
  assert.equal(computeMAD(a, Uint8Array.from({ length: 8 })), 0);
  assert.equal(computeMAD(null, a), 0);
});

test('isBlackFrame flags near-black frames and rejects empty input', () => {
  assert.equal(isBlackFrame(Uint8Array.from({ length: 8 }, () => 0)), true);
  assert.equal(isBlackFrame(Uint8Array.from({ length: 8 }, () => 7)), true);
  assert.equal(isBlackFrame(Uint8Array.from({ length: 8 }, (_, i) => (i === 0 ? 8 : 0))), false);
  assert.equal(isBlackFrame(new Uint8Array(0)), false);
  assert.equal(isBlackFrame(null), false);
});

test('frameMAD computes top-5%-excluded MAD between raw RGBA frames', () => {
  const prev = makeRgba(64, 128, 128);
  const next = makeRgba(64, 128, 128);
  assert.equal(frameMAD({ data: prev, width: 64, height: 128 }, { data: next, width: 64, height: 128 }), 0);

  const changed = makeRgba(64, 128, 200);
  assert.ok(frameMAD({ data: prev, width: 64, height: 128 }, { data: changed, width: 64, height: 128 }) >= STALE_MAD_THRESHOLD);

  // Dimension mismatch → 0 (size-changed is reported separately by the manager).
  const other = makeRgba(64, 100, 200);
  assert.equal(frameMAD({ data: prev, width: 64, height: 128 }, { data: other, width: 64, height: 100 }), 0);
});

test('rejection counts and onReject callback are wired up', () => {
  const seen = [];
  const manager = new FrameTicketManager({ onReject: (reason) => seen.push(reason) });
  const rgba = makeRgba(100, 200, 128);
  const ticket = manager.issue({ width: 100, height: 200, rgba });

  manager.rotateEpoch('stop');
  manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });

  assert.deepEqual(seen, ['stop', REASON.EPOCH_CHANGED]);
  assert.equal(manager.rejectionCounts()[REASON.EPOCH_CHANGED], 1);

  manager.recordRejection(REASON.BLACK_FRAME);
  assert.equal(manager.rejectionCounts()[REASON.BLACK_FRAME], 1);
});

test('createFrameTicketManager factory returns a working manager', () => {
  const manager = createFrameTicketManager();
  const rgba = makeRgba(100, 200, 128);
  const ticket = manager.issue({ width: 100, height: 200, rgba });
  const v = manager.validateAndConsume(ticket, { frame: { data: rgba, width: 100, height: 200 } });
  assert.equal(v.ok, true);
});
