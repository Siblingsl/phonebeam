/**
 * PhoneBeam AI — screenshot annotation helpers (P2-A, docs/AI_CONTROL_DEVELOPMENT.md §15.5).
 *
 * Pure module. The default `none` mode returns the source untouched: no canvas is created and
 * no image encoding happens. Annotations are drawn on a copy sent to the model only; the
 * original frame / ticket image is never modified.
 *
 * Modes:
 * - `none`  : return source as-is.
 * - `grid`  : 0.1-spaced coordinate grid with 0.1..0.9 edge labels, original size preserved.
 * - `som`   : numbered Set-of-Mark boxes for `elements`; degrades to `grid` when no elements
 *             are available (e.g. iOS without a UI tree).
 */

const GRID_STEPS = 10;

function defaultCreateCanvas() {
  if (typeof document === 'undefined') {
    throw new Error('annotate: document unavailable; pass createCanvas in options');
  }
  return document.createElement('canvas');
}

function sourceSize(source, opts) {
  if (opts.width && opts.height) return { width: opts.width, height: opts.height };
  if (source && typeof source === 'object') {
    const width = source.width ?? source.naturalWidth;
    const height = source.height ?? source.naturalHeight;
    if (width && height) return { width, height };
  }
  return { width: 0, height: 0 };
}

function gridOverlay(ctx, width, height) {
  ctx.strokeStyle = 'rgba(20, 20, 20, 0.35)';
  ctx.lineWidth = 1;
  for (let i = 1; i < GRID_STEPS; i += 1) {
    const t = i / GRID_STEPS;
    const x = Math.round(t * width);
    const y = Math.round(t * height);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(20, 20, 20, 0.8)';
  ctx.font = '10px sans-serif';
  for (let i = 1; i < GRID_STEPS; i += 1) {
    const t = i / GRID_STEPS;
    ctx.fillText(t.toFixed(1), Math.round(t * width) + 2, 10);
    ctx.fillText(t.toFixed(1), 2, Math.round(t * height) - 2);
  }
}

function makeCanvas(createCanvas, width, height) {
  const canvas = createCanvas();
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function gridAnnotate(source, size, createCanvas, mode) {
  const canvas = makeCanvas(createCanvas, size.width, size.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, size.width, size.height);
  gridOverlay(ctx, size.width, size.height);
  return { dataUrl: canvas.toDataURL('image/jpeg'), elements: [], mode };
}

/** Convert element bounds to pixels; treat bounds ≤ 1 as normalized 0..1 coordinates. */
function boundsToPx(bounds, width, height) {
  const normalized =
    bounds.x1 >= 0 && bounds.y1 >= 0 && bounds.x2 <= 1 && bounds.y2 <= 1;
  const sx = normalized ? width : 1;
  const sy = normalized ? height : 1;
  return {
    x1: bounds.x1 * sx,
    y1: bounds.y1 * sy,
    x2: bounds.x2 * sx,
    y2: bounds.y2 * sy,
  };
}

function somAnnotate(source, size, elements, createCanvas, mode) {
  const canvas = makeCanvas(createCanvas, size.width, size.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, size.width, size.height);

  const marked = elements.map((el, index) => {
    const id = el.id ?? index + 1;
    const label = el.label ?? String(id);
    const b = boundsToPx(el.bounds, size.width, size.height);
    ctx.strokeStyle = '#1f6feb';
    ctx.lineWidth = 2;
    ctx.strokeRect(b.x1, b.y1, b.x2 - b.x1, b.y2 - b.y1);
    ctx.fillStyle = '#1f6feb';
    ctx.fillRect(b.x1, Math.max(0, b.y1 - 14), 16, 14);
    ctx.fillStyle = '#ffffff';
    ctx.font = '10px sans-serif';
    ctx.fillText(String(id), b.x1 + 3, Math.max(10, b.y1 - 4));
    return { id, label, bounds: el.bounds };
  });

  return { dataUrl: canvas.toDataURL('image/jpeg'), elements: marked, mode };
}

/**
 * Annotate a screenshot for model input.
 *
 * @param {string|object} source JPEG data URL, or an image/canvas-like object with width/height.
 * @param {object} [opts]
 * @param {'none'|'grid'|'som'} [opts.mode='none']
 * @param {number} [opts.width]  explicit canvas width (when source has no dimensions)
 * @param {number} [opts.height] explicit canvas height
 * @param {Array<{id?:number|string,label?:string,bounds:{x1:number,y1:number,x2:number,y2:number}}>} [opts.elements]
 * @param {() => object} [opts.createCanvas] injectable canvas factory (browser DOM or mock)
 * @returns {{dataUrl:string, elements:Array, mode:string}}
 */
export function annotateImage(source, opts = {}) {
  const mode = opts.mode || 'none';
  if (mode === 'none' || !source) {
    return { dataUrl: source, elements: [], mode: 'none' };
  }

  const createCanvas = opts.createCanvas || defaultCreateCanvas;
  const size = sourceSize(source, opts);
  const elements = Array.isArray(opts.elements) ? opts.elements : [];

  if (mode === 'grid') {
    return gridAnnotate(source, size, createCanvas, 'grid');
  }
  if (mode === 'som') {
    if (elements.length === 0) {
      // No UI tree / OCR elements available: fall back to the coordinate grid.
      return gridAnnotate(source, size, createCanvas, 'som-degraded');
    }
    return somAnnotate(source, size, elements, createCanvas, 'som');
  }
  return { dataUrl: source, elements: [], mode: 'none' };
}

export const ANNOTATE_MODES = ['none', 'grid', 'som'];
