/* Our own server beside the trial system: the real one (server/index.js) with a database, a port and a folder of its own under ~/.kickrent, so nothing of a developer's
   (port 55440) or of the site is touched. One shop and travellers made up here. The keys go to the server alone, in its environment. */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from '../../server/db.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const day = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const TOLD = `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>กลับไปที่หน้าต่างลอง</title></head><body style="font:18px/1.7 system-ui,sans-serif;max-width:460px;margin:15vh auto;padding:0 20px"><h1 style="font-size:24px">เสร็จขั้นนี้แล้ว</h1><p>ปิดหน้านี้ แล้วกลับไปที่หน้าต่างดำที่เปิดไว้</p></body></html>`;

/** the developer's own database is there: never this one's */
const NOT_OURS = 55440;
export async function openPlace({ home, keys, ports, back = null, preload = null, preloadEnv = {} }) {
  if (!Number.isInteger(ports.db) || ports.db < 1024 || ports.db > 65535) throw new Error('our server: the port of its database is not a port');
  if (ports.db === NOT_OURS) throw new Error(`our server: port ${NOT_OURS} is the developer's own database, and this one makes bookings and payments of its own. Take BEAM_TRY_DB_PORT away, or set another`);
  const dir = join(home, 'beam-playground'), db = `localhost:${ports.db}/chounngang`; mkdirSync(dir, { recursive: true, mode: 0o700 });
  const clean = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR ?? '/tmp', LANG: 'en_US.UTF-8' };   // nothing set on this computer reaches them
  const run = (args) => new Promise((ok, no) => {
    const log = openSync(join(dir, 'db.log'), 'a', 0o600), p = spawn('bash', [join(ROOT, 'scripts/db/local-db.sh'), ...args], { cwd: ROOT, env: { ...clean, CN_DB_DIR: join(dir, 'db'), CN_DB_PORT: String(ports.db) }, stdio: ['ignore', log, log] });
    p.on('error', no); p.on('exit', (code) => { closeSync(log); if (code) no(new Error(`the database: ${args[0]} did not work`)); else ok(); });
  });
  /* the page a traveller comes back to · its port is what says that this is open already in another window */
  const pages = createServer((_, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(TOLD); });
  await new Promise((ok, no) => { pages.on('error', (e) => no(e.code === 'EADDRINUSE' ? new Error('our server is open already in another window') : e)); pages.listen(ports.page, '127.0.0.1', ok); });
  const shut = () => new Promise((ok) => { pages.close(ok); pages.closeAllConnections(); });
  try { await run(['stop']).catch(() => {}); await run(['start']); await run(['migrate']); } catch (e) { await shut(); throw e; }   // stopped first: left open by a forced end
  const owner = connect(`postgres://postgres@${db}`, { max: 2 });
  /* and whatever answers at that port has to be the one in this folder */
  const [{ at }] = await owner`select current_setting('data_directory') as at`; if (realpathSync(at) !== realpathSync(join(dir, 'db', 'data'))) { await owner.end(); await shut(); throw new Error('our server: another database is at its port'); }
  /* taking and giving back start off, and are put on here, in this database alone */
  await owner`update sys.settings set value = 'true' where key in ('money.collect_on', 'money.send_on') and updated_at is null`;

  const base = `http://127.0.0.1:${ports.api}`; let api = null;
  const stop = async () => { if (!api) return; const p = api; api = null; if (p.exitCode === null) { p.kill('SIGTERM'); const hard = setTimeout(() => p.kill('SIGKILL'), 8000); await new Promise((ok) => { if (p.exitCode !== null) ok(); else p.on('exit', ok); }); clearTimeout(hard); } };
  const start = async (k = keys) => {
    await stop(); const log = openSync(join(dir, 'server.log'), 'a', 0o600);
    api = spawn(process.execPath, [...(preload ? ['--import', preload] : []), join(ROOT, 'server/index.js')], { cwd: dir, stdio: ['ignore', log, log], env: { ...clean, ...preloadEnv, PORT: String(ports.api), DEV_LOGIN: '1', PAYMENTS: 'off', OUTBOX: 'off',
      FEE_PAYMENTS: 'beam', BEAM_MODE: 'playground', BEAM_MERCHANT_ID: k.merchantId, BEAM_API_KEY: k.apiKey, BEAM_WEBHOOK_KEY: k.webhookKey || randomBytes(32).toString('base64'),   // none yet: one that nobody has, so nothing is taken for Beam's word
      PUBLIC_URL: back ?? `http://localhost:${ports.page}`, BETTER_AUTH_URL: base, BETTER_AUTH_SECRET: 'only-for-trying-the-trial-system-on-this-computer', UPLOAD_DIR: join(dir, 'uploads'),
      DATABASE_URL: `postgres://chounngang_api:dev@${db}`, DATABASE_WORKER_URL: `postgres://chounngang_worker:dev@${db}`, DATABASE_ADMIN_URL: `postgres://chounngang_admin:dev@${db}` } });
    closeSync(log); const mine = api;
    for (let i = 0; i < 150; i++) { if (mine.exitCode !== null) throw new Error('our server did not start'); if ((await fetch(`${base}/api/health`).catch(() => null))?.ok) return; await new Promise((ok) => { setTimeout(ok, 200); }); }
    throw new Error('our server did not answer');
  };
  const call = async (path, { token, method = 'GET', body } = {}) => {
    const res = await fetch(`${base}/api${path}`, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) }), text = await res.text();
    return { status: res.status, json: /^\s*[{[]/.test(text) ? JSON.parse(text) : null };
  };
  const good = (r, want, what) => { if (![want].flat().includes(r.status)) throw new Error(`our server: ${what} answered ${r.status} ${r.json?.error ?? ''}`); return r.json; };

  /* one shop, open day and night, 250 baht a day: 3 days are a booking fee of 90, 5 are 150 */
  const shop = async () => {
    const [had] = await owner`select slug from shop.shops where slug = 'beam-try' and status = 'active'`; if (had) return had.slug;
    const [s] = await owner`insert into shop.shops (slug, name_th, name_en, city_id, area_name, location, phone, email, open_time, close_time, deposit_per_bike, commission_rate, status)
      select 'beam-try', 'ร้านลอง Beam', 'Beam try', city_id, area_name, location, '0899999999', 'beam-try@example.com', '00:00', '23:59', 200000, 0, 'active' from shop.shops where slug = 'nimman-wheels' returning id`;
    await owner`insert into shop.rate_plans (shop_id, code, name_th, name_en, payment_timing, free_cancel_hours, late_cancel_fee_days) values (${s.id}, 'flex', 'ยืดหยุ่น', 'Flexible', 'at_shop', 24, 1)`;
    const [{ id: line }] = await owner`insert into shop.fleet_lines (shop_id, bike_model_id, units, base_price_per_day) select ${s.id}, id, 50, 25000 from catalog.bike_models where code = 'scoopy' returning id`;
    await owner`insert into shop.inventory_days (shop_id, fleet_line_id, day, units_total) select ${s.id}, ${line}, d::date, 50 from generate_series(current_date - 1, current_date + 200, interval '1 day') d`;
    return 'beam-try';
  };
  let n = 0;
  const signIn = async (email) => good(await call('/auth/dev/sign-in', { method: 'POST', body: { email } }), 200, 'signing in').token;
  /** a booking of a new traveller, held → { email, ref }: enough to go on with it another day */
  const booking = async (days) => {
    const slug = await shop(), email = `beam-try-${Date.now()}-${++n}@example.com`; await owner`insert into core.users (email, display_name, first_name, language) values (${email}, 'ลูกค้าลอง', 'ลูกค้า', 'th')`;
    const j = good(await call('/bookings', { token: await signIn(email), method: 'POST', body: { shop: slug, from: day(30), to: day(30 + days), pick: '10:00', drop: '10:00', lines: [{ model: 'scoopy', plan: 'flex', qty: 1 }],
      guest: { firstName: 'ลูกค้า', lastName: 'ลองระบบ', email, phone: '0898765432', countryCode: 'TH', licenceType: 'th' } } }), 201, 'booking');
    return { email, ref: j.booking.refNo };
  };
  const tokens = new Map(), as = async (b) => { if (!tokens.has(b.email)) tokens.set(b.email, await signIn(b.email)); return tokens.get(b.email); };
  const ours = async (b, path = '', init = {}) => call(`/bookings/${b.ref}${path}`, { token: await as(b), ...init });
  return {
    owner, start, stop, booking, dir, api: base,
    read: async (b) => good(await ours(b), 200, 'the booking').booking,
    /** the address of the page to pay at → { url, linkId } or { over: true } */
    async link(b) {
      const page = await ours(b, '/payment'); if (page.json?.status === 'awaiting_payment' && page.json.trial !== true) throw new Error('our server does not say on its payment page that this is a trial');
      for (let i = 0; i < 20; i++) {
        const r = await ours(b, '/pay', { method: 'POST', body: {} }); if (r.status === 409) return { over: true };
        if (r.status === 503) throw new Error(`our server could not make a link: ${r.json?.error}`);
        if (r.json?.url) return { url: r.json.url, linkId: new URL(r.json.url).pathname.split('/').at(-1) }; await new Promise((ok) => { setTimeout(ok, 1000); });
      }
      throw new Error('our server is still preparing the link');
    },
    /** as the page does when the traveller is back: ask sooner */
    ask: (b) => ours(b, '/pay/check', { method: 'POST', body: {} }),
    async cancel(b) { const { refund, fee } = good(await ours(b), 200, 'the booking').booking.cancelNow; return good(await ours(b, '/cancel', { method: 'POST', body: { expected: { refund, fee } } }), 200, 'cancelling'); },
    async shorter(b, days) {
      const to = { from: day(30), to: day(30 + days), pick: '10:00', drop: '10:00' }, q = good(await ours(b, `/change-dates?${new URLSearchParams(to)}`), 200, 'the new dates'), { totalAmount, due, freeEnds, refund, keep } = q;
      if (!q.available) throw new Error(`our server: these dates cannot be had (${q.reason ?? 'no reason'})`);
      return good(await ours(b, '/change-dates', { method: 'POST', body: { ...to, expected: { totalAmount, due, freeEnds, refund, keep } } }), 200, 'changing the dates');
    },
    /** what waits for its next try is tried now */
    hurry: () => owner`update pay.fee_refund_sends set lease_until = null where status in ('planned', 'ready', 'sending', 'sent') and stop_reason is null`,
    charge: async (b) => (await owner`select c.charge_id, c.amount, c.method, c.outcome, c.paid_at from pay.fee_charges c join booking.bookings b on b.id = c.target_id where b.ref_no = ${b.ref} order by c.id limit 1`)[0] ?? null,
    sends: (b) => owner`select s.id, s.status, s.amount, s.provider_refund_id, s.stop_reason, s.fail_reason, s.last_error, s.first_sent_at, s.finished_at, s.retry_of, s.idem_key from pay.fee_refund_sends s join booking.bookings b on b.id = s.booking_id where b.ref_no = ${b.ref} order by s.id`,
    events: (from) => owner`select event, resource_id, created_at, processed_at, last_error from pay.provider_events where created_at >= ${from} order by created_at`,
    async close() { await stop(); await owner.end({ timeout: 2 }).catch(() => {}); await shut(); await run(['stop']).catch(() => {}); },
  };
}
