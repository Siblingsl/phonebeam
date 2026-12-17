import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StreamGuard } from '../src/web/ai/stream-guard.js';

test('sequential chunks emit each complete line exactly once', () => {
  const guard = new StreamGuard();
  const r1 = guard.push('tap 0.1 0.2\nlong_press 0.3 0.4\n');
  assert.deepEqual(r1.lines, ['tap 0.1 0.2', 'long_press 0.3 0.4']);
  const r2 = guard.push('swipe 0.1 0.2 0.8 0.9\n');
  assert.deepEqual(r2.lines, ['swipe 0.1 0.2 0.8 0.9']);
  assert.deepEqual(guard.emittedLines, [
    'tap 0.1 0.2', 'long_press 0.3 0.4', 'swipe 0.1 0.2 0.8 0.9',
  ]);
});

test('identical adjacent chunk is dropped as duplicate', () => {
  const guard = new StreamGuard();
  guard.push('tap 0.1 0.2\n');
  const dup = guard.push('tap 0.1 0.2\n');
  assert.equal(dup.accepted, false);
  assert.equal(dup.duplicate, true);
  assert.equal(guard.emittedLines.length, 1);
});

test('out-of-order chunk buffers until the gap fills, then flushes in order', () => {
  const guard = new StreamGuard();
  guard.push('line1\n', { offset: 0 });
  const buffered = guard.push('line3\n', { offset: 12 });
  assert.equal(buffered.accepted, false);
  assert.equal(buffered.buffered, true);

  const fill = guard.push('line2\n', { offset: 6 });
  assert.deepEqual(fill.lines, ['line2', 'line3']);
  assert.deepEqual(guard.emittedLines, ['line1', 'line2', 'line3']);
});

test('offset behind received is a duplicate', () => {
  const guard = new StreamGuard();
  guard.push('line1\n', { offset: 0 });
  const dup = guard.push('line1\n', { offset: 0 });
  assert.equal(dup.accepted, false);
  assert.equal(dup.duplicate, true);
});

test('consistent retry replays prefix without repeating executed lines', () => {
  const guard = new StreamGuard();
  guard.push('tap 0.1 0.2\n');
  const replay = guard.push('tap 0.1 0.2', { attempt: 1 });
  assert.equal(replay.accepted, true);
  assert.equal(replay.needsReplan, undefined);
  const flush = guard.flush();
  assert.deepEqual(flush.lines, []);
  assert.equal(guard.emittedLines.length, 1);
  assert.equal(guard.attempt, 1);
});

test('diverged retry triggers needsReplan', () => {
  const guard = new StreamGuard();
  guard.push('tap 0.1 0.2\n');
  const div = guard.push('tap 0.9 0.9\n', { attempt: 1 });
  assert.equal(div.accepted, false);
  assert.equal(div.needsReplan, true);
  assert.equal(div.reason, 'retry-diverged');
  assert.deepEqual(div.lines, []);
});

test('stale attempt is a duplicate', () => {
  const guard = new StreamGuard();
  guard.push('line1\n', { attempt: 1 });
  const stale = guard.push('line1\n', { attempt: 0 });
  assert.equal(stale.accepted, false);
  assert.equal(stale.duplicate, true);
});

test('fence lines and blank lines are skipped; flush emits the remainder', () => {
  const guard = new StreamGuard();
  const r = guard.push('```\ntap 0.1 0.2\n\n```\ntype "hi"\n');
  assert.deepEqual(r.lines, ['tap 0.1 0.2', 'type "hi"']);

  const guard2 = new StreamGuard();
  guard2.push('say "partial');
  const flush = guard2.flush();
  assert.deepEqual(flush.lines, ['say "partial']);
});

test('onLine callback fires for each emitted line', () => {
  const seen = [];
  const guard = new StreamGuard({ onLine: (line, i) => seen.push([line, i]) });
  guard.push('tap 0.1 0.2\nkey home\n');
  assert.deepEqual(seen, [['tap 0.1 0.2', 0], ['key home', 1]]);
});

test('flush on empty buffer returns no lines', () => {
  const guard = new StreamGuard();
  guard.push('tap 0.1 0.2\n');
  assert.deepEqual(guard.flush().lines, []);
});
