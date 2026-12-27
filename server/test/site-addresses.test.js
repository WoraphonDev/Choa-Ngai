/* Which addresses the main site answers, and how (deploy/Caddyfile), on a real Caddy with a small stand-in for the API and a
   few built files: /, also when the API or its database is down; addresses that are not there; the ones that move.
   Needs Caddy (CADDY=/path/to/caddy, or on the PATH), else skipped; the last two tests need nothing. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { after, before, describe, it, test } from 'node:test';
import { caddyFile, csp } from '../../csp.config.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const CADDY = process.env.CADDY || 'caddy', has = spawnSync(CADDY, ['version']).status === 0;
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

describe('addresses of the main site', { skip: !has && 'set CADDY (the caddy program)' }, () => {
  let dir, api, caddy, port, mode = 'up';
  const FILES = { 'index.html': 'BUILT', '404.html': 'MISSING', 'guide/index.html': 'GUIDE', 'partner/index.html': 'SHOP', 'admin/index.html': 'TEAM', 'boot.js': 'BOOT', 'assets/a-12345678.js': 'CODE', 'photos/p.jpg': 'JPG', 'favicon.ico': 'ICO' };
  /** without following a redirect; the Host is the site's, as Cloudflare hands it on */
  const get = (path, headers = {}) => new Promise((ok, no) => {
    http.get({ host: '127.0.0.1', port, path, headers: { host: `site.localhost:${port}`, ...headers } }, (r) => { let text = ''; r.on('data', (d) => { text += d; }).on('end', () => ok({ status: r.statusCode, text, to: r.headers.location, h: r.headers })); }).on('error', no);
  });
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'kickrent-caddy-'));
    for (const [f, text] of Object.entries(FILES)) { mkdirSync(join(dir, 'dist', f, '..'), { recursive: true }); writeFileSync(join(dir, 'dist', f), text); }
    writeFileSync(join(dir, 'dist/csp.caddy'), caddyFile(csp({})));
    /* up: says which address it was asked for · broken: 500, as when the database does not answer · stuck: never answers */
    api = http.createServer((q, r) => { if (mode === 'stuck') return; r.writeHead(mode === 'broken' ? 500 : 200, { 'content-type': 'text/html', 'cache-control': 'no-cache', 'x-from': 'api' }); r.end(`API ${q.url}`); });
    await new Promise((ok) => { api.listen(0, '127.0.0.1', ok); });
    port = await freePort();
    writeFileSync(join(dir, 'Caddyfile'), read('deploy/Caddyfile').replaceAll('api:8787', `127.0.0.1:${api.address().port}`).replaceAll('/srv/dist', join(dir, 'dist')));
    /* its own folders for what Caddy keeps: never the machine's autosave.json */
    caddy = spawn(CADDY, ['run', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], { stdio: 'ignore', env: { PATH: process.env.PATH, HOME: dir, XDG_CONFIG_HOME: dir, XDG_DATA_HOME: dir,
      SITE_HOST: `site.localhost:${port}`, ADMIN_HOST: `admin.localhost:${port}`, PARTNER_HOST: `partner.localhost:${port}`, PARTNER_URL: 'https://partner.example.com' } });
    for (let i = 0; i < 100; i++) { if (await get('/boot.js').then((r) => r.status === 200, () => false)) return; await new Promise((ok) => { setTimeout(ok, 50); }); }
    throw new Error('Caddy did not start');
  });
  after(async () => {
    if (caddy) { const gone = new Promise((ok) => { caddy.once('exit', ok); }); caddy.kill(); await gone; }
    api?.closeAllConnections(); api?.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('/ and the pages for search engines come from the API, with what follows the ?', async () => {
    for (const p of ['/', '/?lang=en&error=access_denied', '/th', '/en/', '/en/rent/pai/', '/th/rent/chiang-mai/old-city', '/en/shop/x', '/th/help', '/en/help/', '/sitemap.xml', '/robots.txt', '/api/auth/callback/google?code=1', '/api/auth/callback/line?code=1', '/uploads/a.jpg'])
      assert.deepEqual([(await get(p)).status, (await get(p)).text], [200, `API ${p}`], p);
  });

  it('back from paying comes from the API, a path with no #; with the API away the site opens all the same', async () => {
    for (const p of ['/pay/back/1234.567.890', '/pay/back/1234.567.890/dates?x=1']) assert.deepEqual([(await get(p)).status, (await get(p)).text], [200, `API ${p}`], p);
    mode = 'broken'; try { assert.equal((await get('/pay/back/1234.567.890')).status, 500, 'said by the API itself'); } finally { mode = 'up'; }
    for (const p of ['/pay', '/pay/', '/pay/other']) assert.equal((await get(p)).status, 404, p);
  });

  it('/ has the same headers as /th', async () => {
    const of = async (p) => { const { date, 'content-length': _, ...h } = (await get(p)).h; return h; };
    assert.deepEqual(await of('/'), await of('/th'));
  });

  it('/ is the built page when the API fails, does not answer in time, or is not there', async () => {
    for (const m of ['broken', 'stuck', 'gone']) {
      mode = m;
      const at = api.address().port;
      if (m === 'gone') { api.closeAllConnections(); await new Promise((ok) => { api.close(ok); }); }
      const r = await get('/?a=1', { 'if-modified-since': new Date(Date.now() + 864e5).toUTCString() });   // a browser that has it already still gets the page
      assert.deepEqual([r.status, r.text, r.h['cache-control'], r.h['x-frame-options'], r.h['x-content-type-options']], [200, 'BUILT', 'no-cache', 'DENY', 'nosniff'], m);
      assert.match(r.h['content-security-policy'], /script-src 'self'.*frame-ancestors 'none'/, m);
      if (m !== 'stuck') assert.ok((await get('/th')).status >= 500, 'a page that cannot be made is an error, not another page');
      assert.equal((await get('/nope')).status, 404, 'and an unknown address is still unknown');
      if (m === 'gone') { const x = await get('/pay/back/1234.567.890'); assert.deepEqual([x.status, x.to], [302, '/#/trips'], 'back from paying: the site opens, says what is wrong, and tries again'); }
      if (m === 'gone') await new Promise((ok) => { api.listen(at, '127.0.0.1', ok); });
    }
    mode = 'up';
    assert.equal((await get('/')).text, 'API /');
  });

  it('an address that is not there is a 404 with a page that leads home', async () => {
    for (const p of ['/nope', '/th/nope', '/terms', '/help', '/th/help/x', '/en/rent', '/rent/pai', '/guide/nope', '/assets/gone.js', '/assets/', '/photos', '/.env', '/csp.caddy', '/trial.caddy', '/404.html', '/index.php', '/fr']) {
      const r = await get(p, { 'if-modified-since': new Date(Date.now() + 864e5).toUTCString() });
      assert.deepEqual([r.status, r.text, r.h['x-frame-options'], r.h['cache-control']], [404, 'MISSING', 'DENY', 'no-cache'], p);
    }
  });

  it('every address in use is still there', async () => {
    for (const [p, text] of [['/guide/', 'GUIDE'], ['/guide/index.html', 'GUIDE'], ['/boot.js', 'BOOT'], ['/assets/a-12345678.js', 'CODE'], ['/photos/p.jpg', 'JPG'], ['/favicon.ico', 'ICO']]) {
      const r = await get(p);
      assert.deepEqual([r.status, r.text], [200, text], p);
    }
    assert.match((await get('/assets/a-12345678.js')).h['cache-control'], /immutable/);
    for (const p of ['/guide/', '/guide/index.html']) assert.equal((await get(p)).h.link, `<https://site.localhost:${port}/guide/>; rel="canonical"`);
  });

  it('what the payment provider and a shop’s PMS send is taken at the main address, and not at the shops’ or the back office’s', async () => {
    const send = (host, path) => new Promise((ok, no) => { http.request({ host: '127.0.0.1', port, path, method: 'POST', headers: { host: `${host}:${port}`, 'content-length': 2 } }, (r) => { let text = ''; r.on('data', (d) => { text += d; }).on('end', () => ok([r.statusCode, text])); }).on('error', no).end('{}'); });
    for (const p of ['/api/webhooks/payments', '/api/webhooks/pms/x']) { assert.deepEqual(await send('site.localhost', p), [200, `API ${p}`]); for (const h of ['partner.localhost', 'admin.localhost']) assert.deepEqual(await send(h, p), [404, ''], `${h} ${p}`); }
  });

  it('what moved says where to', async () => {
    for (const [p, status, to] of [['/guide', 301, '/guide/'], ['/index.html', 301, '/'], ['/guide?x=1', 301, '/guide/?x=1'], ['/index.html?lang=en&a=1', 301, '/?lang=en&a=1'], ['/partner', 302, 'https://partner.example.com/'], ['/partner/', 302, 'https://partner.example.com/'], ['/admin', 302, `https://admin.localhost:${port}/admin/`], ['/admin/', 302, `https://admin.localhost:${port}/admin/`]]) {
      const r = await get(p);
      assert.deepEqual([r.status, r.to], [status, to], p);
    }
  });
});

