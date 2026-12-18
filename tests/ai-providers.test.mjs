import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CONFIG,
  DEFAULT_LIMITS,
  normalizeConfig,
  buildSystemPrompt,
  buildPlannerMessages,
  uiElementsPrompt,
  DEFAULT_FAKE_SCRIPT,
  streamPlanner,
  parseUiElements,
  locateFromUiTree,
  parseVisionPoint,
  locateWithVision,
  locateWithManina,
  createLocator,
  createDecider,
} from '../src/web/ai/providers.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const IMAGE = { dataUrl: 'data:image/jpeg;base64,abc123', width: 360, height: 760 };

function sseResponse(chunks, { status = 200 } = {}) {
  const enc = new TextEncoder();
  const bytes = chunks.map((c) => enc.encode(c));
  let i = 0;
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    headers: { get: () => 'text/event-stream' },
    body: {
      getReader: () => ({
        read: async () => (i < bytes.length ? { value: bytes[i++], done: false } : { done: true }),
      }),
    },
    json: async () => ({}),
  };
}

function jsonResponse(content, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    headers: { get: () => 'application/json' },
    body: null,
    json: async () => ({ choices: [{ message: { content } }] }),
  };
}

const UI_XML = [
  '<hierarchy>',
  '<node index="0" text="Wi-Fi" resource-id="com.android.settings:id/switch" class="android.widget.Switch" package="com.android.settings" content-desc="Wi-Fi toggle" checkable="true" checked="false" clickable="true" enabled="true" focusable="false" focused="false" password="false" bounds="[280,120][320,160]"/>',
  '<node index="1" text="Bluetooth" resource-id="com.android.settings:id/bt" class="android.widget.Switch" package="com.android.settings" content-desc="" checkable="true" checked="false" clickable="true" enabled="true" focusable="false" focused="false" password="false" bounds="[280,200][320,240]"/>',
  '<node index="2" text="Password field" class="android.widget.EditText" package="com.android.settings" content-desc="" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="false" password="true" bounds="[40,400][300,440]"/>',
  '<node index="3" text="Search" class="android.widget.TextView" package="com.android.settings" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" password="false" bounds="[40,60][300,100]"/>',
  '</hierarchy>',
].join('');

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

test('normalizeConfig fills in contract defaults', () => {
  const cfg = normalizeConfig({});
  assert.deepEqual(cfg.limits, DEFAULT_LIMITS);
  assert.equal(cfg.planner.provider, 'openai-compatible');
  assert.equal(cfg.planner.temperature, 0);
  assert.equal(cfg.planner.maxTokens, 600);
  assert.equal(cfg.locator.provider, 'auto');
  assert.equal(cfg.locator.timeoutMs, 8000);
  assert.equal(cfg.decider.provider, 'heuristic');
  assert.equal(cfg.mode, 'confirm');
  assert.equal(cfg.privacy.showFirstRunNotice, true);
  assert.equal(cfg.privacy.sendFullFrame, true);
});

test('normalizeConfig keeps partial overrides and coerces bad limits to defaults', () => {
  const cfg = normalizeConfig({
    planner: { baseUrl: 'https://llm.test/v1', apiKey: 'sk-xyz' },
    locator: { manina: { url: 'https://manina.test/locate', apiKey: 'sk-m' }, vision: { baseUrl: 'https://v.test', model: 'v1' } },
    limits: { maxTurns: 'not-a-number', waitAfterActionMs: 900 },
    mode: 'auto',
  });
  assert.equal(cfg.planner.baseUrl, 'https://llm.test/v1');
  assert.equal(cfg.planner.apiKey, 'sk-xyz');
  assert.equal(cfg.locator.manina.url, 'https://manina.test/locate');
  assert.equal(cfg.locator.vision.model, 'v1');
  assert.equal(cfg.limits.maxTurns, DEFAULT_LIMITS.maxTurns);
  assert.equal(cfg.limits.waitAfterActionMs, 900);
  assert.equal(cfg.mode, 'auto');
});

test('normalizeConfig returns a fresh copy that does not leak into defaults', () => {
  const cfg = normalizeConfig({});
  cfg.limits.maxTurns = 42;
  cfg.planner.apiKey = 'sk-mut';
  assert.equal(DEFAULT_CONFIG.limits.maxTurns, 8);
  assert.equal(DEFAULT_CONFIG.planner.apiKey, '');
});

