// Guards against version drift between what npm publishes (package.json) and what the
// native binary reports (`phonebeam version`, `/window/info`, the settings panel — all
// compiled from Cargo.toml via CARGO_PKG_VERSION; Cargo.lock's root package mirrors it).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

const pkg = JSON.parse(read('package.json'));
const cargo = read('Cargo.toml');
const lock = read('Cargo.lock');

const cargoVersion = cargo.match(/\[package\][\s\S]*?\r?\nversion\s*=\s*"([^"]+)"/)?.[1];
const lockVersion = lock.match(/\[\[package\]\]\r?\nname = "phonebeam"\r?\nversion = "([^"]+)"/)?.[1];

test('package.json version is x.y.z semver', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
});

test('Cargo.toml [package] version matches package.json', () => {
  assert.equal(cargoVersion, pkg.version, 'Cargo.toml version drifted — run `node scripts/set-version.mjs ' + pkg.version + '`');
});

test('Cargo.lock root phonebeam version matches package.json', () => {
  assert.equal(lockVersion, pkg.version, 'Cargo.lock version drifted — run `node scripts/set-version.mjs ' + pkg.version + '`');
});

test('scripts/set-version.mjs --check passes on the current tree', () => {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'set-version.mjs'), '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, new RegExp('package\\.json=' + pkg.version.replace(/\./g, '\\.')));
  assert.match(r.stdout, /in sync/);
});

test('publish workflow syncs Cargo manifests from the npm version before building', () => {
  const wf = read(path.join('.github', 'workflows', 'publish.yml'));
  assert.match(wf, /scripts\/set-version\.mjs/);
  assert.match(wf, /git add package\.json Cargo\.toml Cargo\.lock/);
  // The version sync must run before the release build so the shipped binary embeds it.
  assert.ok(wf.indexOf('Resolve and sync version') < wf.indexOf('cargo build --release'));
  assert.ok(wf.indexOf('chore: release v$target') > wf.indexOf('npm publish'));
});