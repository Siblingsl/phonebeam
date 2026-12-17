import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryClient, MEMORY_ENDPOINT } from '../src/web/ai/memory.js';

function jsonResponse(body) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(body),
  };
}

function recordingFetch(handler) {
  const calls = [];
  const impl = async (url, opts) => {
    calls.push({ url, opts });
    return handler(calls[calls.length - 1]);
  };
  impl.calls = calls;
  return impl;
}

test('disabled client issues zero fetch and returns disabled results', async () => {
  const fetchImpl = () => {
    throw new Error('fetch must not be called when disabled');
  };
  const client = createMemoryClient({ enabled: false, fetchImpl });
  assert.equal(client.enabled, false);

  const list = await client.list('dev-1');
  assert.deepEqual(list, { ok: false, disabled: true, entries: [] });
  const get = await client.get('dev-1', 'home');
  assert.deepEqual(get, { ok: false, disabled: true, entries: [] });
  const save = await client.save({ device: 'dev-1', page: 'home' });
  assert.deepEqual(save, { ok: false, disabled: true, entries: [] });
  const remove = await client.remove('dev-1', 'home');
  assert.deepEqual(remove, { ok: false, disabled: true, entries: [] });
});

test('enabled list/get call the memory endpoint with the right method', async () => {
  const fetchImpl = recordingFetch(() => jsonResponse({ entries: [{ page: 'home' }] }));
  const client = createMemoryClient({ enabled: true, fetchImpl });

  const list = await client.list('dev-7');
  assert.equal(list.entries.length, 1);
  assert.equal(fetchImpl.calls[0].opts.method, 'GET');
  assert.match(fetchImpl.calls[0].url, /device=dev-7/);

  await client.get('dev-7', 'home');
  assert.equal(fetchImpl.calls[1].opts.method, 'GET');
  assert.match(fetchImpl.calls[1].url, /page=home/);
});

test('save POSTs the note payload and remove DELETEs it', async () => {
  const fetchImpl = recordingFetch((call) => {
    if (call.opts.method === 'DELETE') return jsonResponse({ ok: true });
    return jsonResponse({ page: 'home', revision: 1 });
  });
  const client = createMemoryClient({ enabled: true, fetchImpl });

  await client.save({
    device: 'dev-7',
    page: 'home',
    summary: 'second row',
    lines: ['dark mode'],
    op: 'replace',
  });
  const saveCall = fetchImpl.calls[0];
  assert.equal(saveCall.opts.method, 'POST');
  assert.equal(saveCall.url, MEMORY_ENDPOINT);
  const body = JSON.parse(saveCall.opts.body);
  assert.equal(body.device, 'dev-7');
  assert.equal(body.page, 'home');
  assert.deepEqual(body.lines, ['dark mode']);

  await client.remove('dev-7', 'home');
  const delCall = fetchImpl.calls[1];
  assert.equal(delCall.opts.method, 'DELETE');
  assert.deepEqual(JSON.parse(delCall.opts.body), { device: 'dev-7', page: 'home' });
});

test('network and HTTP errors propagate to the caller', async () => {
  const fail = async () => ({ ok: false, status: 409, text: async () => JSON.stringify({ error: 'revision conflict' }) });
  const client = createMemoryClient({ enabled: true, fetchImpl: fail });
  await assert.rejects(() => client.save({ device: 'd', page: 'p' }), /revision conflict/);

  const boom = async () => { throw new Error('network down'); };
  const client2 = createMemoryClient({ enabled: true, fetchImpl: boom });
  await assert.rejects(() => client2.list('d'), /network down/);
});
