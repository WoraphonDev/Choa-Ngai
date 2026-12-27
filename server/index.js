import { expireUnboundBookingHolds } from './routes/booking-payment-webhook.js';
/* Start the API:  npm run api   (reads .env: see .env.example) */
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createAuth } from './better-auth.js';
import { connect, connectFor } from './db.js';
import { createOutbox } from './outbox.js';
import { createReminders } from './reminders.js';
import { sendersFromEnv } from './senders.js';
import { storageFromEnv } from './lib/storage.js';
import { createPmsEngine } from './pms/engine.js';
import { secretKey } from './pms/secrets.js';
import { pinKey } from './lib/pin.js';
import { createMockPms } from '../mock-pms/core.js';
import { listenHost } from './lib/listen-host.js';
import { adminOriginFrom } from './lib/admin-site.js';
import { partnerSiteFrom } from './lib/partner-site.js';
import { proxyHops } from './lib/client-ip.js';
import { createHoldSweep, feePaymentsFrom, realSite } from './lib/holds.js';
import { cancelUnanswered } from './lib/cancel.js';
import { mailUnread } from './lib/chat-mail.js';
import { payProvider } from './pay/provider.js';
import { createAlerts } from './pay/alerts.js';
import { moneyDb } from './pay/db.js';
import { planRefunds } from './pay/refunds.js';
import { checkPayoutKey, payoutKey } from './pay/payout-secret.js';
import { createMoneyRunner } from './pay/runner.js';
import { checkPages, checkTrial, trialSenders } from './lib/trial.js';
import { pageTemplate } from './seo.js';

const env = process.env;
const devLogin = env.DEV_LOGIN === '1';
if (devLogin && env.NODE_ENV === 'production') throw new Error('DEV_LOGIN must not be on in production');
proxyHops(env);   // no TRUST_PROXY in production: stop here rather than count every visitor as one address (lib/client-ip.js)
adminOriginFrom(env);   // no ADMIN_URL in production: stop here rather than sign the team in with sessions of the customer site (lib/admin-site.js)
const partner = partnerSiteFrom(env);   // no PARTNER_URL in production: stop here rather than open shops with the customer site's sign-in
/* where uploaded files go (lib/storage.js): STORAGE=s3 with a setting missing stops here, before anything starts */
const storage = storageFromEnv(env);
checkTrial(env);   // TRIAL_MAIL_TO on the real site: stop here (lib/trial.js)
const feePayments = feePaymentsFrom(env);   // nobody to take the booking fee in production: stop here rather than hold bikes nobody can pay for (lib/holds.js)
checkPayoutKey(env);   // nor take one that could not be given back later
const template = pageTemplate();
if (realSite(env)) checkPages(template(), env);
/* the payment provider the settings name. One that cannot be opened stops a real or a trial site here; a developer's machine still starts, without it: no fee
   can be paid, and the address the provider sends its messages to is not there */
/* the pretend one, on a developer's machine alone: its pages are ours to serve too. Loaded only then: no other machine has the files */
const pretend = feePayments === 'beam-mock' ? (await import('../mock-beam/page.js')).createPretend() : null;
const pay = await payProvider(env, { mock: pretend?.beam }).catch((e) => { if (realSite(env)) throw e; console.error(e.message); return null; });
/* each kind of work on connections of its own (db.js LIMITS): one that is held up keeps no other waiting, and a letter least of all */
const sql = connectFor('web', env.DATABASE_URL), worker = connectFor('web', env.DATABASE_WORKER_URL, { max: 6 });
const jobs = connectFor('jobs', env.DATABASE_WORKER_URL, { max: 4 }), mail = connectFor('mail', env.DATABASE_WORKER_URL, { max: 2 });
const pmsDb = connect(env.DATABASE_WORKER_URL, { max: 4 });   // takes turns by a lock it may wait for as long as another shop's system takes (pms/engine.js serial)
/* email and SMS go out from sys.outbox; every API copy may run the sender (rows are claimed with SKIP LOCKED). OUTBOX=off: not this one */
const siteUrl = env.PUBLIC_URL || env.BETTER_AUTH_URL || 'http://localhost:5192';   // for links in emails
const senders = trialSenders(sendersFromEnv(env), env);   // a trial machine writes only to the addresses it is told
/* shops' PMS (server/pms/): the worker talks to them; work queued with a booking goes through the same outbox ('pms.').
   Outside production a pretend PMS runs in this process, so a shop can try "ระบบทดลอง" end to end */
