#!/usr/bin/env node
/**
 * Minify PhoneBeam frontend web assets into `src/web/dist/`.
 *
 * Zero npm dependencies: JS/CSS transforms are delegated to a one-shot
 * `npx --yes esbuild@0.25.0` CLI invocation (esbuild is fetched on demand;
 * no node_modules is committed). The HTML shell is processed with plain Node
 * string splicing so DOM structure, text nodes, ids/classes/data attributes
 * and inline-script execution order are preserved.
 *
 * Output layout (filenames and relative import paths are kept unchanged):
 *   dist/index.html        inline CSS + inline JS minified, shell untouched
 *   dist/embed.js          classic script, minified
 *   dist/ai/<name>.js      9 browser ES modules, relative imports preserved
 *
 * The script is idempotent: running it repeatedly regenerates the same dist.
 *
 * Usage:
 *   node scripts/minify-web.mjs
 *
 * Exit code 0 = every asset minified and passed the esbuild syntax check.
 */

import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC = join(ROOT, 'src', 'web');
const DIST = join(SRC, 'dist');

const ESBUILD_VERSION = '0.25.0';

/**
 * Run esbuild over a code string via stdin/stdout.
 * @param {string} input source code
 * @param {{ loader: 'js'|'css', format: 'esm'|'iife' }} opts
 * @returns {string} transformed code
 */
function esbuildTransform(input, { loader, format }) {
  const args = [
    '--yes',
    `esbuild@${ESBUILD_VERSION}`,
    `--loader=${loader}`,
    '--minify',
    '--legal-comments=none',
    '--charset=utf8',
    `--format=${format}`,
    '--target=es2020',
  ];
  return execFileSync('npx', args, {
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: true,
  });
}

/** Collect bare/relative import specifiers so the check can prove they survive. */
function importSpecifiers(code) {
  const out = [];
  const re = /(?:import|export)\s*(?:[^'"]*?\s*)?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = re.exec(code)) !== null) out.push(m[1] ?? m[2]);
  return out.sort();
}

/** Minify the one `<style>` block and every inline `<script>` (no `src=`). */
function minifyHtml(html) {
  let result = html;

  result = result.replace(/<style>([\s\S]*?)<\/style>/, (match, css) => {
    const min = esbuildTransform(css, { loader: 'css', format: 'esm' }).trim();
    return `<style>${min}</style>`;
  });

  result = result.replace(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g, (match, attrs, body) => {
    if (/src\s*=/.test(attrs || '')) return match;
    if (!body || !body.trim()) return match;
    const min = esbuildTransform(body, { loader: 'js', format: 'iife' }).trim();
    return `<script${attrs || ''}>${min}</script>`;
  });

  return result;
}

function writeFile(relPath, content) {
  const dest = join(DIST, relPath);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, content);
}

const rows = [];
const aiFiles = readdirSync(join(SRC, 'ai')).filter((f) => f.endsWith('.js')).sort();

// Regenerate dist from scratch so stale files never linger.
rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });

// 1. index.html shell (inline CSS + inline JS).
const htmlSrc = readFileSync(join(SRC, 'index.html'), 'utf8');
const htmlDist = minifyHtml(htmlSrc);
writeFile('index.html', htmlDist);
rows.push({ file: 'index.html', src: Buffer.byteLength(htmlSrc), dist: Buffer.byteLength(htmlDist) });

// 2. embed.js classic script.
const embedSrc = readFileSync(join(SRC, 'embed.js'), 'utf8');
const embedDist = esbuildTransform(embedSrc, { loader: 'js', format: 'iife' }).trim();
writeFile('embed.js', embedDist);
// Same browser bundle is shipped inside the npm package (`phonebeam/embed.js`).
writeFileSync(join(ROOT, 'npm', 'embed.js'), embedDist);
rows.push({ file: 'embed.js', src: Buffer.byteLength(embedSrc), dist: Buffer.byteLength(embedDist) });

// 3. AI ES modules: minify per file, keep relative imports and export names.
for (const name of aiFiles) {
  const src = readFileSync(join(SRC, 'ai', name), 'utf8');
  const before = importSpecifiers(src);
  const dist = esbuildTransform(src, { loader: 'js', format: 'esm' }).trim();
  const after = importSpecifiers(dist);
  const missing = before.filter((s) => !after.includes(s));
  if (missing.length > 0) {
    throw new Error(`ai/${name}: import specifiers lost: ${missing.join(', ')}`);
  }
  writeFile(join('ai', name), dist);
  rows.push({ file: `ai/${name}`, src: Buffer.byteLength(src), dist: Buffer.byteLength(dist) });
}

// 4. Syntax check: every emitted JS artifact must parse under esbuild.
for (const rel of ['embed.js', ...aiFiles.map((f) => join('ai', f))]) {
  const code = readFileSync(join(DIST, rel), 'utf8');
  esbuildTransform(code, { loader: 'js', format: rel === 'embed.js' ? 'iife' : 'esm' });
}

// ---- Report ----------------------------------------------------------------

const aiRows = rows.filter((r) => r.file.startsWith('ai/'));
const aiSrcTotal = aiRows.reduce((n, r) => n + r.src, 0);
const aiDistTotal = aiRows.reduce((n, r) => n + r.dist, 0);
const aiGzip = gzipSync(Buffer.concat(aiRows.map((r) => readFileSync(join(DIST, r.file))))).length;

const pad = (s, n) => String(s).padEnd(n);
const line = `${pad('file', 26)}${pad('src bytes', 12)}${pad('dist bytes', 12)}ratio`;
console.log(line);
console.log('-'.repeat(line.length));
for (const r of rows) {
  const ratio = r.src > 0 ? `${(100 * r.dist / r.src).toFixed(1)}%` : '-';
  console.log(`${pad(r.file, 26)}${pad(r.src, 12)}${pad(r.dist, 12)}${ratio}`);
}
console.log('-'.repeat(line.length));
console.log(`AI JS total: ${aiSrcTotal} src -> ${aiDistTotal} dist (gzip ${aiGzip})`);
console.log(`Dist directory: ${DIST}`);
