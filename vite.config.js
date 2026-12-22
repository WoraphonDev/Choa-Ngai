import { defineConfig } from 'vite';
import mockPms from './mock-pms/plugin.js';

/* two dev servers can run side by side (.claude/launch.json: 5192 and 5193). Sharing one cache of pre-bundled
   libraries, each rebuild by one broke the other ("Outdated Optimize Dep": the map library would not load),
   so each port keeps its own */
const argv = process.argv, port = argv[argv.indexOf('--port') + 1];

/* what the built pages may load (a <meta> CSP, so it holds wherever the HTML is served from; frame-ancestors, which a
   <meta> cannot set, comes from the API's header, server/lib/guard.js). Scripts only from this site: the pre-paint
   code lives in public/boot.js and public/ssr-boot.js for this. The map: style, tiles, glyphs and sprites from
   OpenFreeMap, its worker from this site (src/map.js) and blob: images. Photos from this site or the bucket: its
   address (UPLOAD_PUBLIC_URL) is read when the pages are built (the Dockerfile's build argument), so no other host can
   serve a picture into a page. Fonts from this site only (public/fonts, FIX-34). Forms post only to this site (FIX-26). Not in development: Vite's live reload needs more. */
const originOf = (u) => { try { return u ? new URL(u).origin : ''; } catch { return ''; } };
const BUCKET = originOf(process.env.UPLOAD_PUBLIC_URL);
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  `img-src 'self' data: blob:${BUCKET ? ` ${BUCKET}` : ''}`,
  "connect-src 'self' https://tiles.openfreemap.org",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');
const csp = () => ({
  name: 'csp-meta', apply: 'build',
  transformIndexHtml: (html) => html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${CSP}">`),
});

const API = process.env.API_URL || 'http://127.0.0.1:8787';   // the APIs listen on this computer only (server/lib/listen-host.js)   // API_URL: another API copy (a second one on another port)
const ADMIN_API = process.env.ADMIN_API_URL || 'http://127.0.0.1:8789';   // the back office's own server (npm run admin; ADMIN_API_URL: another copy); listed before /api so it wins
const PROXY = { '/api/admin': ADMIN_API, '/api': API, '^/(th|en|zh)(/(rent/[a-z0-9-]+(/[a-z0-9-]+)?|shop/[a-z0-9-]+))?/?(\\?.*)?$': API, '/sitemap.xml': API, '/robots.txt': API, '/uploads': API };   // /uploads: photos shops upload

export default defineConfig({
  cacheDir: argv.includes('--port') && port ? `node_modules/.vite-${port}` : 'node_modules/.vite',
  plugins: [mockPms(), csp()],   // /mock-pms/v1 in dev and preview only; a real PMS replaces it in production
  /* three web apps from one project, sharing the store, the UI and the API client (src/apps/shell.js):
     /  for travellers · /partner/  for shops · /admin/  the platform's back office */
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: { input: { customer: 'index.html', partner: 'partner/index.html', admin: 'admin/index.html' } },
  },
  /* the API (npm run api) on the same origin, so its session cookie just works */
  /* and the pages search engines read (server/seo.js): /th|en|zh, /th|en|zh/rent/<city>[/<district or place>], /th|en|zh/shop/<shop>, the sitemap */
  server: { proxy: PROXY },
  preview: { proxy: PROXY },
});
