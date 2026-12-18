import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

test('npm package exports the browser embed bundle', () => {
  assert.equal(pkg.exports['./embed.js'].default, './npm/embed.js');
  assert.equal(pkg.exports['./embed.js'].types, './npm/embed.d.ts');
  assert.equal(pkg.exports['./embed'].default, './npm/embed.js');
  assert.ok(existsSync(path.join(root, 'npm/embed.js')));
  assert.ok(existsSync(path.join(root, 'npm/embed.d.ts')));
});

test('npm/embed.js stays byte-identical to built dist/embed.js', () => {
  const dist = readFileSync(path.join(root, 'src/web/dist/embed.js'), 'utf8');
  const shipped = readFileSync(path.join(root, 'npm/embed.js'), 'utf8');
  assert.equal(shipped, dist);
});

test('npm/embed.d.ts declares <phone-beam> custom element without syntax imbalance', () => {
  const dts = readFileSync(path.join(root, 'npm/embed.d.ts'), 'utf8');
  assert.match(dts, /interface PhoneBeamElement extends HTMLElement/);
  assert.match(dts, /'phone-beam': PhoneBeamElement/);
  assert.match(dts, /'phone-bridge': PhoneBeamElement/);
  let depth = 0;
  for (const ch of dts) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    assert.ok(depth >= 0);
  }
  assert.equal(depth, 0);
});