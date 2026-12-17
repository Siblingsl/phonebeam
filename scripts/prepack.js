// npm prepack hook: bundles the freshly built native binary into the package.
// Run `cargo build --release` first (README → 从源码构建).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const binDir = path.join(root, 'npm', 'bin');
fs.mkdirSync(binDir, { recursive: true });

if (process.platform === 'win32') {
  const src = path.join(root, 'target', 'release', 'phonebeam.exe');
  if (!fs.existsSync(src)) {
    console.error('prepack: missing ' + src + ' — run `cargo build --release` first');
    process.exit(1);
  }
  const dst = path.join(binDir, 'phonebeam.exe');
  fs.copyFileSync(src, dst);
  console.log('prepack: bundled win32-x64 binary (' + fs.statSync(dst).size + ' bytes)');
} else {
  console.log('prepack: not win32, skipping bundled binary (build locally or set PHONEBEAM_EXE)');
}