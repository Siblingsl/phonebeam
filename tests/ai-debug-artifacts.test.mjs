import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDebugArtifacts, stripSecrets } from '../src/web/ai/debug-artifacts.js';

test('disabled collector is a no-op and posts nothing', async () => {
  let posts = 0;
  const post = async () => {
    posts += 1;
    return { ok: true };
  };
  const collector = createDebugArtifacts({ enabled: false, post });
  collector.addImage(1, 'before', 'data:image/jpeg;base64,A');
  collector.addText(1, 'tree', 'settings row');
  collector.setActions([{ type: 'tap', apiKey: 'sk-secret' }]);
  collector.setMetrics({ inference: 12, apiKey: 'sk-secret' });

  const flushed = await collector.flush();
  assert.deepEqual(flushed, { ok: false, disabled: true });
  assert.equal(posts, 0, 'disabled collector must not post');
});

test('enabled collector buffers images/texts and posts the full bundle', async () => {
  const posts = [];
  const post = async (payload) => {
    posts.push(payload);
    return { ok: true };
  };
  const collector = createDebugArtifacts({
    enabled: true,
    post,
    runId: 'run-42',
    now: () => 1700000000000,
  });

  collector.addImage(1, 'before', 'data:image/jpeg;base64,A');
  collector.addImage(1, 'after', 'data:image/jpeg;base64,B');
  collector.addText(1, 'tree', 'second row');
  collector.setActions([{ type: 'tap', x: 0.5, y: 0.5 }]);
  collector.setMetrics({ observation: 3, inference: 12 });

  const result = await collector.flush();
  assert.equal(result.ok, true);
  assert.equal(posts.length, 1);
  const payload = posts[0];
  assert.equal(payload.runId, 'run-42');
  assert.equal(payload.steps.length, 3);
  assert.equal(payload.steps[0].phase, 'before');
  assert.equal(payload.actions[0].type, 'tap');
  assert.equal(payload.metrics.inference, 12);
});

test('secret fields are stripped from actions and metrics', async () => {
  const posts = [];
  const post = async (payload) => {
    posts.push(payload);
    return { ok: true };
  };
  const collector = createDebugArtifacts({ enabled: true, post, runId: 'r' });
  collector.setActions([{ type: 'type', text: 'hi', apiKey: 'sk-123', authorization: 'Bearer x' }]);
  collector.setMetrics({ inference: 4, nested: { secret: 'abc', ok: 1 } });
  await collector.flush();

  const [action] = posts[0].actions;
  assert.equal(action.apiKey, undefined);
  assert.equal(action.authorization, undefined);
  assert.equal(action.text, 'hi');
  assert.equal(posts[0].metrics.nested.secret, undefined);
  assert.equal(posts[0].metrics.nested.ok, 1);
});

test('post failures are reported, not thrown', async () => {
  const collector = createDebugArtifacts({
    enabled: true,
    post: async () => { throw new Error('offline'); },
  });
  collector.addText(1, 'tree', 'note');
  const result = await collector.flush();
  assert.equal(result.ok, false);
  assert.match(result.error, /offline/);
});

test('step budget caps the buffered entries', async () => {
  const posts = [];
  const post = async (payload) => {
    posts.push(payload);
    return { ok: true };
  };
  const collector = createDebugArtifacts({ enabled: true, post, maxSteps: 2 });
  collector.addImage(1, 'before', 'data:image/jpeg;base64,A');
  collector.addImage(2, 'before', 'data:image/jpeg;base64,B');
  collector.addImage(3, 'before', 'data:image/jpeg;base64,C');
  await collector.flush();
  assert.equal(posts[0].steps.length, 2);
});

test('stripSecrets drops secret keys at every nesting level', () => {
  const out = stripSecrets({
    apiKey: 'sk-x',
    token: 't',
    keep: { nested: { password: 'p', ok: true } },
    list: [{ secret: 's', v: 1 }],
  });
  assert.equal(out.apiKey, undefined);
  assert.equal(out.token, undefined);
  assert.equal(out.keep.nested.password, undefined);
  assert.equal(out.keep.nested.ok, true);
  assert.equal(out.list[0].secret, undefined);
  assert.equal(out.list[0].v, 1);
});
