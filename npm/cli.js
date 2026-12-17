#!/usr/bin/env node
// PhoneBeam CLI entry (npm `bin`). The native Rust core is non-interactive; this outer CLI owns
// the terminal device chooser: when called without a subcommand / explicit device and several
// phones are attached, it lists them, asks for a number and then launches the core with `-s <id>`.
// All other invocations are forwarded with inherited stdio.
'use strict';
const { spawn, spawnSync } = require('node:child_process');
const readline = require('node:readline');
const { resolveExe } = require('./index.js');

const exe = resolveExe();
const argv = process.argv.slice(2);
const SUBCOMMANDS = new Set(['list', 'devices', 'probe', 'devmode', 'android', 'ios', 'help', '-h', '--help', 'version', '-V', '--version']);

function hasSerial(args) {
  return args.some((a) => a === '-s' || a === '--serial' || a === '--udid' || /^--(serial|udid)=/.test(a) || /^-s=/.test(a));
}
function hasWindowFlag(args) {
  return args.some((a) => a === '--window' || a === '--app' || a === '--open');
}

function launch(args) {
  const child = spawn(exe, args, { stdio: 'inherit', windowsHide: false });
  child.on('error', (err) => {
    console.error('phonebeam: failed to start "' + exe + '": ' + err.message);
    console.error('Install the native binary (cargo install --path .) or set PHONEBEAM_EXE.');
    process.exit(1);
  });
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => { try { child.kill(sig); } catch {} });
  }
  child.on('exit', (code, signal) => {
    process.exit(code == null ? (signal ? 1 : 0) : code);
  });
}

async function main() {
  // Explicit platform subcommands: in an interactive terminal, default to the standalone window
  // (like bare `phonebeam`) unless the caller already chose --open / --window.
  if (argv[0] === 'android' || argv[0] === 'ios') {
    const args = [...argv];
    if (!hasWindowFlag(args) && process.stdout.isTTY) args.push('--window');
    return launch(args);
  }
  if (argv.length > 0 && SUBCOMMANDS.has(argv[0])) return launch(argv);
  if (hasSerial(argv)) {
    const args = [...argv];
    if (!hasWindowFlag(args)) args.push('--window');
    return launch(args);
  }

  const list = spawnSync(exe, ['list', '--json'], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  let devices = [];
  if (list.status === 0) {
    try { devices = JSON.parse(list.stdout || '{}').devices || []; } catch { devices = []; }
  }
  if (devices.length === 0) return launch([...argv, '--window']);
  if (devices.length === 1) {
    const args = [...argv];
    if (!hasWindowFlag(args)) args.push('--window');
    return launch(args);
  }

  // Multiple devices -> interactive chooser in the outer CLI.
  console.error('发现 ' + devices.length + ' 台设备，选择要投屏的一台：');
  devices.forEach((d, i) => {
    console.error('  [' + (i + 1) + '] ' + String(d.platform).padEnd(7) + ' ' + String(d.id).padEnd(22) + ' ' + String(d.name).padEnd(24) + ' ' + d.state);
  });

  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const lines = [];
  let waiter = null;
  let closed = false;
  rl.on('line', (line) => {
    if (waiter) { const w = waiter; waiter = null; w(line); } else lines.push(line);
  });
  rl.on('close', () => {
    closed = true;
    if (waiter) { const w = waiter; waiter = null; w(null); }
  });
  rl.on('SIGINT', () => { rl.close(); process.exit(130); });
  const nextLine = () => {
    if (lines.length) return Promise.resolve(lines.shift());
    if (closed) return Promise.resolve(null);
    return new Promise((resolve) => { waiter = resolve; });
  };

  let chosen = null;
  while (!chosen) {
    process.stderr.write('输入序号 [1-' + devices.length + ']（q 退出）：');
    const line = await nextLine();
    if (line === null) {
      console.error('\n未选择设备；非交互终端请用: phonebeam -s <设备ID>');
      rl.close();
      process.exit(1);
    }
    const t = String(line).trim();
    if (/^q$/i.test(t)) { rl.close(); process.exit(0); }
    if (!t) continue;
    const n = Number(t);
    if (Number.isInteger(n) && n >= 1 && n <= devices.length) chosen = devices[n - 1];
    else console.error('无效的序号：' + t);
  }
  rl.close();
  const args = [chosen.platform, ...argv, '-s', chosen.id];
  if (!hasWindowFlag(args)) args.push('--window');
  launch(args);
}

main();