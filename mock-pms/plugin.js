/* Vite serves the pretend PMS (mock-pms/core.js) at /mock-pms/v1 in `npm run dev` and `npm run preview`, for the demo
   with no API: the browser's connector (src/api/pms.js) calls it. With the API, the server has its own copy. */
import { createMockPms } from './core.js';

const send = (res, status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
const readBody = (req) => new Promise((ok) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => { try { ok(s ? JSON.parse(s) : {}); } catch { ok(null); } }); });

export default function mockPms() {
  const pms = createMockPms();
  // a block body on purpose: a hook that returns a function makes Vite run it as a post-hook
  const mount = (server) => { server.middlewares.use('/mock-pms/v1', (req, res) => {
    readBody(req)
      .then((body) => pms.handle({ method: req.method, url: '/mock-pms/v1' + req.url, authorization: req.headers.authorization, body }))
      .then((r) => send(res, r.status, r.body))
      .catch((e) => send(res, 500, { error: { code: 'server_error', message: String(e) } }));
  }); };
  return { name: 'mock-pms', configureServer: mount, configurePreviewServer: mount };
}
