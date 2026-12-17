/**
 * PhoneBeam AI — local layout memory client (P2-B, docs/AI_CONTROL_DEVELOPMENT.md §15.6).
 *
 * Disabled by default: when `enabled` is false every method resolves immediately with a
 * `{ disabled: true }` result and issues zero network requests. The client never writes
 * personal data on its own; callers only save notes supplied through the API.
 */

export const MEMORY_ENDPOINT = '/ai/memory';

/**
 * @param {object} [options]
 * @param {string} [options.baseUrl] origin prefix, e.g. `http://127.0.0.1:8080`
 * @param {boolean} [options.enabled=false] master switch; off = zero fetch
 * @param {typeof fetch} [options.fetchImpl] injectable fetch (Node/testing)
 */
export function createMemoryClient({ baseUrl = '', enabled = false, fetchImpl } = {}) {
  const impl = fetchImpl ?? (typeof fetch === 'function' ? fetch : null);

  async function request(method, path, body) {
    if (!impl) throw new Error('memory client: no fetch implementation');
    const res = await impl(baseUrl + path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: body == null ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text };
    }
    if (!res.ok) {
      throw new Error(data.error || `memory request failed: ${res.status}`);
    }
    return data;
  }

  const disabledResult = () => ({ ok: false, disabled: true, entries: [] });

  return {
    /** Whether the client is allowed to talk to the memory endpoint. */
    get enabled() {
      return enabled;
    },

    /** List notes for a device. */
    async list(device) {
      if (!enabled) return disabledResult();
      const q = new URLSearchParams({ device: String(device ?? '') });
      return request('GET', `${MEMORY_ENDPOINT}?${q}`);
    },

    /** Fetch one note by page. */
    async get(device, page) {
      if (!enabled) return disabledResult();
      const q = new URLSearchParams({ device: String(device ?? ''), page: String(page ?? '') });
      return request('GET', `${MEMORY_ENDPOINT}?${q}`);
    },

    /**
     * Create/update a note. Payload: `{ device, page, summary, lines[], locked, revision, op }`.
     * `op` is `append | update | replace`; `revision` guards against lost updates.
     */
    async save(payload) {
      if (!enabled) return disabledResult();
      return request('POST', MEMORY_ENDPOINT, payload);
    },

    /** Delete a note. */
    async remove(device, page) {
      if (!enabled) return disabledResult();
      return request('DELETE', MEMORY_ENDPOINT, { device, page });
    },
  };
}