test('the 404 page needs no script, stays out of search and leads home', () => {
  const html = read('404.html');
  assert.doesNotMatch(html, /<script/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /href="\/"/); assert.match(html, /href="\/en"/);
});

/* public/ssr-boot.js: the server's text is hidden before anything shows, and comes out only where it is the page asked for */
test('an old link /#/… never shows the text of the home page, however slow the app is', () => {
  const run = (pathname, hash, { started = false } = {}) => {
    const classes = new Set(); let later;
    const document = { documentElement: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) } }, querySelector: () => (started ? null : {}) };
    vm.runInNewContext(read('public/ssr-boot.js'), { document, location: { pathname, hash }, setTimeout: (f, ms) => { later = [f, ms]; } });
    assert.ok(classes.has('cn-js'), 'hidden from the start');
    later[0]();
    return classes.has('cn-js');   // still hidden after the wait
  };
  for (const h of ['#/trips/KR123456', '#/account/security', '#/account/emails', '#/search/nimman-wheels', '#/search?city=cnx', '#/help', '#/tax-invoice/abc', '#/tours/booking/T1', '#/booking-payment/B1', '#/legal/privacy', '#/signin?next=%23%2Ftrips', '#/homes'])
    assert.equal(run('/', h), true, h);
  for (const h of ['', '#', '#/', '#/home', '#/home?x=1']) assert.equal(run('/', h), false, `/${h}: no script, or one that failed: the text is what there is`);
  assert.equal(run('/en/shop/x', '#/search/x'), false);
  assert.equal(run('/', '', { started: true }), true);
});
