import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_TYPE_CHARS,
  AI_TYPE_MAX_CHARS,
  AI_KEY_NAMES,
  PRECISE_SCROLL_MAX_VERTICAL,
  parseCommandLine,
  parseCommandBlock,
  commandToControl,
  isActionCommand,
  describeCommand,
} from '../src/web/ai/commands.js';

const ok = (line) => parseCommandLine(line).ok;
const cmd = (line) => parseCommandLine(line).cmd;

test('type limits: AI 128 UTF-16 units; 2000 kept as legacy/manual ceiling', () => {
  assert.equal(MAX_TYPE_CHARS, 2000);
  assert.equal(AI_TYPE_MAX_CHARS, 128);
  assert.equal(PRECISE_SCROLL_MAX_VERTICAL, 0.245);
  assert.deepEqual(AI_KEY_NAMES, [
    'back', 'home', 'recents', 'enter', 'delete',
    'volume_up', 'volume_down', 'mute', 'rotate', 'wake', 'keyboard',
  ]);
});

test('tap parses normalized coordinates', () => {
  const r = parseCommandLine('tap 0.1 0.2');
  assert.equal(r.ok, true);
  assert.deepEqual(r.cmd, { type: 'tap', x: 0.1, y: 0.2 });
});

test('tolerates markdown list prefixes, numbering, backticks and smart quotes', () => {
  assert.equal(ok('- tap 0.5 0.5'), true);
  assert.equal(ok('* tap 0.5 0.5'), true);
  assert.equal(ok('+ tap 0.5 0.5'), true);
  assert.equal(ok('1. tap 0.5 0.5'), true);
  assert.equal(ok('1) tap 0.5 0.5'), true);
  assert.equal(ok('`tap 0.5 0.5`'), true);
  assert.equal(ok('“tap 0.5 0.5”'), true);
  const r = parseCommandLine('type “hello world”');
  assert.equal(r.ok, true);
  assert.equal(r.cmd.text, 'hello world');
});

test('tolerates call syntax tap(0.1,0.2), key(back), wait(500)', () => {
  assert.deepEqual(cmd('tap(0.1, 0.2)'), { type: 'tap', x: 0.1, y: 0.2 });
  assert.deepEqual(cmd('key(back)'), { type: 'key', name: 'back' });
  assert.deepEqual(cmd('wait(500)'), { type: 'wait', ms: 500 });
});

test('tap rejects coordinates outside [0,1]', () => {
  assert.equal(parseCommandLine('tap 1.1 0.2').ok, false);
  assert.equal(parseCommandLine('tap 0.2 -0.1').ok, false);
  assert.equal(parseCommandLine('tap abc 0.2').ok, false);
});

test('long_press defaults to 650ms and clamps to 300..3000', () => {
  assert.deepEqual(cmd('long_press 0.3 0.4'), { type: 'long_press', x: 0.3, y: 0.4, duration_ms: 650 });
  assert.equal(cmd('long_press 0.3 0.4 100').duration_ms, 300);
  assert.equal(cmd('long_press 0.3 0.4 9999').duration_ms, 3000);
  assert.equal(parseCommandLine('long_press 0.3 0.4 abc').ok, false);
});

test('swipe defaults to 220ms and clamps to 50..3000', () => {
  const c = cmd('swipe 0.1 0.2 0.8 0.9');
  assert.deepEqual(c, { type: 'swipe', x1: 0.1, y1: 0.2, x2: 0.8, y2: 0.9, duration_ms: 220 });
  assert.equal(cmd('swipe 0.1 0.2 0.8 0.9 10').duration_ms, 50);
  assert.equal(parseCommandLine('swipe 1.1 0.2 0.8 0.9').ok, false);
});

test('§15.4.2: vertical swipe displacement clamps to ±0.245 with formula duration', () => {
  // dy = 0.7 → clamped to 0.245; y2 = 0.2 + 0.245 = 0.445.
  const c = cmd('swipe 0.5 0.2 0.5 0.9');
  assert.equal(c.y2, 0.445);
  // distance 0.245 → 2*245 = 490ms.
  assert.equal(c.duration_ms, 490);

  // Small vertical swipe stays above the 280ms floor.
  const small = cmd('swipe 0.5 0.5 0.5 0.6');
  assert.equal(small.duration_ms, 280);

  // Upward direction preserved after clamping.
  const up = cmd('swipe 0.5 0.9 0.5 0.1');
  assert.equal(up.y2, 0.9 - 0.245);
});

test('§15.4.2: horizontal swipe is not amplitude-clamped', () => {
  const c = cmd('swipe 0.1 0.5 0.9 0.5');
  assert.equal(c.x2, 0.9);
  assert.equal(c.y2, 0.5);
  assert.equal(c.duration_ms, 220);
});

