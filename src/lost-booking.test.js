/* A booking was sent and the answer never came: the page asks what that very press made. Another booking of the same account at the same
   shop, on the same days and with the same bikes and more (made on another device) is not it (QA end to end, 11f75cb9). */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/'); globalThis.window = undefined; delete globalThis.window;
  const booking = (refNo, items) => ({ id: refNo, refNo, shopSlug: 'nimman-wheels', pickAt: '2027-02-01T03:00:00Z', returnAt: '2027-02-03T03:00:00Z', rentalDays: 2, items: items.map(([model, quantity]) => ({ model, modelName: model, ratePlanCode: 'flex', quantity, pricePerDay: 25000, lineAmount: 50000 * quantity })),
    addons: [], bikeCount: 1, rentAmount: 50000, addonsAmount: 0, totalAmount: 50000, discountAmount: 0, payNowAmount: 0, payAtShopAmount: 50000, depositAmount: 0, commissionAmount: 0, status: 'awaiting_payment', paymentMode: 'at_shop', review: null });
  const mine = booking('1111.111.111', [['click125', 1]]), other = booking('2222.222.222', [['click125', 1], ['pcx160', 1]]), sent = [], asked = [];
  let made = null, answers = false, up = true, elsewhere = false;   // elsewhere: the other device has booked, after this page was opened
  const said = (s, b) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (url, o = {}) => {
    const u = String(url);
    if (u === '/api/health') return said(200, { ok: true });
    if (!up) throw new TypeError('Failed to fetch');
    if (u === '/api/me') return said(200, { user: { id: 'u1', displayName: 'x' }, shops: [], invites: [] });
    if (u.startsWith('/api/me/bookings')) return said(200, { bookings: made ? [other, mine] : elsewhere ? [other] : [] });
    if (u.startsWith('/api/me/requests/')) { const key = u.split('/').at(-1); asked.push(key); return said(200, { booking: made === key ? mine : null, tourBooking: null }); }
    if (u === '/api/bookings' && o.method === 'POST') { sent.push(o.headers['idempotency-key']); if (answers) return said(201, { booking: mine }); throw new TypeError('Failed to fetch'); }
    return said(404, { error: 'not_found' });
  };
  const { store } = await vite.ssrLoadModule('/src/store.js');
  const args = { shopId: 'nimman-wheels', search: { from: '2027-02-01', to: '2027-02-03', pick: '10:00', drop: '10:00' }, lines: [{ model: 'click125', plan: 'flex', qty: 1 }], addons: [], guest: { first: 'a', last: 'b', email: 'a@example.com', phone: '0812345678', country: 'TH' } };
  const press = () => store.book(args).then((b) => b.id, (e) => (e.code || 'lost')), out = {};
  elsewhere = true; out.none = await store.findMade(args);
  out.lost = await press(); out.notMade = await store.findMade(args);
  up = false; out.cannotAsk = await store.findMade(args).then(() => 'answered', () => 'threw'); up = true;
  out.again = await press(); made = sent.at(-1); out.found = (await store.findMade(args))?.id; out.keys = [...new Set(sent)].length === 1 && asked.every((k) => k === sent[0]) && asked.length;
  answers = true; made = null; await press(); out.next = sent.at(-1) !== sent[0];
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let out;
before(async () => { out = JSON.parse((await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('..', import.meta.url)), maxBuffer: 1 << 24 })).stdout.trim().split('\n').at(-1)); });

test('not made: the booking of another device is not taken for it', () => assert.deepEqual([out.none, out.lost, out.notMade], [null, 'lost', null]));
test('made: that very booking is found, and pressing again was the same request', () => assert.deepEqual([out.again, out.found, out.keys], ['lost', '1111.111.111', 2]));
test('the server cannot be asked: not said to be unmade; the next booking is a new request', () => assert.deepEqual([out.cannotAsk, out.next], ['threw', true]));
