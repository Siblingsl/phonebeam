// Guards for the iOS stream auto-reconnect feature (v0.1.14):
//  - src/ios.rs keeps the reconnect loop (backoff 1s→2s→4s→5s, `status reconnecting`, borrowed
//    input channel, single `ready`, End only when the input channel closes) and its unit tests;
//  - the standalone page (?app=1) and the embed component show a light "reconnecting" notice
//    that is cleared by the fresh `config` after recovery, without closing the window and
//    without the embed loading /ai.js for it;
//  - the minified dist bundles and npm/embed.js are in sync with the sources.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

const ios = read('src/ios.rs');
const html = read('src/web/index.html');
const embed = read('src/web/embed.js');
const distHtml = read('src/web/dist/index.html');
const distEmbed = read('src/web/dist/embed.js');

test('ios.rs retries with the 1s→2s→4s→5s backoff and publishes a reconnecting status', () => {
  assert.match(ios, /RETRY_DELAYS_MS:\s*\[u64;\s*4\]\s*=\s*\[1000,\s*2000,\s*4000,\s*5000\]/);
  assert.match(ios, /fn retry_delay\(failures: u32\)/);
  assert.match(ios, /state:\s*"reconnecting"/);
  // the detail tells the user to check the iPhone lock/wake state and other mirroring apps
  assert.match(ios, /keep the iPhone unlocked and awake/);
  assert.match(ios, /other screen-mirroring app using the same device/);
});

test('ios.rs keeps the HTTP/WS session alive across reconnect attempts (no Error+End on stream failure)', () => {
  // the per-attempt function borrows the input channel instead of taking it by value
  assert.match(ios, /input_rx:\s*&mut mpsc::UnboundedReceiver<ControlMsg>/);
  assert.match(ios, /attempt\(&hub, &mut input_rx, &udid, ready\)\.await/);
  // a stream failure is only a retry; only a closed input channel ends the session
  assert.match(ios, /AttemptOutcome::Closed\(reason\)\s*=>\s*NextStep::End\(reason\)/);
  const retryBlock = ios.slice(ios.indexOf('match policy.on_outcome(outcome)'), ios.indexOf('async fn attempt('));
  assert.doesNotMatch(retryBlock, /StreamItem::Error/);
  assert.doesNotMatch(retryBlock, /StreamItem::End/);
  // `ready` is fired from exactly one place (the first picture config), so reconnects never re-send it
  assert.equal((ios.match(/ready_slot\.take\(\)/g) || []).length, 1);
  // the stream callback publishes a fresh Config on every attempt (last_desc is local to attempt)
  const attemptSrc = ios.slice(ios.indexOf('async fn attempt('), ios.indexOf('/// Undo the display rotation'));
  assert.match(attemptSrc, /video_hub\.publish\(StreamItem::Config\(cfg\)\)/);
  assert.match(attemptSrc, /let mut last_desc: Vec<u8> = Vec::new\(\);/);
});

test('ios.rs unit tests cover backoff, recovery, normal end and queued control messages', () => {
  for (const name of [
    'retry_delay_backs_off_and_caps_at_five_seconds',
    'first_failure_before_any_picture_is_fatal_and_not_retried',
    'stream_failure_after_a_picture_retries_with_exponential_backoff',
    'a_recovered_stream_resets_the_backoff',
    'closed_input_ends_the_session_instead_of_retrying',
    'a_failed_attempt_keeps_the_input_receiver_and_queued_commands',
  ]) {
    assert.ok(ios.includes('fn ' + name), 'missing Rust test ' + name);
  }
  assert.match(ios, /#\[tokio::test\]/);
  assert.match(ios, /hub\.input_tx\.send\(ControlMsg::Tap/);
  assert.match(ios, /while let Ok\(msg\) = input_rx\.try_recv\(\)/);
});

test('standalone page shows a light reconnecting notice and clears it on the fresh config', () => {
  assert.match(html, /\.dot\.warn\s*\{/);
  assert.match(html, /dot\.className = 'dot' \+ .*'reconnecting' \? ' warn'/);
  const statusCase = html.slice(html.indexOf("case 'status':"), html.indexOf("case 'error':"));
  assert.match(statusCase, /msg\.state === 'reconnecting'/);
  assert.match(statusCase, /setState\('reconnecting',\s*'重连中…'\)/);
  assert.match(statusCase, /showOverlay\('连接中断，正在重连…\\n' \+ \(msg\.detail \|\| ''\)\)/);
  // reconnecting must not close the window; only the explicit ended message does
  assert.doesNotMatch(statusCase, /winPost\('close'|window\.close|setState\('ended'|setState\('error'/);
  // a new config after recovery clears the notice
  const configCase = html.slice(html.indexOf("case 'config':"), html.indexOf("case 'size':"));
  assert.match(configCase, /setState\('streaming', '串流中'\)/);
  assert.match(configCase, /if \(state\.ready\) showOverlay\(''\)/);
  // the explicit ended message is still the only place that closes the standalone window
  const endedCase = html.slice(html.indexOf("case 'ended':"), html.indexOf("case 'ended':") + 300);
  assert.match(endedCase, /setState\('ended'/);
});

test('embed component shows the reconnecting overlay, clears it on config, and stays picture-only', () => {
  const statusCase = embed.slice(embed.indexOf("case 'status':"), embed.indexOf("case 'error':"));
  assert.match(statusCase, /msg\.state === 'reconnecting'/);
  assert.match(statusCase, /this\._setOverlay\('连接中断，正在重连…\\n' \+ \(msg\.detail \|\| ''\)\)/);
  assert.doesNotMatch(statusCase, /ai\.js|createAI|dispatchEvent\(new CustomEvent\('ended'/);
  const configCase = embed.slice(embed.indexOf("case 'config':"), embed.indexOf("case 'size':"));
  assert.match(configCase, /this\._setOverlay\(''\)/);
  // the reconnect handling is plain DOM/canvas work: the base embed never imports /ai.js for it
  const reconnectCode = embed.slice(embed.indexOf('连接中断，正在重连'), embed.indexOf('连接中断，正在重连') + 200);
  assert.doesNotMatch(reconnectCode, /ai\.js|createAI/);
});

test('minified dist bundles and npm/embed.js are rebuilt from the reconnect sources', () => {
  for (const bundle of [distHtml, distEmbed]) {
    assert.ok(bundle.includes('reconnecting'), 'dist bundle missing reconnecting handling');
    assert.ok(bundle.includes('连接中断，正在重连'), 'dist bundle missing the reconnect notice text');
  }
  assert.equal(read('npm/embed.js'), distEmbed, 'npm/embed.js must stay byte-identical to src/web/dist/embed.js');
  // dist must be the minified form of the current sources (not a stale bundle)
  assert.ok(distEmbed.length < embed.length, 'dist/embed.js should be minified');
  assert.ok(distHtml.length < html.length, 'dist/index.html should be minified');
});