test('§15.4.2: preciseScroll=false disables clamping and formula duration', () => {
  const opts = { preciseScroll: false };
  const c = parseCommandLine('swipe 0.5 0.2 0.5 0.9', opts).cmd;
  assert.equal(c.y2, 0.9);
  assert.equal(c.duration_ms, 220);

  const s = parseCommandLine('scroll 0.5 0.5 -0.9', opts).cmd;
  assert.equal(s.dy, -0.9);
});

test('scroll keeps signed dy; §15.4.2 clamps vertical displacement and sets duration', () => {
  const up = cmd('scroll 0.5 0.5 -0.3');
  assert.equal(up.dy, -0.245);
  assert.equal(up.duration_ms, 490);

  const down = cmd('scroll 0.5 0.5 0.4');
  assert.equal(down.dy, 0.245);

  const small = cmd('scroll 0.5 0.5 0.1');
  assert.equal(small.dy, 0.1);
  assert.equal(small.duration_ms, 280);

  assert.equal(parseCommandLine('scroll 0.5 0.5 0').ok, false);
  assert.equal(parseCommandLine('scroll 0.5 0.5 x').ok, false);
});

test('type parses quoted/bare text, decodes escapes, enforces length and non-empty', () => {
  assert.equal(cmd('type "hello world"').text, 'hello world');
  assert.equal(cmd(`type 'it's ok'`).text, "it's ok");
  assert.equal(cmd('type bare text').text, 'bare text');
  assert.equal(cmd('type "say \\"hi\\""').text, 'say "hi"');
  const long = 'x'.repeat(AI_TYPE_MAX_CHARS + 1);
  assert.equal(parseCommandLine(`type "${long}"`).ok, false);
  assert.equal(parseCommandLine('type ""').ok, false);
});

test('§15.4.4: type rejects newline, carriage return, tab and control characters', () => {
  assert.equal(parseCommandLine('type "a\\nb"').ok, false);
  assert.equal(parseCommandLine('type "a\\rb"').ok, false);
  assert.equal(parseCommandLine('type "a\\tb"').ok, false);
  const ctrl = `a${String.fromCharCode(0x00)}b`;
  assert.equal(parseCommandLine(`type "${ctrl}"`).ok, false);
  const del = `a${String.fromCharCode(0x7f)}b`;
  assert.equal(parseCommandLine(`type "${del}"`).ok, false);
});

test('§15.4.4: overlong type returns a clear shorten/split error', () => {
  const long = 'x'.repeat(129);
  const r = parseCommandLine(`type "${long}"`);
  assert.equal(r.ok, false);
  assert.match(r.error, /128/);
  assert.match(r.error, /shorten|split/);
});

test('key accepts only whitelist names; power/lock rejected', () => {
  for (const name of AI_KEY_NAMES) assert.equal(cmd(`key ${name}`).name, name);
  assert.equal(parseCommandLine('key power').ok, false);
  assert.equal(parseCommandLine('key lock').ok, false);
  assert.equal(parseCommandLine('key home').ok, true);
});

test('wait clamps to 0..10000 and rejects non-numeric', () => {
  assert.equal(cmd('wait 500').ms, 500);
  assert.equal(cmd('wait -10').ms, 0);
  assert.equal(cmd('wait 99999').ms, 10000);
  assert.equal(parseCommandLine('wait soon').ok, false);
});

test('§15.4.3: pinch parses center + radii and clamps duration 100..2000', () => {
  const c = cmd('pinch 0.5 0.5 0.3 0.6');
  assert.deepEqual(c, { type: 'pinch', cx: 0.5, cy: 0.5, r1: 0.3, r2: 0.6, duration_ms: 360 });

  assert.equal(cmd('pinch 0.5 0.5 0.3 0.6 10').duration_ms, 100);
  assert.equal(cmd('pinch 0.5 0.5 0.3 0.6 9999').duration_ms, 2000);
  assert.equal(parseCommandLine('pinch 0.5 0.5 0.3 0.6 abc').ok, false);
  assert.equal(parseCommandLine('pinch 1.1 0.5 0.3 0.6').ok, false);
  assert.equal(parseCommandLine('pinch 0.5 -0.2 0.3 0.6').ok, false);
  assert.equal(parseCommandLine('pinch 0.5 0.5 1.2 0.6').ok, false);
});

