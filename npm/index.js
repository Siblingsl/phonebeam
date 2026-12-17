// PhoneBeam Node helper (Electron main process / Node scripts). No dependencies.
//
//   const { startPhoneBeam } = require('phonebeam');
//   const session = await startPhoneBeam('ios');        // or 'android'
//   // session.url   → http://127.0.0.1:<port>/          (demo page)
//   // session.embed → http://127.0.0.1:<port>/?embed=1  (picture-only iframe / <webview> src, no controls)
//   // session.ws    → ws://127.0.0.1:<port>/ws         (embed.js <phone-beam ws="...">)
//   // session.port, session.device, session.platform, session.id
//   session.onEnded((reason) => { /* optional: restart */ });
//   session.stop();
//
// Options: { exe, serial, port, maxSize, bitRate, fps, window: true, open: true, log: true }
'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { createInterface } = require('node:readline');

function resolveExe(exe) {
  if (exe) return exe;
  if (process.env.PHONEBEAM_EXE) return process.env.PHONEBEAM_EXE;
  if (process.env.PHONE_BRIDGE_EXE) return process.env.PHONE_BRIDGE_EXE;

  const ext = process.platform === 'win32' ? '.exe' : '';
  // Running from a source checkout: prefer the fresh cargo build over a previously packed copy.
  for (const profile of ['release', 'debug']) {
    const p = path.join(__dirname, '..', 'target', profile, 'phonebeam' + ext);
    if (fs.existsSync(p)) return p;
  }

  // Published npm package: bundled platform binary (or generic win32 copy).
  const binDir = path.join(__dirname, 'bin');
  const platformBin = path.join(binDir, `phonebeam-${process.platform}-${process.arch}${ext}`);
  if (fs.existsSync(platformBin)) return platformBin;
  const bundled = path.join(binDir, 'phonebeam' + ext);
  if (process.platform === 'win32' && fs.existsSync(bundled)) return bundled;

  return 'phonebeam';
}

/**
 * Spawns one PhoneBeam session and resolves with the `ready` info once frames are flowing.
 * @param {'android'|'ios'} platform
 * @param {object} [options]
 */
function startPhoneBeam(platform, options = {}) {
  if (platform !== 'android' && platform !== 'ios') {
    return Promise.reject(new Error("startPhoneBeam(platform): platform must be 'android' or 'ios'"));
  }
  const exe = resolveExe(options.exe);
  const args = [platform, '--port', String(options.port ?? 0)];
  if (options.serial) args.push('--serial', options.serial);
  if (platform === 'android') {
    if (options.maxSize != null) args.push('--max-size', String(options.maxSize));
    if (options.bitRate != null) args.push('--bit-rate', String(options.bitRate));
    if (options.fps != null) args.push('--fps', String(options.fps));
  }
  if (options.window) args.push('--window');
  if (options.open) args.push('--open');

  const child = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  return new Promise((resolve, reject) => {
    let settled = false;
    let endedCb = null;
    const errTail = [];
    let stopRequested = false;

    child.stderr.on('data', (d) => {
      const s = String(d);
      errTail.push(s);
      if (errTail.length > 20) errTail.shift();
      if (options.log) console.error('[phonebeam]', s.trim());
    });

    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.event === 'ready') {
        if (settled) return;
        settled = true;
        resolve({
          ...msg,
          child,
          stop() {
            stopRequested = true;
            try { child.kill(); } catch {}
          },
          onEnded(cb) { endedCb = cb; },
          on(ev, cb) { if (ev === 'ended') endedCb = cb; },
        });
      } else if (msg.event === 'ended') {
        if (!settled) {
          settled = true;
          reject(new Error(msg.reason || 'phonebeam ended'));
        } else if (!stopRequested && endedCb) {
          endedCb(msg.reason || '');
        }
      }
    });

    child.once('error', (e) => {
      if (!settled) { settled = true; reject(e); }
    });
    child.once('exit', (code) => {
      if (!settled) {
        settled = true;
        reject(new Error(`phonebeam exited (${code}): ${errTail.join('').trim()}`));
      }
    });
  });
}

/** Lists connected Android / iOS devices (`{devices: [...]}`). */
function listPhoneDevices(options = {}) {
  const exe = resolveExe(options.exe);
  return new Promise((resolve, reject) => {
    const child = spawn(exe, ['list', '--json'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.once('error', reject);
    child.once('exit', () => {
      try { resolve(JSON.parse(out)); } catch (e) { reject(new Error(err.trim() || String(e))); }
    });
  });
}

module.exports = {
  startPhoneBeam,
  startPhoneBridge: startPhoneBeam, // legacy alias
  listPhoneDevices,
  resolveExe,
};