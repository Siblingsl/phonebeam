/**
 * PhoneBeam AI — six-stage timing metrics collector (pure logic, DOM-free).
 *
 * Baseline: docs/AI_CONTROL_DEVELOPMENT.md §9.1; shared contract §2.5.
 */

const SEGMENT_DEFS = [
  ['observation', 'frame_ready', 'request_sent'],
  ['transport', 'request_sent', 'response_headers'],
  ['inference', 'response_headers', 'first_char'],
  ['dispatch', 'line_complete', 'dispatched'],
  ['app_response', 'dispatched', 'app_response'],
  ['feedback', 'app_response', 'next_request'],
];

const round1 = (n) => Math.round(n * 10) / 10;

export class MetricsCollector {
  /**
   * @param {{max?:number, now?: ()=>number}} [opts]
   */
  constructor({ max = 200, now } = {}) {
    this._max = max;
    this._now = now || (typeof performance !== 'undefined' ? performance.now.bind(performance) : Date.now);
    this._records = [];
  }

  /**
   * Begin a metric record.
   * @param {object} fields {line, turn, cmd, source, verdict, ...}
   * @returns {{fields:object, mark:(name:string, t?:number)=>void, finish:(extra?:object)=>object}}
   */
  begin(fields = {}) {
    const self = this;
    const marks = {};
    const handle = {
      fields: { ...fields },
      mark(name, t) {
        marks[name] = typeof t === 'number' ? t : self._now();
      },
      finish(extra = {}) {
        const record = self._finish(fields, marks, extra);
        self._records.push(record);
        if (self._records.length > self._max) self._records.shift();
        return record;
      },
    };
    return handle;
  }

  _finish(fields, marks, extra) {
    const merged = { ...fields, ...extra };
    const record = {
      line: merged.line ?? null,
      turn: merged.turn ?? null,
      cmd: merged.cmd ?? null,
      source: merged.source ?? null,
      verdict: merged.verdict ?? null,
    };

    for (const [seg, from, to] of SEGMENT_DEFS) {
      record[seg] = marks[from] != null && marks[to] != null
        ? round1(marks[to] - marks[from])
        : null;
    }

    const stampValues = Object.values(marks).filter((v) => typeof v === 'number');
    record.total = stampValues.length >= 2
      ? round1(Math.max(...stampValues) - Math.min(...stampValues))
      : null;

    return record;
  }

  /** Append a finished record directly (applies the max cap). */
  record(entry) {
    this._records.push({ ...entry });
    if (this._records.length > this._max) this._records.shift();
  }

  /** @returns {object[]} shallow copy of records */
  list() {
    return [...this._records];
  }

  /** @returns {string} JSON string of records */
  toJSON() {
    return JSON.stringify(this._records);
  }

  clear() {
    this._records = [];
  }
}