let outbox, toShops;
const send = () => { outbox?.nudge(); toShops?.nudge(); };   // something was queued
payoutKey(env) ?? console.warn('PAYOUT_SECRET_KEY is not set: no account for a refund that the team transfers can be taken (server/pay/payout-secret.js)');   // set wrongly: stop here
secretKey(env);   // no PMS_SECRET_KEY in production: stop here rather than at the first shop that connects
pinKey(env);      // no PIN_HASH_KEY in production: stop here rather than hash booking PINs with the dev key
const pms = createPmsEngine({ worker: pmsDb, mock: env.NODE_ENV === 'production' ? null : createMockPms(), onQueued: send });
/* what goes to a shop's system has a queue of its own: a slow one holds up no letter */
toShops = createOutbox({ worker: mail, senders: { 'pms.': pms.sender }, scrub: false, siteUrl });
outbox = createOutbox({ worker: mail, senders, scrub: !devLogin, siteUrl, partnerUrl: partner?.origin });
const authOptions = { workerUrl: env.DATABASE_WORKER_URL, worker, baseURL: env.BETTER_AUTH_URL || 'http://localhost:5192', secret: env.BETTER_AUTH_SECRET, devLogin,
  sms: !!senders['sms.'], onQueued: send, partner };
const auth = createAuth(authOptions), partnerAuth = partner && createAuth({ ...authOptions, forShops: true });   // the shop site's own sign-in
/* the day-before and return-day reminders and review requests: queued into the same outbox, so the same switch */
const reminders = createReminders({ worker: jobs, storage, onQueued: send });   // storage: it also clears old application papers (0021)
if (env.OUTBOX !== 'off') { outbox.start(); toShops.start(); reminders.start(); pms.start(); }
const port = Number(env.PORT || 8787);

/* payments that come in, and the links they come by: always, OUTBOX=off or not (pay/runner.js) */
const moneyWork = moneyDb(env.DATABASE_WORKER_URL), moneyFront = moneyDb(env.DATABASE_WORKER_URL, { max: 3 }), moneyWatch = moneyDb(env.DATABASE_WORKER_URL, { max: 1 });   // connections of their own, that wait for nobody for long (pay/db.js)
const money = pay && createMoneyRunner({ worker: moneyWork, front: moneyFront, pay, siteUrl, env, onQueued: send });
await pretend?.forgetLost(worker);   // its memory went with the last run
await pretend?.recall(worker);   // but for what was paid
const app = createApp({ sql, worker, pms, auth, partner, partnerAuth, devLogin, siteUrl, storage, template, pay, money, pretend, onQueued: send });
const server = serve({ fetch: app.fetch, port, hostname: listenHost(env) }, (info) => console.log(`API ที่ http://localhost:${info.port}/api · เข้าสู่ระบบด้วย ${Object.entries(auth.methods).filter(([, on]) => on).map(([k]) => k).join(', ')} · ส่งออก: ${outbox.senders.join(' ') || 'ยังไม่มี (รหัสแสดงในเครื่องทดลองเท่านั้น)'}`));

/* bikes held and not paid for go back by themselves (0088); this one sends the email about it on a quiet site, OUTBOX=off or not */
const holds = createHoldSweep({ worker: jobs, onQueued: send, also: [() => cancelUnanswered(jobs), () => mailUnread(jobs), () => planRefunds(jobs)] });   // and tells travellers of a chat nobody read (0118)
holds.start();
/* the team hears of money that needs them, the runner's own silence too */
const alerts = createAlerts({ worker: moneyWatch, pay, onQueued: send });
alerts.start();
money?.start();
if (feePayments && feePayments !== 'simulate') console.log(`ค่าจอง: จ่ายผ่านผู้ให้บริการ (FEE_PAYMENTS=${feePayments}) เมื่อเปิดรับเงินในหลังบ้าน › ตั้งค่า`); else if (!feePayments) console.log('ยังไม่มีผู้รับค่าจอง จึงจองไม่ได้ · เครื่องทดลองตั้ง FEE_PAYMENTS=simulate ใน .env'); else console.log('ค่าจอง: จำลองการจ่าย ไม่มีเงินจริง (FEE_PAYMENTS=simulate)');

const holdSweep = env.BOOKING_ONLINE === 'on' ? setInterval(() => {
  expireUnboundBookingHolds(jobs).catch((error) => console.error('Booking hold sweep failed', error.code || error.name));
}, 60000) : null;
holdSweep?.unref();

const stop = async () => { clearInterval(holdSweep); await holds.stop(); await alerts.stop(); await money?.stop(); server.close(); await pms.stop(); await reminders.stop(); await outbox.stop(); await toShops.stop(); await Promise.all([sql.end(), worker.end(), jobs.end(), mail.end(), pmsDb.end(), moneyWork.end(), moneyFront.end(), moneyWatch.end(), auth.close(), partnerAuth?.close()]); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
