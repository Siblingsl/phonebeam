import { test } from 'node:test';
import assert from 'node:assert/strict';
import { annotateImage, ANNOTATE_MODES } from '../src/web/ai/annotate.js';

function mockCanvas() {
  const calls = {
    drawImage: [],
    strokeRect: [],
    fillRect: [],
    fillText: [],
    stroke: 0,
  };
  const ctx = {
    drawImage: (...a) => calls.drawImage.push(a),
    strokeRect: (...a) => calls.strokeRect.push(a),
    fillRect: (...a) => calls.fillRect.push(a),
    fillText: (...a) => calls.fillText.push(a),
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() { calls.stroke += 1; },
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx,
    toDataURL: () => 'data:image/jpeg;base64,MOCK',
  };
  canvas._calls = calls;
  return canvas;
}

test('ANNOTATE_MODES lists the supported modes', () => {
  assert.deepEqual(ANNOTATE_MODES, ['none', 'grid', 'som']);
});

test('mode none returns the source untouched and creates no canvas', () => {
  let created = 0;
  const createCanvas = () => {
    created += 1;
    return mockCanvas();
  };
  const source = 'data:image/jpeg;base64,ORIGINAL';
  const out = annotateImage(source, { mode: 'none', createCanvas });
  assert.equal(out.dataUrl, source);
  assert.deepEqual(out.elements, []);
  assert.equal(out.mode, 'none');
  assert.equal(created, 0, 'none must not allocate a canvas');
});

test('grid keeps the original size and draws the 0.1 coordinate grid', () => {
  const canvas = mockCanvas();
  const out = annotateImage({ width: 100, height: 100 }, {
    mode: 'grid',
    createCanvas: () => canvas,
  });
  assert.equal(canvas.width, 100);
  assert.equal(canvas.height, 100);
  assert.equal(out.mode, 'grid');
  assert.equal(out.dataUrl, 'data:image/jpeg;base64,MOCK');
  // 9 vertical + 9 horizontal interior lines.
  assert.equal(canvas._calls.stroke, 18);
  assert.equal(canvas._calls.drawImage.length, 1);
  // Edge labels 0.1..0.9 are written along both axes.
  assert.ok(canvas._calls.fillText.length >= 18);
});

test('som draws numbered boxes for the supplied elements', () => {
  const canvas = mockCanvas();
  const elements = [
    { id: 1, label: 'settings', bounds: { x1: 0.1, y1: 0.1, x2: 0.2, y2: 0.2 } },
    { id: 2, label: 'wifi', bounds: { x1: 10, y1: 30, x2: 30, y2: 50 } },
  ];
  const out = annotateImage({ width: 100, height: 100 }, {
    mode: 'som',
    elements,
    createCanvas: () => canvas,
  });
  assert.equal(out.mode, 'som');
  assert.equal(out.elements.length, 2);
  assert.deepEqual(out.elements[0].bounds, elements[0].bounds);
  assert.equal(canvas._calls.strokeRect.length, 2);
  // Normalized bounds map to pixels on the 100x100 frame.
  assert.deepEqual(canvas._calls.strokeRect[0], [10, 10, 10, 10]);
  // Pixel bounds are kept as-is.
  assert.deepEqual(canvas._calls.strokeRect[1], [10, 30, 20, 20]);
});

test('som degrades to grid when no elements are available', () => {
  const canvas = mockCanvas();
  const out = annotateImage({ width: 100, height: 100 }, {
    mode: 'som',
    elements: [],
    createCanvas: () => canvas,
  });
  assert.equal(out.mode, 'som-degraded');
  assert.equal(canvas._calls.strokeRect.length, 0);
  assert.equal(canvas._calls.stroke, 18, 'degraded annotation still draws the grid');
});

test('the source object is not mutated by annotation', () => {
  const source = { width: 100, height: 100, tag: 'keep' };
  annotateImage(source, { mode: 'grid', createCanvas: () => mockCanvas() });
  assert.equal(source.tag, 'keep');
  assert.deepEqual(Object.keys(source).sort(), ['height', 'tag', 'width']);
});