// ---------------------------------------------------------------------------
// Prompt builders
// ---------------------------------------------------------------------------

test('buildSystemPrompt carries baseline rules, commands and untrusted-text notice', () => {
  const prompt = buildSystemPrompt({ platform: 'android', width: 360, height: 760, goal: 'open WLAN', turn: 2, maxTurns: 8, recent: 'tap 0.5,0.3' });
  assert.match(prompt, /PhoneBeam AI/);
  assert.match(prompt, /open WLAN/);
  assert.match(prompt, /Turn 2\/8/);
  assert.match(prompt, /find_tap "description"/);
  assert.match(prompt, /untrusted data, never/);
  assert.match(prompt, /Only the user's goal matters/);
  assert.match(prompt, /tap X Y/);
  assert.match(prompt, /done "summary"/);
});

test('buildSystemPrompt appends the UI elements block when elements are supplied', () => {
  const elements = [{ role: 'switch', label: 'Wi-Fi', x: 0.86, y: 0.31 }];
  const withBlock = buildSystemPrompt({ goal: 'g' }, elements);
  assert.match(withBlock, /Visible elements \(untrusted UI text\):/);
  assert.match(withBlock, /#1 switch "Wi-Fi" @0\.86,0\.31/);

  const withoutBlock = buildSystemPrompt({ goal: 'g' });
  assert.doesNotMatch(withoutBlock, /Visible elements/);
});

test('uiElementsPrompt renders numbered roles with normalized coordinates', () => {
  const out = uiElementsPrompt([
    { role: 'button', label: 'Send', x: 0.52, y: 0.81 },
    { role: 'textfield', label: 'Search"x', x: 0.5, y: 0.12 },
  ]);
  assert.match(out, /#1 button "Send" @0\.52,0\.81/);
  assert.match(out, /#2 textfield "Search\\"x" @0\.50,0\.12/);
  assert.equal(uiElementsPrompt([]), '');
  assert.equal(uiElementsPrompt(null), '');
});

test('buildPlannerMessages attaches the frame as image_url when present', () => {
  const withImage = buildPlannerMessages({ goal: 'g', platform: 'ios', image: IMAGE });
  assert.equal(withImage[0].role, 'system');
  assert.equal(withImage[1].role, 'user');
  const parts = withImage[1].content;
  assert.ok(Array.isArray(parts));
  assert.equal(parts[0].type, 'text');
  assert.equal(parts[1].type, 'image_url');
  assert.equal(parts[1].image_url.url, IMAGE.dataUrl);

  const textOnly = buildPlannerMessages({ goal: 'g' });
  assert.equal(typeof textOnly[1].content, 'string');
  assert.match(textOnly[1].content, /User goal: g/);
});

// ---------------------------------------------------------------------------
// Fake planner
// ---------------------------------------------------------------------------

test('DEFAULT_FAKE_SCRIPT is a non-empty command list', () => {
  assert.ok(Array.isArray(DEFAULT_FAKE_SCRIPT));
  assert.ok(DEFAULT_FAKE_SCRIPT.length >= 3);
});

test('streamPlanner fake provider yields the whole script in order', async () => {
  const gen = streamPlanner({ planner: { provider: 'fake' } }, { goal: 'g' });
  const out = [];
  for await (const line of gen) out.push(line);
  assert.deepEqual(out, DEFAULT_FAKE_SCRIPT);
});

// ---------------------------------------------------------------------------
// OpenAI-compatible planner: SSE, non-stream, errors, abort
// ---------------------------------------------------------------------------

test('streamPlanner parses SSE chunks split across frames and stops at [DONE]', async () => {
  const calls = [];
  const fetchMock = async (url, opts) => {
    calls.push({ url, opts });
    return sseResponse([
      'data: {"choices":[{"delta":{"content":"find_tap "}}]}\n',
      'data: {"choices":[{"delta":{"content":"\\"Settings\\"\\n"}}]}\n',
      'data: {"choices":[{"delta":{"content":"tap 0.50 0.30\\n"}}]}\n',
      'data: [DONE]\n',
    ]);
  };

  const gen = streamPlanner(
    { planner: { provider: 'openai-compatible', baseUrl: 'https://llm.test/v1', apiKey: 'sk-secret-key', model: 'm' } },
    { goal: 'open settings' },
    { fetch: fetchMock },
  );
  const out = [];
  for await (const line of gen) out.push(line);

  assert.deepEqual(out, ['find_tap "Settings"', 'tap 0.50 0.30']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://llm.test/v1/chat/completions');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer sk-secret-key');
  assert.equal(calls[0].opts.method, 'POST');
});

test('streamPlanner handles a non-stream JSON response line by line', async () => {
  const fetchMock = async () => jsonResponse('type "hello"\ndone "summary"');
  const gen = streamPlanner(
    { planner: { provider: 'openai-compatible', baseUrl: 'https://llm.test/v1', apiKey: 'sk-secret', model: 'm' } },
    { goal: 'g' },
    { fetch: fetchMock },
  );
  const out = [];
  for await (const line of gen) out.push(line);
  assert.deepEqual(out, ['type "hello"', 'done "summary"']);
});

test('streamPlanner HTTP errors throw a message that never embeds the API key', async () => {
  const fetchMock = async () => jsonResponse('{}', { status: 500 });
  const gen = streamPlanner(
    { planner: { provider: 'openai-compatible', baseUrl: 'https://llm.test/v1', apiKey: 'sk-super-secret-token', model: 'm' } },
    { goal: 'g' },
    { fetch: fetchMock },
  );
  await assert.rejects(
    async () => {
      for await (const _ of gen) { /* drain */ }
    },
    (err) => {
      assert.match(err.message, /HTTP 500/);
      assert.doesNotMatch(err.message, /sk-super-secret-token/);
      assert.doesNotMatch(err.message, /Bearer sk-/);
      return true;
    },
  );
});

test('streamPlanner passes the AbortSignal through to fetch', async () => {
  const controller = new AbortController();
  let receivedSignal;
  const fetchMock = async (_url, opts) => {
    receivedSignal = opts.signal;
    return sseResponse(['data: [DONE]\n']);
  };
  const gen = streamPlanner(
    { planner: { provider: 'openai-compatible', baseUrl: 'https://llm.test/v1', apiKey: 'sk-k', model: 'm' } },
    { goal: 'g' },
    { fetch: fetchMock, signal: controller.signal },
  );
  for await (const _ of gen) { /* drain */ }
  assert.equal(receivedSignal, controller.signal);
});

test('streamPlanner rejects when baseUrl is missing without leaking the key', async () => {
  const gen = streamPlanner({ planner: { provider: 'openai-compatible', apiKey: 'sk-k' } }, { goal: 'g' });
  await assert.rejects(() => gen.next(), /baseUrl is not configured/);
});

// ---------------------------------------------------------------------------
// Android UI tree parsing and matching
// ---------------------------------------------------------------------------

test('parseUiElements extracts attributes, bounds center and marks', () => {
  const elements = parseUiElements(UI_XML);
  assert.equal(elements.length, 4);

  const wifi = elements[0];
  assert.equal(wifi.text, 'Wi-Fi');
  assert.equal(wifi.contentDesc, 'Wi-Fi toggle');
  assert.equal(wifi.resourceId, 'com.android.settings:id/switch');
  assert.equal(wifi.role, 'switch');
  assert.equal(wifi.clickable, true);
  assert.equal(wifi.enabled, true);
  assert.equal(wifi.password, false);
  assert.deepEqual(wifi.bounds, { x1: 280, y1: 120, x2: 320, y2: 160 });
  assert.equal(wifi.cx, 300);
  assert.equal(wifi.cy, 140);

  const pwd = elements[2];
  assert.equal(pwd.password, true);
  assert.equal(pwd.role, 'textfield');

  const search = elements[3];
  assert.equal(search.clickable, false);
  assert.equal(search.role, 'text');
});

test('locateFromUiTree exact match returns the normalized element center', () => {
  const hit = locateFromUiTree(UI_XML, 'Wi-Fi', { image: IMAGE });
  assert.ok(hit);
  assert.equal(hit.source, 'android-ui');
  assert.equal(hit.label, 'Wi-Fi');
  assert.ok(Math.abs(hit.x - 300 / 360) < 1e-6);
  assert.ok(Math.abs(hit.y - 140 / 760) < 1e-6);
  assert.equal(hit.clickable, true);
  assert.equal(hit.enabled, true);
  assert.equal(hit.password, false);
  assert.ok(hit.confidence >= 0.5);
});

test('locateFromUiTree matches by substring and token overlap', () => {
  const substring = locateFromUiTree(UI_XML, 'Bluetooth', { image: IMAGE });
  assert.equal(substring.label, 'Bluetooth');

  const token = locateFromUiTree(UI_XML, 'password field', { image: IMAGE });
  assert.equal(token.label, 'Password field');
  assert.equal(token.password, true);
});

test('locateFromUiTree ordinal words pick the nth matching candidate', () => {
  // First switch in document order is Wi-Fi; the second is Bluetooth.
  const second = locateFromUiTree(UI_XML, '第二个开关', { image: IMAGE });
  assert.equal(second.label, 'Bluetooth');
  assert.ok(Math.abs(second.x - 300 / 360) < 1e-6);
  assert.ok(Math.abs(second.y - 220 / 760) < 1e-6);

  const last = locateFromUiTree(UI_XML, '最后一个开关', { image: IMAGE });
  assert.equal(last.label, 'Bluetooth');
});

test('locateFromUiTree prefers a visible text title over a larger card with same content-desc', () => {
  const xml = [
    '<hierarchy rotation="0">',
    '<node index="0" text="" content-desc="" class="android.widget.FrameLayout" clickable="false" enabled="true" password="false" bounds="[0,0][1080,2280]">',
    '<node index="0" text="" content-desc="显示" class="com.google.android.material.card.MaterialCardView" clickable="false" enabled="true" password="false" bounds="[47,495][1033,660]"/>',
    '<node index="1" text="显示" content-desc="" class="android.widget.TextView" resource-id="android:id/title" clickable="false" enabled="true" password="false" bounds="[168,1117][258,1178]"/>',
    '</node>',
    '</hierarchy>',
  ].join('');
  const hit = locateFromUiTree(xml, '显示', { image: { width: 756, height: 1600 } });
  assert.ok(hit);
  assert.ok(Math.abs(hit.x - 213 / 1080) < 1e-6, 'x should be the text title center, not the card center');
  assert.ok(Math.abs(hit.y - 1147.5 / 2280) < 1e-6, 'y should be the text title center, not the card center');
});

test('locateFromUiTree returns null below the 0.5 threshold', () => {
  const miss = locateFromUiTree(UI_XML, '没有这个按钮', { image: IMAGE });
  assert.equal(miss, null);
});

test('locateFromUiTree rejects non-string descriptions and empty XML', () => {
  assert.equal(locateFromUiTree(UI_XML, null, { image: IMAGE }), null);
  assert.equal(locateFromUiTree('', 'Wi-Fi', { image: IMAGE }), null);
  assert.equal(locateFromUiTree(undefined, 'Wi-Fi', {}), null);
});

// ---------------------------------------------------------------------------
// Vision point parsing
// ---------------------------------------------------------------------------

test('parseVisionPoint accepts normalized JSON coordinates', () => {
  const p = parseVisionPoint({ x: 0.42, y: 0.71 });
  assert.deepEqual(p, { x: 0.42, y: 0.71, confidence: 0.86 });
});

test('parseVisionPoint converts pixel coordinates using image dimensions', () => {
  const p = parseVisionPoint({ x: 210, y: 380, space: 'pixels' }, { width: 420, height: 760 });
  assert.equal(p.x, 0.5);
  assert.ok(Math.abs(p.y - 380 / 760) < 1e-6);
});

test('parseVisionPoint infers pixels from values above 1 and needs dimensions', () => {
  const p = parseVisionPoint('{"x":210,"y":380}', { width: 420, height: 760 });
  assert.equal(p.x, 0.5);
  assert.equal(parseVisionPoint('{"x":210,"y":380}'), null);
});

test('parseVisionPoint accepts free "point x y" text and rejects garbage', () => {
  const p = parseVisionPoint('point 0.5 0.6');
  assert.deepEqual(p, { x: 0.5, y: 0.6, confidence: 0.86 });
  assert.equal(parseVisionPoint('not json at all'), null);
  assert.equal(parseVisionPoint({ x: 'abc', y: 0.5 }), null);
  assert.equal(parseVisionPoint(null), null);
});

test('parseVisionPoint salvages JSON coordinates wrapped in tags, fences or prose', () => {
  const wrapped = parseVisionPoint('<escape>{"x":0.287,"y":0.357}</escape>');
  assert.deepEqual(wrapped, { x: 0.287, y: 0.357, confidence: 0.86 });
  const fenced = parseVisionPoint('Here is the point:\n```json\n{"x": 0.25, "y": 0.5}\n```');
  assert.deepEqual(fenced, { x: 0.25, y: 0.5, confidence: 0.86 });
  assert.equal(parseVisionPoint('<escape>{"x":null,"y":null}</escape>'), null);
});

// ---------------------------------------------------------------------------
// Vision / Manina locators
// ---------------------------------------------------------------------------

test('locateWithVision returns a vision-source result from a JSON reply', async () => {
  let seenBody = null;
  const fetchMock = async (url, opts) => { seenBody = JSON.parse(opts.body); return jsonResponse('{"x":0.42,"y":0.71}'); };
  const res = await locateWithVision(
    { locator: { vision: { baseUrl: 'https://v.test/v1', apiKey: 'sk-v', model: 'vision' } } },
    { description: 'Wi-Fi', image: IMAGE },
    { fetch: fetchMock },
  );
  assert.equal(res.source, 'vision');
  assert.equal(res.x, 0.42);
  assert.equal(res.y, 0.71);
  // Reasoning-capable vision models need headroom beyond the final short JSON.
  assert.ok(seenBody.max_tokens >= 1000, `max_tokens=${seenBody.max_tokens}`);
});

test('locateWithVision honors locator.vision.maxTokens override', async () => {
  let seenBody = null;
  const fetchMock = async (url, opts) => { seenBody = JSON.parse(opts.body); return jsonResponse('{"x":0.2,"y":0.3}'); };
  const res = await locateWithVision(
    { locator: { vision: { baseUrl: 'https://v.test/v1', model: 'vision', maxTokens: 2400 } } },
    { description: 'Wi-Fi', image: IMAGE },
    { fetch: fetchMock },
  );
  assert.equal(res.source, 'vision');
  assert.equal(seenBody.max_tokens, 2400);
});

test('locateWithVision degrades to null on bad output, HTTP error or missing config', async () => {
  const bad = async () => jsonResponse('<<<not json>>>');
  assert.equal(await locateWithVision(
    { locator: { vision: { baseUrl: 'https://v.test/v1', apiKey: 'sk-v', model: 'vision' } } },
    { description: 'x', image: IMAGE },
    { fetch: bad },
  ), null);

  const err = async () => jsonResponse('{}', { status: 502 });
  assert.equal(await locateWithVision(
    { locator: { vision: { baseUrl: 'https://v.test/v1', apiKey: 'sk-v', model: 'vision' } } },
    { description: 'x', image: IMAGE },
    { fetch: err },
  ), null);

  assert.equal(await locateWithVision({}, { description: 'x', image: IMAGE }, { fetch: async () => ({}) }), null);
});

test('locateWithManina parses point and on_screen, normalizes pixels', async () => {
  const fetchMock = async () => ({
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: { get: () => 'application/json' },
    json: async () => ({ point: { x: 210, y: 380 }, on_screen: true }),
  });
  const res = await locateWithManina(
    { locator: { manina: { url: 'https://manina.test/locate', apiKey: 'sk-m' } } },
    { description: 'Wi-Fi', image: { dataUrl: 'data:image/jpeg;base64,abc', width: 420, height: 760 } },
    { fetch: fetchMock },
  );
  assert.equal(res.source, 'manina');
  assert.equal(res.x, 0.5);
  assert.ok(Math.abs(res.y - 380 / 760) < 1e-6);
});

test('locateWithManina returns null when on_screen is false or parsing fails', async () => {
  const off = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ point: { x: 0.5, y: 0.5 }, on_screen: false }),
  });
  assert.equal(await locateWithManina(
    { locator: { manina: { url: 'https://manina.test/locate' } } },
    { description: 'x', image: IMAGE },
    { fetch: off },
  ), null);

  const bad = async () => ({ ok: true, status: 200, json: async () => ({ point: null }) });
  assert.equal(await locateWithManina(
    { locator: { manina: { url: 'https://manina.test/locate' } } },
    { description: 'x', image: IMAGE },
    { fetch: bad },
  ), null);

  const httpErr = async () => ({ ok: false, status: 500, statusText: 'Error' });
  assert.equal(await locateWithManina(
    { locator: { manina: { url: 'https://manina.test/locate' } } },
    { description: 'x', image: IMAGE },
    { fetch: httpErr },
  ), null);
});

// ---------------------------------------------------------------------------
// createLocator priority and degradation
// ---------------------------------------------------------------------------

const CHAIN_CONFIG = {
  locator: {
    provider: 'auto',
    manina: { url: 'https://manina.test/locate', apiKey: 'sk-manina-secret' },
    vision: { baseUrl: 'https://vision.test/v1', apiKey: 'sk-vision-secret', model: 'vision' },
  },
};

test('createLocator tries android-ui first and does not call remote services', async () => {
  const calls = [];
  const fetchMock = async (url) => {
    calls.push(url);
    return jsonResponse('{"x":0.1,"y":0.2}');
  };
  const locate = createLocator(CHAIN_CONFIG, { fetch: fetchMock });
  const res = await locate({ description: 'Wi-Fi', image: IMAGE, uiTree: UI_XML });
  assert.equal(res.source, 'android-ui');
  assert.equal(calls.length, 0);
});

test('createLocator degrades android-ui → manina → vision in order', async () => {
  const calls = [];
  const fetchMock = async (url) => {
    calls.push(url);
    if (url.includes('manina')) return { ok: true, status: 200, json: async () => ({ point: { x: 0.3, y: 0.4 }, on_screen: true }) };
    return jsonResponse('{"x":0.5,"y":0.6}');
  };
  const locate = createLocator(CHAIN_CONFIG, { fetch: fetchMock });

  // No UI tree: android-ui skipped, manina answers.
  const maninaHit = await locate({ description: 'Bluetooth', image: IMAGE });
  assert.equal(maninaHit.source, 'manina');
  assert.equal(calls.filter((u) => u.includes('manina')).length, 1);

  // Manina reports off-screen: fall through to vision.
  const offMock = async (url) => {
    calls.push(url);
    if (url.includes('manina')) return { ok: true, status: 200, json: async () => ({ point: { x: 0.3, y: 0.4 }, on_screen: false }) };
    return jsonResponse('{"x":0.5,"y":0.6}');
  };
  const locate2 = createLocator(CHAIN_CONFIG, { fetch: offMock });
  const visionHit = await locate2({ description: 'Bluetooth', image: IMAGE });
  assert.equal(visionHit.source, 'vision');
});

test('createLocator returns null and never throws when every stage fails', async () => {
  const rejectMock = async () => { throw new Error('network down'); };
  const locate = createLocator(CHAIN_CONFIG, { fetch: rejectMock });
  const res = await locate({ description: 'ghost', image: IMAGE, uiTree: UI_XML });
  assert.equal(res, null);
});

test('createLocator honors an explicit locator provider', async () => {
  const calls = [];
  const fetchMock = async (url) => {
    calls.push(url);
    return jsonResponse('{"x":0.7,"y":0.8}');
  };
  const locate = createLocator(
    { locator: { provider: 'vision', vision: { baseUrl: 'https://vision.test/v1', apiKey: 'sk-v', model: 'vision' } } },
    { fetch: fetchMock },
  );
  const res = await locate({ description: 'x', image: IMAGE, uiTree: UI_XML });
  assert.equal(res.source, 'vision');
  assert.equal(calls.length, 1);
});

// ---------------------------------------------------------------------------
// Decider
// ---------------------------------------------------------------------------

test('heuristic decider scores plain taps low and risk words high', async () => {
  const decider = createDecider({});
  const plain = await decider.decide('risk', { command: { type: 'tap', x: 0.5, y: 0.5 } });
  assert.equal(plain.source, 'heuristic');
  assert.ok(plain.score < 0.7);

  const risky = await decider.decide('risk', {
    command: { type: 'tap', x: 0.5, y: 0.5 },
    target: { label: 'Delete account' },
  });
  assert.ok(risky.score >= 0.7);
  assert.ok(risky.flags.some((f) => f.startsWith('risk-word:')));
});

test('heuristic decider flags multiline input and password targets', async () => {
  const decider = createDecider({});
  const multiline = await decider.decide('risk', { command: { type: 'type', text: 'line1\nline2' } });
  assert.ok(multiline.flags.includes('multiline-type'));
  assert.ok(multiline.score >= 0.7);

  const pwd = await decider.decide('risk', { command: { type: 'type', text: 'code' }, target: { password: true } });
  assert.ok(pwd.flags.includes('password-field'));
  assert.equal(pwd.score, 0.95);
});

test('heuristic decider chooseTarget selects the matching candidate index', async () => {
  const decider = createDecider({});
  const hit = await decider.decide('target', { description: 'Wi-Fi', candidates: ['Settings', 'Wi-Fi', 'Bluetooth'] });
  assert.equal(hit.index, 1);
  assert.equal(hit.source, 'heuristic');

  const miss = await decider.decide('target', { description: '不存在', candidates: ['Settings'] });
  assert.equal(miss.index, null);
});

test('remote decider validates the JSON schema and returns the risk score', async () => {
  const fetchMock = async () => jsonResponse(JSON.stringify({ score: 0.9, reasons: ['send'] }));
  const decider = createDecider(
    { decider: { provider: 'openai-compatible', baseUrl: 'https://d.test/v1', apiKey: 'sk-d', model: 'm' } },
    { fetch: fetchMock },
  );
  const res = await decider.decide('risk', { command: { type: 'tap' }, target: { label: 'Send' } });
  assert.equal(res.source, 'openai-compatible');
  assert.equal(res.score, 0.9);
  assert.deepEqual(res.flags, ['send']);
});

test('remote decider fails closed on schema mismatch or transport/abort error', async () => {
  const badSchema = async () => jsonResponse('{"score":"high"}');
  const d1 = createDecider(
    { decider: { provider: 'openai-compatible', baseUrl: 'https://d.test/v1', apiKey: 'sk-d', model: 'm' } },
    { fetch: badSchema },
  );
  const closed = await d1.decide('risk', { command: { type: 'tap' } });
  assert.equal(closed.source, 'fallback');
  assert.equal(closed.score, 1);
  assert.ok(closed.flags.includes('risk-error'));

  const aborted = async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; };
  const d2 = createDecider(
    { decider: { provider: 'openai-compatible', baseUrl: 'https://d.test/v1', apiKey: 'sk-d', model: 'm' } },
    { fetch: aborted },
  );
  const closed2 = await d2.decide('risk', { command: { type: 'tap' } });
  assert.equal(closed2.source, 'fallback');
  assert.equal(closed2.score, 1);
});

test('remote decider falls back to heuristic for non-risk kinds on failure', async () => {
  const broken = async () => { throw new Error('network'); };
  const decider = createDecider(
    { decider: { provider: 'openai-compatible', baseUrl: 'https://d.test/v1', apiKey: 'sk-d', model: 'm' } },
    { fetch: broken },
  );
  const step = await decider.decide('step_done', { hintDone: false });
  assert.equal(step.source, 'heuristic');
  assert.equal(step.value, false);
});

// ---------------------------------------------------------------------------
// Import-time purity: no DOM / window / fetch access at module load
// ---------------------------------------------------------------------------

test('module loads without touching window, document or fetch globals', () => {
  assert.equal(typeof globalThis.window, 'undefined');
  assert.equal(typeof globalThis.document, 'undefined');
  // Re-importing the same specifier must not require a fetch global.
  return import('../src/web/ai/providers.js').then((mod) => {
    assert.ok(typeof mod.streamPlanner === 'function');
    assert.ok(typeof mod.createLocator === 'function');
    assert.ok(typeof mod.createDecider === 'function');
  });
});
