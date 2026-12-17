/**
 * PhoneBeam AI — streamed command stream guard (pure logic, DOM-free).
 *
 * Deduplicates repeated chunks, buffers out-of-order chunks behind a gap,
 * detects diverged model retries, and emits each complete line exactly once.
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §5.5; shared contract §2.3.
 */

const FENCE_RE = /^```/;

export class StreamGuard {
  /**
   * @param {{onLine?: (line:string, index:number)=>void}} [opts]
   */
  constructor(opts = {}) {
    this._onLine = opts.onLine || null;
    this._attempt = 0;
    this._received = 0;
    this._buffer = '';
    this._pending = new Map(); // offset -> text
    this._lines = [];
    this._attemptText = '';
    this._lastChunk = null;
  }

  get attempt() {
    return this._attempt;
  }

  get received() {
    return this._received;
  }

  /** @returns {string[]} copy of emitted lines */
  get emittedLines() {
    return [...this._lines];
  }

  /**
   * Push a streamed chunk.
   * @param {string} text
   * @param {{offset?:number, attempt?:number}} [meta]
   * @returns {{accepted:boolean, duplicate?:boolean, buffered?:boolean, lines:string[], needsReplan?:boolean, reason?:string}}
   */
  push(text, meta = {}) {
    const attempt = meta.attempt ?? this._attempt;

    // Stale attempt → stale duplicate.
    if (attempt < this._attempt) {
      return { accepted: false, duplicate: true, lines: [] };
    }

    if (attempt > this._attempt) {
      // Retry: compare prefix consistency with the current attempt's text.
      if (this._attemptText && text) {
        const old = this._attemptText;
        const neu = String(text);
        if (!old.startsWith(neu) && !neu.startsWith(old)) {
          return { accepted: false, needsReplan: true, reason: 'retry-diverged', lines: [] };
        }
      }
      this._attempt = attempt;
      this._attemptText = String(text);
      this._received = 0;
      this._buffer = '';
      this._pending.clear();
      this._lastChunk = null;
    } else {
      this._attemptText += String(text);
    }

    if (meta.offset != null) {
      if (meta.offset < this._received) {
        return { accepted: false, duplicate: true, lines: [] };
      }
      if (meta.offset > this._received) {
        this._pending.set(meta.offset, String(text));
        return { accepted: false, buffered: true, lines: [] };
      }
      // meta.offset === received → ingest.
      return this._ingest(String(text));
    }

    // No offset: identical adjacent chunk → duplicate.
    if (this._lastChunk === String(text)) {
      return { accepted: false, duplicate: true, lines: [] };
    }
    this._lastChunk = String(text);
    return this._ingest(String(text));
  }

  _ingest(text) {
    this._buffer += text;
    this._received += text.length;

    // Drain pending chunks that now fill the gap.
    let flushed = true;
    while (flushed) {
      flushed = false;
      const next = this._pending.get(this._received);
      if (next != null) {
        this._pending.delete(this._received);
        this._buffer += next;
        this._received += next.length;
        flushed = true;
      }
    }

    const parts = this._buffer.split('\n');
    this._buffer = parts.pop() ?? '';
    const newLines = [];

    for (const part of parts) {
      const line = part.trim();
      if (!line || FENCE_RE.test(line)) continue;
      if (this._lines.includes(line)) continue; // each line emitted once
      this._lines.push(line);
      newLines.push(line);
      if (this._onLine) this._onLine(line, this._lines.length - 1);
    }

    return { accepted: true, lines: newLines };
  }

  /**
   * Flush the remaining buffered non-empty line.
   * @returns {{lines:string[]}}
   */
  flush() {
    const line = this._buffer.trim();
    this._buffer = '';
    if (!line || FENCE_RE.test(line)) return { lines: [] };
    if (this._lines.includes(line)) return { lines: [] };
    this._lines.push(line);
    if (this._onLine) this._onLine(line, this._lines.length - 1);
    return { lines: [line] };
  }
}
