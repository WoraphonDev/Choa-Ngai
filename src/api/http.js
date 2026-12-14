/* A small JSON client: base URL, bearer key, timeout, retries on network errors and 5xx / 429.
   Used by the browser (src/api/pms.js, demo with no API) and by the server (server/pms/client.js, which passes its own fetch). */

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'network', body = null } = {}) {
    super(message); this.name = 'ApiError'; this.status = status; this.code = code; this.body = body;
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const join = (base, path) => `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;

export function http({ baseUrl, apiKey, timeout = 10000, retries = 2, headers = {}, fetch: send = (...a) => fetch(...a) }) {
  async function request(method, path, { body, query, signal } = {}) {
    let url = join(baseUrl, path);
    if (query) { const q = new URLSearchParams(Object.entries(query).filter(([, v]) => v != null)); if ([...q].length) url += `?${q}`; }
    for (let attempt = 0; ; attempt++) {
      const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), timeout);
      signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
      try {
        const res = await send(url, {
          method, signal: ctrl.signal,
          headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}), ...headers },
          body: body ? JSON.stringify(body) : undefined,
        });
        const text = await res.text(); let data = null;
        try { data = text ? JSON.parse(text) : null; } catch { data = null; }
        if (res.ok) return data;
        const err = new ApiError(data?.error?.message || `HTTP ${res.status}`, { status: res.status, code: data?.error?.code || 'http_error', body: data });
        if ((res.status >= 500 || res.status === 429) && attempt < retries) { await wait(400 * 2 ** attempt); continue; }
        throw err;
      } catch (e) {
        if (e instanceof ApiError) throw e;
        if (signal?.aborted) throw new ApiError('Cancelled', { code: 'cancelled' });
        if (attempt < retries) { await wait(400 * 2 ** attempt); continue; }
        throw new ApiError(e.name === 'AbortError' ? 'The server took too long to answer' : 'Could not reach the server', { code: e.name === 'AbortError' ? 'timeout' : 'network' });
      } finally { clearTimeout(timer); }
    }
  }
  return {
    get: (p, o) => request('GET', p, o),
    post: (p, body, o) => request('POST', p, { ...o, body }),
    patch: (p, body, o) => request('PATCH', p, { ...o, body }),
  };
}
