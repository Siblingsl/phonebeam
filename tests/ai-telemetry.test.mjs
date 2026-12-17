import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MetricsCollector } from '../src/web/ai/telemetry.js';

test('finish records fields, six segments and total with explicit timestamps', () => {
  const collector = new MetricsCollector();
  const h = collector.begin({ line: 1, turn: 2, cmd: 'tap', source: 'planner', verdict: 'allow' });
  h.mark('frame_ready', 0);
  h.mark('request_sent', 10);
  h.mark('response_headers', 30);
  h.mark('first_char', 50);
  h.mark('line_complete', 20);
  h.mark('dispatched', 40);
  h.mark('app_response', 80);
  h.mark('next_request', 100);
  const rec = h.finish();

  assert.equal(rec.line, 1);
  assert.equal(rec.turn, 2);
  assert.equal(rec.cmd, 'tap');
  assert.equal(rec.source, 'planner');
  assert.equal(rec.verdict, 'allow');
  assert.equal(rec.observation, 10);
  assert.equal(rec.transport, 20);
  assert.equal(rec.inference, 20);
  assert.equal(rec.dispatch, 20);
  assert.equal(rec.app_response, 40);
  assert.equal(rec.feedback, 20);
  assert.equal(rec.total, 100);
});

test('missing marks yield null segments; total spans the two marks', () => {
  const collector = new MetricsCollector();
  const h = collector.begin({});
  h.mark('frame_ready', 0);
  h.mark('request_sent', 10);
  const rec = h.finish();
  assert.equal(rec.observation, 10);
  assert.equal(rec.transport, null);
  assert.equal(rec.inference, null);
  assert.equal(rec.dispatch, null);
  assert.equal(rec.app_response, null);
  assert.equal(rec.feedback, null);
  assert.equal(rec.total, 10);
});

test('finish extra fields merge into the record', () => {
  const collector = new MetricsCollector();
  const h = collector.begin({ line: 3 });
  h.mark('frame_ready', 0);
  h.mark('request_sent', 5);
  const rec = h.finish({ verdict: 'denied', turn: 1 });
  assert.equal(rec.line, 3);
  assert.equal(rec.verdict, 'denied');
  assert.equal(rec.turn, 1);
});

test('collector caps at max entries, dropping oldest', () => {
  const collector = new MetricsCollector({ max: 3 });
  for (let i = 0; i < 5; i++) collector.record({ line: i });
  assert.equal(collector.list().length, 3);
  assert.deepEqual(collector.list().map((r) => r.line), [2, 3, 4]);
});

test('record/list/toJSON/clear behave as expected', () => {
  const collector = new MetricsCollector();
  collector.record({ line: 1, cmd: 'key' });
  collector.record({ line: 2, cmd: 'tap' });
  assert.equal(collector.list().length, 2);
  assert.deepEqual(collector.list()[0], { line: 1, cmd: 'key' });

  const json = JSON.parse(collector.toJSON());
  assert.equal(json.length, 2);

  collector.clear();
  assert.equal(collector.list().length, 0);
  assert.equal(collector.toJSON(), '[]');
});
