/* One shop's PMS, as the server calls it (docs/PMS-API.md). The same endpoints as the browser's connector in the demo
   (src/api/pms.js) on the same small JSON client (src/api/http.js: timeout, retries on 5xx and 429).
   kind 'mock': the pretend PMS (mock-pms/core.js) runs inside this process, called without a network, so trying the
   demo needs no address and opens nothing to SSRF. kind 'rest': the shop's own system, over https (guard.js). */
import { http, ApiError } from '../../src/api/http.js';
import { createMockPms } from '../../mock-pms/core.js';
import { safeFetch } from './safe-fetch.js';

export { ApiError };
export const CHANNEL = 'choungang';
export const MOCK_KEY = 'demo-key';
const MOCK_BASE = 'http://mock-pms.internal/mock-pms/v1';

/** a fetch that answers from an in-process mock PMS */
export function mockFetch(mock) {
  return async (url, init = {}) => {
    const u = new URL(url);
    const r = await mock.handle({ method: init.method || 'GET', url: u.pathname + u.search, authorization: init.headers?.Authorization,
      body: init.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
}

/** the endpoints of one PMS. conn: { kind, baseUrl, apiKey } */
export function createPmsClient({ kind, baseUrl, apiKey }, { mock = null, timeout = 10000, retries = 2, fetch: send } = {}) {
  const api = kind === 'mock'
    ? http({ baseUrl: MOCK_BASE, apiKey, timeout, retries: 0, fetch: mockFetch(mock) })
    : http({ baseUrl, apiKey, timeout, retries, fetch: send || safeFetch() });   // checks the address again as it connects (DNS rebinding), no redirects
  const id = encodeURIComponent;
  return {
    health: () => api.get('/health'),
    units: () => api.get('/units').then((r) => r?.data ?? []),
    availability: (unitId, from, to) => api.get(`/units/${id(unitId)}/availability`, { query: { from, to } }),
    updateUnit: (unitId, patch) => api.patch(`/units/${id(unitId)}`, patch).then((r) => r.data),
    createReservation: (body) => api.post('/reservations', body).then((r) => r.data),
    cancelReservation: (resId) => api.post(`/reservations/${id(resId)}/cancel`).then((r) => r.data),
    events: (after) => api.get('/events', { query: { after } }).then((r) => r?.data ?? []),
    simulate: (what, unitId) => api.post('/_simulate', { kind: what, unit_id: unitId }).then((r) => r.data),   // the pretend PMS only
  };
}

export { createMockPms };
