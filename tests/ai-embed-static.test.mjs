import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const embedSrc = readFileSync(path.join(root, 'src/web/embed.js'), 'utf8');
const dtsSrc = readFileSync(path.join(root, 'npm/index.d.ts'), 'utf8');

test('embed.js has no static import statement', () => {
  assert.doesNotMatch(embedSrc, /^\s*import\s/m);
});

test('embed.js exposes snapshot / longPress / scroll / createAI', () => {
  for (const name of ['snapshot', 'longPress', 'scroll', 'createAI']) {
    assert.match(embedSrc, new RegExp(`\\b${name}\\s*\\(`), `missing public method ${name}`);
  }
});

test('embed.js increments seq on each decoded frame', () => {
  assert.match(embedSrc, /seq:\s*0/);
  assert.match(embedSrc, /st\.seq\+\+/);
  assert.match(embedSrc, /seq:\s*st\.seq/);
});

test('createAI is the only place that dynamically imports /ai.js', () => {
  const dynamicImports = embedSrc.match(/import\s*\(/g) || [];
  assert.equal(dynamicImports.length, 1, 'exactly one dynamic import');

  const aiJsRefs = embedSrc.match(/'\/ai\.js'/g) || [];
  assert.equal(aiJsRefs.length, 1, '/ai.js module literal referenced once');

  // The /ai.js literal must live inside the createAI method body, not at module top level.
  const createAIBlock = embedSrc.slice(
    embedSrc.indexOf('createAI('),
    embedSrc.indexOf('_makeHost()'),
  );
  assert.match(createAIBlock, /import\([^)]*'\/ai\.js'\)/);
});

test('base embed.js issues no AI network request', () => {
  // No fetch to AI endpoints; the only fetch in the host adapter is the optional /ui-tree tree.
  const fetches = embedSrc.match(/fetch\s*\(/g) || [];
  assert.equal(fetches.length, 1);
  assert.match(embedSrc, /fetch\(origin \+ '\/ui-tree'\)/);
  assert.doesNotMatch(embedSrc, /fetch\([^)]*\/ai/);
  assert.doesNotMatch(embedSrc, /['"]\/ai\/settings['"]/);
});

test('host adapter fetches /ui-tree as XML text and wires config.onConfirm', () => {
  assert.match(embedSrc, /fetch\(origin \+ '\/ui-tree'\)/);
  assert.match(embedSrc, /return await res\.text\(\)/);
  assert.doesNotMatch(embedSrc, /return await res\.json\(\)/);
  assert.match(embedSrc, /typeof config\.onConfirm === 'function'/);
  assert.match(embedSrc, /host\.requestConfirm = /);
});

test('snapshot enforces display-orientation JPEG rules', () => {
  assert.match(embedSrc, /'image\/jpeg'/);
  assert.match(embedSrc, /maxEdge\s*=\s*clamp\(Math\.round\(opts\.maxEdge \?\? 1024\)/);
  assert.match(embedSrc, /JPEG_BUDGET\s*=\s*1\.5 \* 1024 \* 1024/);
  assert.match(embedSrc, /throw new Error\('no frame'\)/);
  // Rotated drawing: translate center, rotate, scale source into destination, draw centered.
  assert.match(embedSrc, /octx\.translate\(dstW \/ 2, dstH \/ 2\)/);
  assert.match(embedSrc, /octx\.rotate\(\(rotation \* Math\.PI\) \/ 180\)/);
  assert.match(embedSrc, /octx\.scale\(scale, scale\)/);
  assert.match(embedSrc, /octx\.drawImage\(src, -src\.width \/ 2, -src\.height \/ 2\)/);
});

test('longPress / scroll wire up control messages with clamping', () => {
  assert.match(embedSrc, /type:\s*'long_press'/);
  assert.match(embedSrc, /duration_ms:\s*clamp\(Math\.round\(durationMs\), 300, 3000\)/);
  assert.match(embedSrc, /type:\s*'scroll', x, y, dx, dy/);
});

test('host adapter exposes the contract §4.1 interface', () => {
  for (const name of ['getDeviceState', 'getFrameSeq', 'capture', 'sendControl', 'fetchUiTree']) {
    assert.match(embedSrc, new RegExp(`${name}\\s*\\(`), `missing host method ${name}`);
  }
  assert.match(embedSrc, /wsOpen:\s*!!\(st\.ws && st\.ws\.readyState === 1\)/);
  assert.match(embedSrc, /hasFrame:\s*st\.ready && cv\.width > 1 && cv\.height > 1/);
});

test('embed.js has responsive default height and avoids strict size containment collapse', () => {
  assert.doesNotMatch(embedSrc, /contain:\s*strict/);
  assert.match(embedSrc, /aspect-ratio:\s*9\/19\.5/);
  assert.match(embedSrc, /width:\s*min\(100%,420px\)/);
});

test('embed.js resolves script URL for module/bundled hosts and derives /ai.js origin from ws', () => {
  assert.match(embedSrc, /document\.currentScript/);
  assert.match(embedSrc, /performance\.getEntriesByType\('resource'\)/);
  assert.match(embedSrc, /originFromWs\(/);
  assert.match(embedSrc, /typeof globalThis\.PHONEBEAM_WS === 'string'/);
});

test('embed.js reports CSP-blocked WebSocket construction and failed auto-derived hosts', () => {
  assert.match(embedSrc, /new WebSocket\(url\)/);
  assert.match(embedSrc, /catch \(e\)[\s\S]*websocket blocked/);
  assert.match(embedSrc, /宿主页面 CSP 的 connect-src/);
  assert.match(embedSrc, /若 embed\.js 由宿主项目托管或打包/);
});

test('index.d.ts declares the AI type surface', () => {
  const required = [
    'PhoneBeamSnapshot',
    'PhoneBeamAIPlannerConfig',
    'PhoneBeamAILocatorConfig',
    'PhoneBeamAIDeciderConfig',
    'PhoneBeamAILimits',
    'PhoneBeamAIConfig',
    'PhoneBeamAIRunResult',
    'PhoneBeamAIStep',
    'PhoneBeamAIActionMetrics',
    'PhoneBeamAIState',
    'PhoneBeamAI',
  ];
  for (const name of required) {
    assert.match(dtsSrc, new RegExp(`(interface|type)\\s+${name}\\b`), `missing type ${name}`);
  }
});

test('index.d.ts keeps the public Node helper compatible', () => {
  assert.match(dtsSrc, /startPhoneBeam\(/);
  assert.match(dtsSrc, /interface PhoneBeamSession/);
  assert.match(dtsSrc, /resolveExe\(/);
});

test('index.d.ts type declaration braces are balanced', () => {
  let depth = 0;
  for (const ch of dtsSrc) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    assert.ok(depth >= 0, 'unbalanced closing brace');
  }
  assert.equal(depth, 0, 'unbalanced opening brace');
});
