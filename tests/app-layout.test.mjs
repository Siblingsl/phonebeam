/**
 * Static assertions for the standalone (`?app=1`) window shell.
 *
 * Layout contract (2026-12-18, second redesign):
 * - the OS caption is removed from outside (`window::attach`), the page draws its own title
 *   bar with device name + status dot + settings + minimise/maximise/close;
 * - the title bar drags the window through pointer events + `/window/rect`, double click
 *   maximises, the 8 edge/corner grips resize through `/window/rect`, and the window stays
 *   full-bleed: no DWM rounding / border / frame extension and no tao undecorated-shadow insets;
 * - the control dock is collapsed by default behind a half-circle handle pinned to the right
 *   edge; it expands into a draggable frosted panel whose position is kept in localStorage and
 *   clamped inside the window; Esc collapses it again;
 * - text bar / AI panel / confirm bar stay anchored to the window bottom and are lifted above
 *   the dock when it is open, so nothing overlaps;
 * - `?embed=1` stays picture-only: no ambient canvas, no window chrome, no AI UI, no /ai.js.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const html = readFileSync(root + 'src/web/index.html', 'utf8');
const mainRs = readFileSync(root + 'src/main.rs', 'utf8');
const windowRs = readFileSync(root + 'src/window.rs', 'utf8');
const serverRs = readFileSync(root + 'src/server.rs', 'utf8');

test('standalone stage is full-bleed with no inner padding or flat black background', () => {
  assert.match(html, /html\.app main#stage\s*\{[^}]*position:fixed;\s*inset:0;\s*padding:0;/);
  assert.match(html, /html\.app\.managed main#stage\s*\{\s*inset:36px 0 0 0;\s*\}/);
  assert.match(html, /html\.app #ambient\s*\{[^}]*display:block;[^}]*position:absolute;/);
  assert.match(html, /html\.app #ambient\s*\{[^}]*filter:blur\(/);
  assert.match(html, /html\.app canvas#screen\s*\{[^}]*background:transparent;/);
});

test('page-drawn title bar replaces the OS caption and is app+managed scoped', () => {
  assert.match(html, /<div id="appbar" role="banner"/);
  assert.match(html, /id="ab-name"/);
  assert.match(html, /id="ab-state"/);
  assert.match(html, /id="ab-settings"/);
  assert.match(html, /id="ab-min"/);
  assert.match(html, /id="ab-max"/);
  assert.match(html, /id="ab-close"/);
  assert.match(html, /html\.app #appbar\s*\{[^}]*position:fixed;[^}]*height:36px;/);
  assert.match(html, /html\.app\.managed #appbar\s*\{\s*display:flex;\s*\}/);
  // Title-bar drag is pointer-driven with screen coordinates, driving /window/rect in physical px.
  assert.match(html, /appbarEl\.addEventListener\('pointerdown'/);
  assert.match(html, /const dx = e\.screenX - drag\.sx, dy = e\.screenY - drag\.sy;/);
  assert.match(html, /x: Math\.round\(drag\.base\.x \+ dx \* drag\.dpr\)/);
  assert.match(html, /y: Math\.round\(drag\.base\.y \+ dy \* drag\.dpr\)/);
  assert.match(html, /if \(dx \* dx \+ dy \* dy < 9\) return;/);
  assert.match(html, /appbarEl\.setPointerCapture\(e\.pointerId\)/);
  assert.match(html, /appbarEl\.releasePointerCapture\(d\.id\)/);
  assert.match(html, /appbarEl\.addEventListener\('lostpointercapture', endTitleDrag\)/);
  // The base rect is fetched fresh on pointerdown so an externally moved window never jumps.
  assert.match(html, /drag = \{ id, sx: e\.screenX, sy: e\.screenY, base: null,/);
  assert.match(html, /if \(!drag \|\| drag\.id !== id \|\| !info \|\| !info\.rect\) return;\s*drag\.base = info\.rect;/);
  assert.match(html, /if \(e\.detail > 1 \|\| win\.maximized\) return;/);
  assert.ok(!/winPost\('drag'/.test(html), 'title bar must not call the removed native move loop');
  assert.match(html, /addEventListener\('dblclick'[\s\S]{0,220}toggle-maximize/);
  // No hard-coded window buttons in CSS: the icons come from the sprite.
  assert.match(html, /<symbol id="i-min"/);
  assert.match(html, /<symbol id="i-max"/);
  assert.match(html, /<symbol id="i-restore"/);
  assert.match(html, /<symbol id="i-close"/);
});

test('edge and corner grips drive the window rect with a minimum size', () => {
  for (const dir of ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se']) {
    assert.match(html, new RegExp('class="rz rz-' + dir + '"\\s+data-dir="' + dir + '"'));
  }
  assert.match(html, /\.rz-se\s*\{[^}]*cursor:nwse-resize;/);
  // The grips must sit outside <main id="stage">: stage is inset 36px from the top (title bar)
  // and clips its children, so nested grips can't be hit along the window's top edge.
  const stageHtml = html.slice(html.indexOf('<main id="stage">'), html.indexOf('</main>'));
  assert.ok(!/class="rz /.test(stageHtml), 'resize grips must be direct children of <body>, not of #stage');
  const gripsAt = html.indexOf('<div class="rz rz-n"');
  assert.ok(gripsAt > html.indexOf('</main>'), 'grips follow </main>');
  assert.match(html, /html\.app\.managed \.rz\s*\{\s*display:block;\s*\}/);
  assert.match(html, /winPost\('rect',\s*\{\s*x,\s*y,\s*w,\s*h\s*\}\)/);
  // A resize grip takes its base rect from a fresh /window/info, never the cached win.info,
  // and measures the pointer in screen coordinates: a w/n edge drag moves the window origin
  // with the cursor, so clientX/clientY would freeze and the resize would collapse into a move.
  assert.match(html, /const sx = e\.screenX, sy = e\.screenY;\s*const info = \(await winInfo\(\)\) \|\| \(win\.info && win\.info\.rect \? win\.info : null\);/);
  assert.match(html, /rz = \{ dir: h\.dataset\.dir, base: info\.rect, sx, sy, dpr, last: 0 \};/);
  assert.match(html, /const dx = Math\.round\(\(e\.screenX - rz\.sx\) \* rz\.dpr\);/);
  assert.match(html, /const dy = Math\.round\(\(e\.screenY - rz\.sy\) \* rz\.dpr\);/);
  assert.match(html, /if \(rz && \(!e \|\| e\.type === 'pointerup'\)\) applyResize\(e\);/);
  assert.ok(!/e\.clientX - rz\.sx/.test(html), 'resize must not use client coordinates');
  assert.match(html, /if \(w < 320\)/);
  assert.match(html, /if \(h < 400\)/);
});

test('dock starts collapsed behind a half-circle handle and expands on click', () => {
  assert.match(html, /<button id="dock-fab"[^>]*aria-expanded="false"/);
  assert.match(html, /html\.app #dock-fab\s*\{[^}]*right:0;[^}]*width:14px;[^}]*height:42px;[^}]*border-radius:14px 0 0 14px;/);
  assert.match(html, /html\.app #side\s*\{[^}]*display:none;/);
  assert.match(html, /html\.app\.dock-open #side\s*\{\s*display:grid;\s*\}/);
  assert.match(html, /fabEl\.addEventListener\('click', toggleDock\)/);
  assert.match(html, /function setDockOpen\(open\)/);
  assert.match(html, /setDockOpen\(!appRoot\.classList\.contains\('dock-open'\)\)/);
  // Esc collapses the dock before it falls through to the device back key.
  assert.match(html, /if \(!\$\('settings'\)\.hidden\) \{ \$\('settings'\)\.hidden = true; \}\s*else if \(appRoot\.classList\.contains\('dock-open'\)\) \{ setDockOpen\(false\); \}/);
});

test('expanded dock is a draggable floating panel persisted to localStorage and clamped', () => {
  assert.match(html, /<div id="dock-grip"[^>]*role="separator"><\/div>/);
  assert.match(html, /html\.app #side\s*\{[^}]*position:fixed;[^}]*left:var\(--dock-x/);
  assert.match(html, /grid-template-columns:repeat\(8,\s*1fr\);/);
  assert.match(html, /grid-auto-rows:30px;/);
  assert.match(html, /backdrop-filter:blur\(/);
  assert.match(html, /const DOCK_KEY = 'pb\.dock';/);
  assert.match(html, /localStorage\.setItem\(DOCK_KEY/);
  assert.match(html, /localStorage\.getItem\(DOCK_KEY\)/);
  assert.match(html, /function clampDock\(x, y\)/);
  assert.match(html, /Math\.min\(b\.maxX,\s*Math\.max\(b\.minX/);
  assert.match(html, /gripEl\.addEventListener\('pointerdown'/);
  assert.match(html, /applyDockPos\(start\.left \+ ev\.clientX - start\.x, start\.top \+ ev\.clientY - start\.y, true\)/);
});

test('overlays stay anchored to the window and lift above an open dock', () => {
  for (const [sel, varName] of [
    ['#ai-panel', '--panel-bottom'],
    ['#ai-confirm', '--confirm-bottom'],
    ['\\.textbar', '--textbar-bottom'],
  ]) {
    const re = new RegExp('html\\.app ' + sel + '\\s*\\{[^}]*bottom:var\\(' + varName);
    assert.match(html, re, `${sel} must use bottom:var(${varName})`);
  }
  assert.match(html, /function positionOverlays\(\)/);
  assert.match(html, /window\.innerHeight - r\.top\) \+ 8/);
  assert.match(html, /dockObs\.observe\(textbarEl,\s*\{\s*attributes:\s*true,\s*attributeFilter:\s*\['hidden'\]\s*\}\)/);
});

test('settings sheet only exposes switches backed by real Win32 actions', () => {
  assert.match(html, /id="set-ontop"/);
  assert.match(html, /id="set-remember"/);
  assert.match(html, /id="set-ai"/);
  assert.match(html, /id="set-version"/);
  assert.match(html, /winPost\('always-on-top',\s*\{\s*value:\s*on\s*\}\)/);
  assert.match(html, /winPost\('remember',\s*\{\s*value:\s*on\s*\}\)/);
  assert.ok(!/id="set-.*-fake"/.test(html), 'no decorative switches');
  // Every settings row must be a real action or pure information.
  const rows = (html.match(/<div class="set-row">/g) || []).length;
  assert.equal(rows, 5);
});

test('window.rs strips the caption, keeps the window full-bleed (no DWM ring) and persists geometry', () => {
  assert.match(windowRs, /WS_CAPTION \| WS_THICKFRAME \| WS_BORDER \| WS_DLGFRAME/);
  assert.match(windowRs, /\| WS_POPUP/);
  // Full-bleed: square corners (no rounded cut-out), no border colour, no frame extension.
  assert.match(windowRs, /const DWMWCP_DONOTROUND: i32 = 1;/);
  assert.ok(!/DWMWCP_ROUND/.test(windowRs.replace(/\/\/.*$/gm, '')), 'no DWM rounded corners: they cut translucent pixels out of the outer edge');
  assert.match(windowRs, /DWMWA_BORDER_COLOR/);
  assert.match(windowRs, /let margins = sys::MARGINS::default\(\);/);
  assert.ok(!/MARGINS \{ left: 1, right: 1, top: 1, bottom: 1 \}/.test(windowRs), 'no 1px frame extension');
  assert.match(windowRs, /\$LOCALAPPDATA|LOCALAPPDATA/);
  // The failed cross-thread move loop (ReleaseCapture + WM_NCLBUTTONDOWN) is gone: the page
  // drags the window itself through /window/rect, the server only clamps and applies it.
  assert.ok(!/WM_NCLBUTTONDOWN|start_native_drag|ReleaseCapture/.test(windowRs.replace(/\/\/.*$/gm, '')), 'no cross-thread native move loop in code');
  assert.match(windowRs, /"rect" => \{/);
  assert.match(windowRs, /let \(x, y, w, h\) = clamp_rect\(hwnd, x, y, w, h\);/);
  assert.match(windowRs, /HWND_TOPMOST|hwnd: isize = -1|isize = -1/);
  assert.match(windowRs, /pub fn attach\(port: u16, device: String\)/);
  assert.match(windowRs, /if has_caption\(hwnd\) \{\s*apply_frameless\(hwnd\);/);
});

test('the standalone window is a native frameless WebView2 shell that falls back to Chromium', () => {
  const desktopRs = readFileSync(root + 'src/desktop.rs', 'utf8');
  assert.match(desktopRs, /decorations\(false\)/);
  // No tao shadow insets (WM_NCCALCSIZE would shrink the client area by ~9px) and no tao
  // WM_NCHITTEST edge grip that would swallow the page's `.rz` handles.
  assert.match(desktopRs, /with_undecorated_shadow\(false\)/);
  assert.match(desktopRs, /with_resizable\(false\)/);
  assert.match(desktopRs, /wry::WebViewBuilder::new\(\)/);
  assert.match(desktopRs, /with_any_thread\(true\)/);
  assert.match(desktopRs, /crate::window::adopt\(hwnd, port, device, true\)/);
  // main.rs tries the native shell first and only then the Chrome --app window.
  const nativeCall = mainRs.indexOf('desktop::open(');
  const chromiumCall = mainRs.indexOf('spawn_app(');
  assert.ok(nativeCall > 0 && chromiumCall > nativeCall, 'native shell must be tried before Chrome');
  assert.match(mainRs, /mod desktop;/);
});

test('remembered geometry never stores the iconic placeholder rect', () => {
  assert.match(windowRs, /fn usable_rect\(hwnd: isize\)/);
  assert.match(windowRs, /sys::IsIconic\(hwnd\)/);
  assert.match(windowRs, /if w < 200 \|\| h < 200 \|\| x < -10_000 \|\| y < -10_000 \{/);
  assert.match(windowRs, /pub fn IsIconic\(h: isize\) -> i32;/);
});

test('server exposes same-origin window endpoints only', () => {
  assert.match(serverRs, /\("GET", "\/window\/info"\)/);
  assert.match(serverRs, /p\.starts_with\("\/window\/"\)/);
  assert.match(serverRs, /crate::window::command\(p, &body\)/);
  assert.match(serverRs, /b"cross-site request forbidden"/);
});

test('ambient canvas exists only in standalone app mode and stays hidden in embed mode', () => {
  assert.match(html, /#ambient\s*\{\s*display:none;\s*\}/);
  assert.match(html, /<canvas id="ambient"[^>]*aria-hidden="true"><\/canvas>/);
  assert.match(html, /html\.app #ambient\s*\{[^}]*opacity:0;/);
  assert.match(html, /html\.app #ambient\.ready\s*\{\s*opacity:\.94;\s*\}/);
  assert.match(html, /html\.app:not\(\.has-frame\) canvas#screen\s*\{\s*visibility:hidden;\s*\}/);
  assert.match(html, /ambientCanvas\.classList\.add\('ready'\)/);
  assert.match(html, /document\.documentElement\.classList\.add\('has-frame'\)/);
  assert.match(html, /if \(!state\.ready && canvas\.width === 16 && canvas\.height === 9\) return;/);
  assert.match(html, /body:not\(\[data-platform="ios"\]\) \.only-ios\s*\{\s*display:none !important;\s*\}/);
  const embedRule = html.match(/html\.embed header, html\.embed footer, html\.embed #side\s*\{[^}]*\}/);
  assert.ok(embedRule, 'embed mode must still force-hide header, footer and #side');
  assert.match(embedRule[0], /display:none !important;/);
  assert.match(html, /html\.embed #appbar, html\.embed #dock-fab, html\.embed \.rz, html\.embed #settings, html\.embed #dock-grip\s*\{\s*display:none !important;\s*\}/);
  assert.match(html, /html\.embed #ai-btn, html\.embed #ai-panel, html\.embed #ai-confirm, html\.embed #ai-privacy, html\.embed #ai-settings\s*\{[^}]*display:none !important;/);
  assert.match(html, /if \(embed\) \{ c\.add\('min', 'embed'\); \}\s*else if \(\/\[\?&\]app=\/\.test\(location\.search\)\) \{ c\.add\('min', 'app'\); \}/);
  assert.match(html, /if \(isApp && ambientCtx && \(state\.decoded & 1\) === 0\)/);
  // The window shell only boots for app mode, so embed never even asks for /window/info.
  assert.match(html, /async function bootWindowShell\(\) \{\s*if \(!isApp\) return;/);
});

test('standalone window sizing has no inner frame padding and tracks device aspect ratio', () => {
  assert.match(mainRs, /const FRAME_PAD_X: u32 = 0;/);
  assert.match(mainRs, /const FRAME_PAD_Y: u32 = 0;/);
  assert.match(mainRs, /const CHROME_FRAME_X: u32 = 0;/);
  assert.match(mainRs, /let mut win_h = sh\.saturating_sub\(12\)\.min\(960\)\.max\(420\) as i32;/);
  assert.match(mainRs, /window::apply_saved_rect\(&mut main_x, &mut main_y, &mut win_w, &mut win_h\);/);
  assert.match(mainRs, /window::attach\(port, device\.to_string\(\)\);/);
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