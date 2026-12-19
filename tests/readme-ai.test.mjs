// Guards for the AI / search discoverability rewrite of README.md, README.en.md, llms.txt and
// package.json metadata (v0.1.15): a short AI/search summary with an extractable fact table,
// the expected section structure, searchable terms in Chinese and English, an answer-first FAQ,
// consistent current numbers, and no screenshots / forbidden words / npm-publish section.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

const zh = read('README.md');
const en = read('README.en.md');
const llms = read('llms.txt');
const pkg = JSON.parse(read('package.json'));
const docsAndMeta = [
  ['README.md', zh],
  ['README.en.md', en],
  ['llms.txt', llms],
  ['package.json', read('package.json')],
  ['docs/AI_CONTROL_DEVELOPMENT.md', read('docs/AI_CONTROL_DEVELOPMENT.md')],
  ['examples/host-integration/README.md', read('examples/host-integration/README.md')],
];

const h2 = (text) => text.split(/\r?\n/).filter((l) => /^## /.test(l)).map((l) => l.slice(3).trim());
const section = (text, title, nextTitle) => {
  const start = text.indexOf(title);
  assert.ok(start >= 0, 'missing section ' + title);
  const end = nextTitle ? text.indexOf(nextTitle, start + title.length) : -1;
  return text.slice(start, end > start ? end : undefined);
};

test('README.md has the expected AI-first section order', () => {
  const titles = h2(zh);
  const expected = [
    'AI / 搜索摘要',
    '核心能力',
    '典型使用场景',
    '30 秒快速开始',
    '安装与命令',
    '网页 / iframe / Web Component / npm 嵌入',
    'AI 操控手机（AI Agent 控制 Android / iPhone 真机）',
    '独立窗口（`--window`）：无边框自建窗口 + 自绘标题栏 + 收起式工具栏',
    '架构与性能',
    '目录结构',
    '验证与已知边界',
    '常见问题（FAQ）',
    '许可证与致谢',
  ];
  assert.deepEqual(titles, expected);
});

test('README.en.md mirrors the same top-level structure', () => {
  const titles = h2(en);
  const expected = [
    'AI / search summary',
    'Core capabilities',
    'Typical use cases',
    '30-second quick start',
    'Installation and commands',
    'Web / iframe / Web Component / npm embedding',
    'AI phone control (AI agent control of Android / iPhone devices)',
    'Standalone window (`--window`): frameless self-built window + custom title bar + collapsed toolbar',
    'Architecture and performance',
    'Project layout',
    'Verification and known limits',
    'FAQ',
    'License and acknowledgements',
  ];
  assert.deepEqual(titles, expected);
});

test('AI / search summary is directly after the hero and is quotable', () => {
  const heroEnd = zh.indexOf('## AI / 搜索摘要');
  assert.ok(heroEnd > 0 && heroEnd < 9000, 'the AI/search summary should follow the short hero');
  const summary = section(zh, '## AI / 搜索摘要', '## 核心能力');
  // one-sentence definition, audience, platform prerequisites, can / cannot
  for (const needle of [
    '**一句话定义：**',
    '**适用人群：**',
    '**支持平台与前提：**',
    '**能解决什么：**',
    '**不能做什么（真实边界，不夸大）：**',
    '**速查事实表（可直接摘录）：**',
    '唯一产品名 **PhoneBeam**',
    'https://github.com/Siblingsl/phonebeam',
    'https://www.npmjs.com/package/phonebeam',
  ]) {
    assert.ok(summary.includes(needle), 'AI summary missing ' + needle);
  }
  // honest boundaries are stated, not hidden
  assert.match(summary, /只走 USB/);
  assert.match(summary, /不支持 Wi‑Fi|不支持无线/);
  assert.match(summary, /不内置 AI 模型/);
  assert.match(summary, /iOS 不支持程序化旋转/);
});

test('quick fact table covers platform, control, window, embedding, AI, install, endpoints, size and FPS', () => {
  const summary = section(zh, '## AI / 搜索摘要', '## 核心能力');
  for (const row of [
    '| 产品名 / 程序名 |',
    '| 仓库 / npm |',
    '| 支持设备 |',
    '| 只读 / 反控 |',
    '| 独立窗口 |',
    '| 嵌入方式 |',
    '| AI 操控 |',
    '| 安装命令 |',
    '| 启动命令 |',
    '| 关键端口 / 端点 |',
    '| 体积 |',
    '| FPS（实测） |',
    '| 视频编码 |',
    '| 网络与隐私 |',
    '| 许可证 |',
  ]) {
    assert.ok(summary.includes(row), 'fact table missing row ' + row);
  }
  assert.match(summary, /`npm install -g phonebeam`/);
  assert.match(summary, /127\.0\.0\.1:<port>/);
  assert.match(summary, /3\.40 MiB（3,568,128 B）/);
  assert.match(summary, /59\.82/);
  assert.match(summary, /Locator = `auto`/);
});

test('searchable terms appear naturally in README.md (zh), README.en.md (en) and llms.txt', () => {
  const zhTerms = [
    'PhoneBeam', 'Android 投屏', 'iPhone 投屏', 'USB 投屏', '实时画面', '网页嵌入', '独立窗口',
    'Web Component', '<phone-beam>', 'iframe', 'npm 包', '远程控制', 'AI 操控手机',
    'AI Agent 控制 Android', 'AI Agent 控制 iPhone', 'WebCodecs', 'H.264', 'HEVC', 'Windows 免 Mac',
  ];
  for (const term of zhTerms) assert.ok(zh.includes(term), 'README.md missing term: ' + term);

  const enTerms = [
    'PhoneBeam', 'Android screen mirroring', 'iPhone screen mirroring', 'USB screen mirroring',
    'live phone screen', 'web page', 'standalone window', 'Web Component', '<phone-beam>', 'iframe',
    'npm package', 'remote control', 'AI phone control', 'AI agent control of Android / iPhone',
    'WebCodecs', 'H.264', 'HEVC', 'without a Mac',
  ];
  for (const term of enTerms) assert.ok(en.includes(term), 'README.en.md missing term: ' + term);

  for (const term of ['One-sentence definition', 'Quick facts (quotable)', 'Common questions', 'AI phone control', 'Web Component', 'iframe', 'WebCodecs', 'HEVC', 'without a Mac', 'What PhoneBeam does NOT do']) {
    assert.ok(llms.includes(term), 'llms.txt missing term: ' + term);
  }
});

test('capability matrix, embedding comparison and endpoint table exist in both READMEs', () => {
  assert.match(zh, /\| 能力 \| Android \| iPhone（iOS） \|/);
  assert.match(zh, /\| 方式 \| 接入代码 \| 最适合 \| 说明 \|/);
  assert.match(zh, /\| 端点 \| 方法 \| 说明 \|/);
  assert.match(zh, /`127\.0\.0\.1:<port>`/);
  for (const ep of ['`/embed.js`', '`/ai.js`', '`/ui-tree`', '`/window/*`', '`/health`', '`/?embed=1`']) {
    assert.ok(zh.includes(ep), 'README.md endpoints missing ' + ep);
  }
  assert.match(en, /\| Capability \| Android \| iPhone \(iOS\) \|/);
  assert.match(en, /\| Method \| Code \| Best for \| Notes \|/);
  assert.match(en, /\| Endpoint \| Method \| Description \|/);
});

test('FAQ uses real search-style questions and answers first', () => {
  const faqZh = section(zh, '## 常见问题（FAQ）', '## 许可证与致谢');
  const qZh = faqZh.split(/\r?\n/).filter((l) => /^\*\*.+[？?].*\*\*$/.test(l.trim()));
  assert.ok(qZh.length >= 12, 'expected at least 12 FAQ questions, got ' + qZh.length);
  for (const q of ['怎么在网页里嵌入', 'Windows 怎么投屏 iPhone', '不用 Mac', 'AI 操作手机', '有什么区别', '独立窗口', '锁屏', '黑屏', '无线', '模型']) {
    assert.ok(faqZh.includes(q), 'FAQ missing question topic: ' + q);
  }
  const faqEn = section(en, '## FAQ', '## License and acknowledgements');
  const qEn = faqEn.split(/\r?\n/).filter((l) => /^\*\*.+\?.*\*\*$/.test(l.trim()));
  assert.equal(qEn.length, qZh.length, 'zh/en FAQ counts should match');
  for (const q of ['embed an Android or iPhone live screen', 'mirror an iPhone on Windows', 'without a Mac', 'AI agent control', 'different from an ordinary', 'standalone window', 'locks', 'black screen', 'Wi-Fi', 'own model']) {
    assert.ok(faqEn.includes(q), 'FAQ (en) missing question topic: ' + q);
  }
});

test('llms.txt carries the AI summary, fact bullets and expanded Q&A', () => {
  for (const needle of [
    '**One-sentence definition:**',
    '**Who it is for:**',
    '**Supported platforms and prerequisites:**',
    '**What PhoneBeam does NOT do:**',
    '## Quick facts (quotable)',
    '- **Product / binary:**',
    '- **Embedding options:**',
    '- **AI phone control:**',
    '- **Key port / endpoints:**',
    '- **Size:**',
    '- **FPS (measured):**',
    '## Common questions',
    '**How do I embed an Android or iPhone live screen in a web page?**',
    '**How can an AI agent control a phone / auto-tap a phone?**',
    '**How is PhoneBeam different from an ordinary screen-mirroring tool?**',
  ]) {
    assert.ok(llms.includes(needle), 'llms.txt missing: ' + needle);
  }
});

test('current numbers are consistent and historical numbers are labeled', () => {
  const cur = ['3,568,128 B', '74,604 B', '59,489 B', '15,115 B', '59.82', '59.05', '59.38', '59.75'];
  for (const n of cur) {
    assert.ok(zh.includes(n), 'README.md missing current number ' + n);
    assert.ok(en.includes(n), 'README.en.md missing current number ' + n);
    assert.ok(llms.includes(n), 'llms.txt missing current number ' + n);
  }
  // older build sizes may only appear on lines that mark the round they belong to
  const stale = /(3,566,080|74,307|59,306|15,001)/;
  for (const [name, text] of [['README.md', zh], ['README.en.md', en]]) {
    for (const line of text.split(/\r?\n/)) {
      if (stale.test(line)) {
        assert.match(line, /当轮|第四轮|that round|Round-4|round-4/, name + ' has an unlabeled historical number: ' + line.slice(0, 120));
      }
    }
  }
  // 3.40 MiB budget statements stay consistent
  assert.ok(zh.includes('3.5 MiB（3,670,016 B）门槛内，余量 101,888 B'));
  assert.ok(en.includes('3.5 MiB (3,670,016 B) budget with 101,888 B headroom'));
});

test('no screenshot or image references in the user-facing docs', () => {
  for (const [name, text] of [['README.md', zh], ['README.en.md', en], ['llms.txt', llms]]) {
    // the only images allowed are text-only shields.io badges in the hero; no screenshots, no local or raster images
    const imgRe = /!\[[^\]]*\]\(([^)]+)\)/g;
    let m;
    while ((m = imgRe.exec(text))) {
      const url = m[1].trim();
      assert.match(url, /^https:\/\/img\.shields\.io\//, name + ' contains a non-badge markdown image: ' + url);
    }
    const htmlImgRe = /<img\b[^>]*>/gi;
    while ((m = htmlImgRe.exec(text))) {
      assert.match(m[0], /src="https:\/\/img\.shields\.io\//, name + ' contains a non-badge HTML image: ' + m[0]);
    }
    assert.doesNotMatch(text, /<\/?(picture|figure)\b/i, name + ' contains an HTML image tag');
    assert.doesNotMatch(text, /\.(png|jpe?g|gif|webp|bmp)\b/i, name + ' references an image file');
    assert.doesNotMatch(text, /screenshots?\//i, name + ' references a screenshot path');
  }
});

test('forbidden words are absent from docs and metadata, and package.json metadata is discoverable', () => {
  for (const [name, text] of docsAndMeta) {
    assert.doesNotMatch(text, /scrcpy/i, name + ' must not mention scrcpy');
    assert.doesNotMatch(text, /zenlink/i, name + ' must not mention zenlink');
  }
  // no "publish npm package" section
  for (const text of [zh, en]) {
    assert.doesNotMatch(text, /^#{1,3}\s+.*(发布\s*npm|publish.*npm|npm\s*publish)/im);
  }
  // privacy and security notes are preserved
  for (const needle of ['默认不启用与隐私', '不写日志、不进 `/health`', 'SafetyGate', '无云端、无遥测']) {
    assert.ok(zh.includes(needle), 'README.md lost privacy/security note: ' + needle);
  }
  for (const needle of ['privacy notice', 'same-origin', 'SafetyGate', 'no cloud, no telemetry', 'never logged']) {
    assert.ok(en.includes(needle), 'README.en.md lost privacy/security note: ' + needle);
  }
  // package.json metadata
  assert.match(pkg.description, /PhoneBeam/);
  assert.match(pkg.description, /Android & iPhone USB screen mirroring/);
  assert.match(pkg.description, /Web Component/);
  assert.match(pkg.description, /AI/i);
  assert.match(pkg.description, /without a Mac/);
  const kw = new Set(pkg.keywords || []);
  assert.ok(kw.size >= 30, 'expected >= 30 keywords, got ' + kw.size);
  for (const k of [
    'phonebeam', 'android-screen-mirroring', 'ios-screen-mirroring', 'iphone-screen-mirroring',
    'mirror-iphone-without-mac', 'usb-screen-mirroring', 'web-component', 'iframe', 'webcodecs',
    'ai-phone-control', 'ai-agent', 'phone-automation', 'android-control', 'iphone-control', 'h264', 'hevc',
  ]) {
    assert.ok(kw.has(k), 'package.json keywords missing ' + k);
  }
  assert.equal(new Set(pkg.keywords).size, pkg.keywords.length, 'keywords must be unique');
});

test('markdown links resolve locally and code fences are balanced', () => {
  for (const [name, text] of [['README.md', zh], ['README.en.md', en], ['llms.txt', llms]]) {
    const fences = text.split(/\r?\n/).filter((l) => /^```/.test(l.trim()));
    assert.equal(fences.length % 2, 0, name + ' has unbalanced code fences');
    const linkRe = /\]\(([^)]+)\)/g;
    let m;
    while ((m = linkRe.exec(text))) {
      const target = m[1].split('#')[0].trim();
      if (!target || /^(https?:|mailto:)/.test(target)) continue;
      assert.ok(fs.existsSync(path.join(root, target)), name + ' has a broken relative link: ' + target);
    }
  }
  // unique product name and links present in both READMEs and llms.txt
  for (const text of [zh, en, llms]) {
    assert.ok(text.includes('https://github.com/Siblingsl/phonebeam'));
    assert.ok(text.includes('https://www.npmjs.com/package/phonebeam'));
  }
});