/**
 * Static assertions for the standalone AI panel wiring.
 *
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §5.1 / §5.2 / §7.3; shared contract §4.5 / §5.
 * These tests parse source text only — no DOM, no network, no engine import.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const html = readFileSync(root + 'src/web/index.html', 'utf8');
const ui = readFileSync(root + 'src/web/ai/ui.js', 'utf8');

const AI_IDS = ['#ai-btn', '#ai-panel', '#ai-confirm', '#ai-privacy', '#ai-settings'];

test('embed mode hides every AI selector', () => {
  for (const id of AI_IDS) {
    const re = new RegExp('html\\.embed\\s+' + id.replace('#', '#'));
    assert.match(html, re, `${id} missing from the html.embed hide rule`);
  }
});

test('index.html never statically loads /ai.js', () => {
  assert.doesNotMatch(html, /<script[^>]+src=["']\/ai\.js["']/);
  assert.doesNotMatch(html, /<script[^>]+src=["']\/ai\/[^"']*\.js["']/);
});

test('index.html exposes the AI bridge and lazy dynamic import', () => {
  assert.match(html, /window\.__phoneBeamBridge\s*=/);
  assert.match(html, /const\s+bridge\s*=\s*\{/);
  for (const field of [
    'getDeviceState', 'getFrameSeq', 'capture', 'sendControl',
    'fetchUiTree', 'getSettings', 'saveSettings', 'closeTextBar', 'toast',
  ]) {
    assert.match(html, new RegExp(field + '\\s*[:,]'), `bridge field ${field} missing`);
  }
  assert.match(html, /import\(['"]\/ai\.js['"]\)/);
  assert.match(html, /mountStandalonePanel\(/);
});

test('index.html increments the frame sequence per decoded frame', () => {
  assert.match(html, /seq\s*:\s*0/);
  assert.match(html, /state\.seq\+\+/);
});

test('ui.js exports mountStandalonePanel', () => {
  assert.match(ui, /export\s+async\s+function\s+mountStandalonePanel\s*\(/);
});

test('ui.js never writes the apiKey to console output', () => {
  const lines = ui.split('\n');
  for (const line of lines) {
    if (/console\.(log|debug|info|warn|error)/.test(line)) {
      assert.ok(!/apiKey|api_key|secret|password/i.test(line), 'secret may not reach console: ' + line);
    }
  }
  // Only desensitized debug output is allowed; plain console.log must be absent.
  assert.doesNotMatch(ui, /console\.log\(/);
});

test('ui.js references the contract safety/command helpers', () => {
  assert.match(ui, /import\s*\{\s*describeCommand\s*\}\s*from\s*'\.\/commands\.js'/);
  assert.match(ui, /import\s*\{\s*maskSecret\s*,\s*CONFIRM_TIMEOUT_MS\s*\}\s*from\s*'\.\/safety\.js'/);
});

test('ui.js parses as an ES module (node --check)', () => {
  const res = spawnSync(process.execPath, ['--check', '--input-type=module'], {
    input: ui,
    encoding: 'utf8',
  });
  assert.equal(res.status, 0, res.stderr || res.stdout);
});

test('index.html inline scripts parse as classic scripts', () => {
  const blocks = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(blocks.length >= 1, 'no inline script blocks found');
  for (const block of blocks) {
    if (!block.trim()) continue;
    const res = spawnSync(process.execPath, ['--check'], { input: block, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr || res.stdout);
  }
});
