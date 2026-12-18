/**
 * Static assertions for the standalone (`?app=1`) edge-to-edge redesign.
 *
 * New layout contract:
 * - standalone window has no inner framing and no flat black backdrop: the picture fits the
 *   whole stage and a blurred ambient canvas fills any letterbox area;
 * - the 19-button dock is a 2-row x 8-column frosted grid floating over the picture bottom
 *   (separators hidden), never an external side capsule;
 * - text bar / AI panel / confirm bar are stacked upward above the dock through CSS variables
 *   computed by syncDock(), so none of them overlap;
 * - `?embed=1` stays picture-only: no ambient canvas, no dock, no AI UI.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const html = readFileSync(root + 'src/web/index.html', 'utf8');
const mainRs = readFileSync(root + 'src/main.rs', 'utf8');

test('standalone stage is full-bleed with no inner padding or flat black background', () => {
  assert.match(html, /html\.app main#stage\s*\{[^}]*position:fixed;\s*inset:0;\s*padding:0;/);
  assert.match(html, /html\.app #ambient\s*\{[^}]*display:block;[^}]*position:absolute;/);
  assert.match(html, /html\.app #ambient\s*\{[^}]*filter:blur\(/);
  assert.match(html, /html\.app canvas#screen\s*\{[^}]*background:transparent;/);
  assert.doesNotMatch(html, /--dock-pad/);
});

test('standalone dock is a floating bottom 2-row grid with separators hidden', () => {
  const dock = html.match(/html\.app #side\s*\{([^}]*)\}/);
  assert.ok(dock, 'missing html.app #side rule');
  const body = dock[1];
  assert.match(body, /position:absolute;/);
  assert.match(body, /left:50%;/);
  assert.match(body, /bottom:var\(--toolbar-bottom,\s*14px\);/);
  assert.match(body, /transform:translateX\(-50%\);/);
  assert.match(body, /display:grid;/);
  assert.match(body, /grid-template-columns:repeat\(8,\s*1fr\);/);
  assert.match(body, /grid-auto-rows:30px;/);
  assert.match(body, /backdrop-filter:blur\(/);
  assert.match(html, /html\.app #side \.sep\s*\{\s*display:none;\s*\}/);
  assert.doesNotMatch(body, /right:10px|top:50%|flex-direction:column/);
});

test('all standalone overlays stack above the dock via dedicated CSS variables', () => {
  for (const [sel, varName] of [
    ['#ai-panel', '--panel-bottom'],
    ['#ai-confirm', '--confirm-bottom'],
    ['\\.textbar', '--textbar-bottom'],
  ]) {
    const re = new RegExp('html\\.app ' + sel + '\\s*\\{[^}]*bottom:var\\(' + varName);
    assert.match(html, re, `${sel} must use bottom:var(${varName})`);
  }
  assert.match(html, /html\.app \.overlay\s*\{\s*inset:0;/);
  assert.match(html, /html\.app \.modal\s*\{\s*inset:0;/);
});

test('syncDock stacks textbar, panel and confirm above the dock and observes the textbar', () => {
  assert.match(html, /function syncDock\(\)/);
  assert.match(html, /sideBottom \+ sideH \+ 10/);
  assert.match(html, /--textbar-bottom/);
  assert.match(html, /--panel-bottom/);
  assert.match(html, /--confirm-bottom/);
  assert.match(html, /dockObs\.observe\(textbarEl,\s*\{\s*attributes:\s*true,\s*attributeFilter:\s*\['hidden'\]\s*\}\)/);
  assert.match(html, /dockRo\.observe\(sideEl\)/);
});

test('ambient canvas exists only in standalone app mode and stays hidden in embed mode', () => {
  assert.match(html, /#ambient\s*\{\s*display:none;\s*\}/);
  assert.match(html, /<canvas id="ambient"[^>]*aria-hidden="true"><\/canvas>/);
  // Before a real frame arrives the ambient copy and picture must stay invisible, so an
  // empty/no-device window shows the full-bleed stage gradient rather than a black canvas.
  assert.match(html, /html\.app #ambient\s*\{[^}]*opacity:0;/);
  assert.match(html, /html\.app #ambient\.ready\s*\{\s*opacity:\.94;\s*\}/);
  assert.match(html, /html\.app:not\(\.has-frame\) canvas#screen\s*\{\s*visibility:hidden;\s*\}/);
  assert.match(html, /ambientCanvas\.classList\.add\('ready'\)/);
  assert.match(html, /document\.documentElement\.classList\.add\('has-frame'\)/);
  assert.match(html, /if \(!state\.ready && canvas\.width === 16 && canvas\.height === 9\) return;/);
  // Empty platform state defaults to the Android two-row set instead of 19 buttons in 3 rows.
  assert.match(html, /body:not\(\[data-platform="ios"\]\) \.only-ios\s*\{\s*display:none !important;\s*\}/);
  const embedRule = html.match(/html\.embed header, html\.embed footer, html\.embed #side\s*\{[^}]*\}/);
  assert.ok(embedRule, 'embed mode must still force-hide header, footer and #side');
  assert.match(embedRule[0], /display:none !important;/);
  assert.match(html, /html\.embed #ai-btn, html\.embed #ai-panel, html\.embed #ai-confirm, html\.embed #ai-privacy, html\.embed #ai-settings\s*\{[^}]*display:none !important;/);
  // html.app rules cannot match in embed mode: embed adds only min+embed, never app.
  assert.match(html, /if \(embed\) \{ c\.add\('min', 'embed'\); \}\s*else if \(\/\[\?&\]app=\/\.test\(location\.search\)\) \{ c\.add\('min', 'app'\); \}/);
  assert.match(html, /if \(isApp && ambientCtx && \(state\.decoded & 1\) === 0\)/);
});

test('standalone window sizing has no inner frame padding and tracks device aspect ratio', () => {
  assert.match(mainRs, /const FRAME_PAD_X: u32 = 0;/);
  assert.match(mainRs, /const FRAME_PAD_Y: u32 = 0;/);
  assert.match(mainRs, /let win_h = sh\.saturating_sub\(12\)\.min\(960\)\.max\(420\);/);
  assert.match(mainRs, /let phone_h = win_h\.saturating_sub\(FRAME_PAD_Y \+ CHROME_FRAME_Y\)\.max\(320\) as f64;/);
  assert.match(mainRs, /let phone_w = \(phone_h \* \(dw \/ dh\)\)\.round\(\)\.clamp\(180\.0, 900\.0\) as u32;/);
  assert.match(mainRs, /let win_w = phone_w \+ FRAME_PAD_X \+ CHROME_FRAME_X;/);
});

test('redesigned inline scripts parse cleanly', () => {
  const blocks = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(blocks.length >= 1);
  for (const block of blocks) {
    if (!block.trim()) continue;
    const res = spawnSync(process.execPath, ['--check'], { input: block, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr || res.stdout);
  }
});