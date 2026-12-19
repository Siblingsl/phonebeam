#!/usr/bin/env node
// Single source of truth for the PhoneBeam product version.
// The version lives in package.json (what npm publishes) and must stay identical in
// Cargo.toml ([package] version, what `phonebeam version`, `/window/info` and the
// standalone window's settings panel show) and Cargo.lock (the root `phonebeam` package).
//
// Usage:
//   node scripts/set-version.mjs --check        exit 0 only when all three agree
//   node scripts/set-version.mjs --bump-patch   bump package.json's patch and write all three
//   node scripts/set-version.mjs 1.2.3          write 1.2.3 to all three
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = {
  pkg: path.join(root, 'package.json'),
  cargo: path.join(root, 'Cargo.toml'),
  lock: path.join(root, 'Cargo.lock'),
};
const SEMVER = /^\d+\.\d+\.\d+$/;
const PKG_RE = /("version"\s*:\s*")([^"]+)(")/;
const CARGO_RE = /(\[package\][\s\S]*?\r?\nversion\s*=\s*")([^"]+)(")/;
const LOCK_RE = /(\[\[package\]\]\r?\nname = "phonebeam"\r?\nversion = ")([^"]+)(")/;

function fail(msg) {
  console.error('set-version: ' + msg);
  process.exit(1);
}

function readAll() {
  const pkg = fs.readFileSync(files.pkg, 'utf8');
  const cargo = fs.readFileSync(files.cargo, 'utf8');
  const lock = fs.readFileSync(files.lock, 'utf8');
  const m = (re, text, name) => {
    const hit = text.match(re);
    if (!hit) fail('cannot find version in ' + name);
    return hit[2];
  };
  return {
    raw: { pkg, cargo, lock },
    versions: {
      'package.json': m(PKG_RE, pkg, 'package.json'),
      'Cargo.toml': m(CARGO_RE, cargo, 'Cargo.toml'),
      'Cargo.lock': m(LOCK_RE, lock, 'Cargo.lock'),
    },
  };
}

function writeAll(version) {
  if (!SEMVER.test(version)) fail('not a x.y.z semver: ' + version);
  const { raw } = readAll();
  const next = {
    pkg: raw.pkg.replace(PKG_RE, (_all, a, _b, c) => a + version + c),
    cargo: raw.cargo.replace(CARGO_RE, (_all, a, _b, c) => a + version + c),
    lock: raw.lock.replace(LOCK_RE, (_all, a, _b, c) => a + version + c),
  };
  for (const key of ['pkg', 'cargo', 'lock']) {
    if (raw[key] !== next[key]) fs.writeFileSync(files[key], next[key]);
  }
  console.log(version);
}

const arg = process.argv[2] || '--check';
const { versions } = readAll();
const current = versions['package.json'];

if (arg === '--check') {
  const bad = Object.entries(versions).filter(([, v]) => v !== current);
  const line = 'version: ' + Object.entries(versions).map(([k, v]) => k + '=' + v).join(' ');
  if (bad.length) {
    console.error(line);
    console.error('set-version: version drift — run `node scripts/set-version.mjs ' + current + '`');
    process.exit(1);
  }
  console.log(line + ' (in sync)');
} else if (arg === '--bump-patch') {
  if (!SEMVER.test(current)) fail('package.json version is not x.y.z: ' + current);
  const [maj, min, patch] = current.split('.').map(Number);
  writeAll(maj + '.' + min + '.' + (patch + 1));
} else {
  writeAll(arg);
}