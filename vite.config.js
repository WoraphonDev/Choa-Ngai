import { defineConfig } from 'vite';
import mockPms from './mock-pms/plugin.js';
import { caddyFile, csp } from './csp.config.js';
import { BRAND } from './src/data/brand.js';

/* two dev servers can run side by side (.claude/launch.json: 5192 and 5193). Sharing one cache of pre-bundled
   libraries, each rebuild by one broke the other ("Outdated Optimize Dep": the map library would not load),
   so each port keeps its own */
const argv = process.argv, port = argv[argv.indexOf('--port') + 1];

/* the pages' Content-Security-Policy (csp.config.js): in each built page, and in dist/csp.caddy for the web server. Not in
   development: Vite's live reload needs more */
const CSP = csp();
const cspFiles = () => ({
  name: 'csp', apply: 'build',
  transformIndexHtml: (html) => html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${CSP}">`),
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'csp.caddy', source: caddyFile(CSP) }); },
});

/* the site's name in the three pages' <title> and description, from src/data/brand.js like everywhere else */
const brandName = () => ({ name: 'brand', transformIndexHtml: { order: 'pre', handler: (html) => html.replaceAll('%BRAND%', BRAND) } });

const API = process.env.API_URL || 'http://127.0.0.1:8787';   // the APIs listen on this computer only (server/lib/listen-host.js)   // API_URL: another API copy (a second one on another port)
const ADMIN_API = process.env.ADMIN_API_URL || 'http://127.0.0.1:8789';   // the back office's own server (npm run admin; ADMIN_API_URL: another copy); listed before /api so it wins
const PROXY = { '/api/admin': ADMIN_API, '/api': API, '^/(th|en|zh)(/(rent/[a-z0-9-]+(/[a-z0-9-]+)?|shop/[a-z0-9-]+|help))?/?(\\?.*)?$': API, '/sitemap.xml': API, '/robots.txt': API, '/uploads': API, '^/pay/back/': API };   // /uploads: photos shops upload · /pay/back: the way back from the payment page (server/routes/pay-link.js)

export default defineConfig({
  cacheDir: argv.includes('--port') && port ? `node_modules/.vite-${port}` : 'node_modules/.vite',
  plugins: [brandName(), mockPms(), cspFiles()],   // /mock-pms/v1 in dev and preview only; a real PMS replaces it in production
  /* three web apps from one project, sharing the store, the UI and the API client (src/apps/shell.js):
     /  for travellers · /partner/  for shops · /admin/  the platform's back office */
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: { input: { customer: 'index.html', partner: 'partner/index.html', admin: 'admin/index.html', missing: '404.html' } }   /* 404.html: an address that is not there (deploy/Caddyfile) */,
  },
  /* the API (npm run api) on the same origin, so its session cookie just works */
  /* and the pages search engines read (server/seo.js), but for / itself: here it stays Vite's page (live reload, and the sample
     data when no API runs); on the real site it comes from the API too (deploy/Caddyfile): /th|en|zh, /th|en|zh/rent/<city>[/<district or place>], /th|en|zh/shop/<shop>, the sitemap */
  server: { proxy: PROXY },
  preview: { proxy: PROXY },
});