test('find_tap / find / say / done parse text with limits; done allows empty summary', () => {
  assert.equal(cmd('find_tap "Wi-Fi"').description, 'Wi-Fi');
  assert.equal(cmd('find "设置"').description, '设置');
  assert.equal(cmd('say "loading..."').text, 'loading...');
  assert.deepEqual(cmd('done "all done"'), { type: 'done', summary: 'all done' });
  assert.deepEqual(cmd('done'), { type: 'done', summary: '' });
  assert.equal(parseCommandLine('find_tap ""').ok, false);
  assert.equal(parseCommandLine('say ""').ok, false);
  const longDesc = 'd'.repeat(501);
  assert.equal(parseCommandLine(`find_tap "${longDesc}"`).ok, false);
});

test('unknown verbs fail with "unknown verb"', () => {
  const r = parseCommandLine('power off');
  assert.equal(r.ok, false);
  assert.match(r.error, /^unknown verb/);
});

test('blank lines and fence lines are ignored', () => {
  assert.equal(parseCommandLine('').ignored, true);
  assert.equal(parseCommandLine('```').ignored, true);
});

test('commandToControl maps device commands and nulls others', () => {
  assert.deepEqual(commandToControl(cmd('tap 0.2 0.3')), { type: 'tap', x: 0.2, y: 0.3 });
  assert.deepEqual(commandToControl(cmd('long_press 0.2 0.3')), {
    type: 'long_press', x: 0.2, y: 0.3, duration_ms: 650,
  });
  assert.deepEqual(commandToControl(cmd('swipe 0.1 0.2 0.8 0.9')), {
    type: 'swipe', x1: 0.1, y1: 0.2, x2: 0.8, y2: 0.9, duration_ms: 220,
  });
  // Page scroll: user scrolls down (dy > 0) → WS dy = -1.
  assert.deepEqual(commandToControl(cmd('scroll 0.5 0.5 0.4')), { type: 'scroll', x: 0.5, y: 0.5, dx: 0, dy: -1 });
  assert.deepEqual(commandToControl(cmd('scroll 0.5 0.5 -0.4')), { type: 'scroll', x: 0.5, y: 0.5, dx: 0, dy: 1 });
  assert.deepEqual(commandToControl(cmd('pinch 0.5 0.5 0.3 0.6')), {
    type: 'pinch', cx: 0.5, cy: 0.5, r1: 0.3, r2: 0.6, duration_ms: 360,
  });
  assert.deepEqual(commandToControl(cmd('type "hi"')), { type: 'text', text: 'hi' });
  assert.deepEqual(commandToControl(cmd('key home')), { type: 'key', name: 'home' });
  assert.equal(commandToControl(cmd('say "hi"')), null);
  assert.equal(commandToControl(cmd('done "x"')), null);
  assert.equal(commandToControl(cmd('find "x"')), null);
  assert.equal(commandToControl(null), null);
});

test('isActionCommand classifies device commands', () => {
  for (const t of ['tap', 'long_press', 'swipe', 'scroll', 'type', 'key', 'pinch']) {
    assert.equal(isActionCommand({ type: t }), true, t);
  }
  for (const t of ['wait', 'find_tap', 'find', 'say', 'done', undefined]) {
    assert.equal(isActionCommand({ type: t }), false, String(t));
  }
  assert.equal(isActionCommand(null), false);
});

test('describeCommand renders summaries and truncates long text', () => {
  assert.equal(describeCommand(cmd('tap 0.52 0.81')), 'tap 0.52, 0.81');
  assert.equal(describeCommand(cmd('key enter')), 'key enter');
  assert.equal(describeCommand(cmd('find_tap "设置"')), 'find_tap "设置"');
  assert.equal(describeCommand(cmd('done "ok"')), 'done "ok"');
  assert.match(describeCommand(cmd('pinch 0.5 0.5 0.3 0.6')), /^pinch 0\.50, 0\.50 r 0\.30→0\.60 360ms$/);
  const long = 'z'.repeat(50);
  const desc = describeCommand(cmd(`type "${long}"`));
  assert.match(desc, /^type "z+…"$/);
  assert.ok(desc.length <= 48);
});

test('parseCommandBlock parses a multi-line block and forwards opts', () => {
  const lines = parseCommandBlock('tap 0.1 0.2\n- tap 0.3 0.4\n\ntype "hi"\n');
  assert.equal(lines.length, 5);
  assert.equal(lines[0].ok, true);
  assert.equal(lines[1].ok, true);
  assert.equal(lines[2].ignored, true);
  assert.equal(lines[3].ok, true);
  assert.equal(lines[4].ignored, true);

  const relaxed = parseCommandBlock('scroll 0.5 0.5 -0.9', { preciseScroll: false });
  assert.equal(relaxed[0].cmd.dy, -0.9);
});
