/* A receipt takes the number after the last receipt's, also right after one that could not be made (FIX-28: the
   invoices' numbers were fixed first, the receipts' here). Through the back office's own routes: a payment the team
   records, and one Stripe reports. A script stands in for Chromium: it writes a PDF, or fails when told to.
   Against a real database with the demo seed; skipped without one, or where the database's owner cannot sign in (it
   makes the charge drafts the invoices hang on, which no app role may, and removes everything again at the end). */
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../app.js';
import { createAdminApp } from '../admin/app.js';
import { nextInvoiceNumber } from '../admin/charge-drafts.js';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';

const SECRET = 'test-secret-'.padEnd(40, 'x');
const WEBHOOK_SECRET = 'whsec_test_receipt_numbers';
const MONTH = '2019-01-01';   // the drafts' month: long before the platform, so they are this test's alone
const TOTAL = 107000;         // 1,000.00 baht + 7% VAT, in satang
/* as api.test.js: DATABASE_OWNER_URL, or postgres on a local database (scripts/db/local-db.sh signs in without a password) */
const ownerUrl = () => {
  if (process.env.DATABASE_OWNER_URL) return process.env.DATABASE_OWNER_URL;
  if (!process.env.DATABASE_URL) return null;
  const u = new URL(process.env.DATABASE_URL);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return null;
  u.username = 'postgres'; u.password = '';
  return u.href;
};
const ok = process.env.DATABASE_URL && process.env.DATABASE_WORKER_URL && process.env.DATABASE_ADMIN_URL && ownerUrl();

/* Chromium's stand-in (lib/invoice-pdf.js runs INVOICE_CHROMIUM with --print-to-pdf=<file>): fails while a file "fail"
   lies beside it, waits a little while "slow" does (so two receipts made at once really overlap) */
const CHROMIUM = `#!/bin/sh
here=$(dirname "$0")
[ -e "$here/fail" ] && exit 1
[ -e "$here/slow" ] && sleep 0.4
for a in "$@"; do case "$a" in --print-to-pdf=*) printf '%%PDF-1.4 test' > "\${a#--print-to-pdf=}";; esac; done
`;
const ENV = {
  INVOICE_ISSUER_NAME: 'บริษัท ทดสอบ จำกัด', INVOICE_ISSUER_ADDRESS: 'เชียงใหม่', INVOICE_ISSUER_TAX_ID: '0105556012341', INVOICE_VAT_BPS: '700',
  STRIPE_CHECKOUT_MODE: 'test', STRIPE_INVOICE_WEBHOOK_SECRET: WEBHOOK_SECRET,
};

describe('receipt numbers', { skip: !ok && 'set DATABASE_URL, DATABASE_WORKER_URL and DATABASE_ADMIN_URL on a local database (scripts/db/local-db.sh start)' }, () => {
  let sql, worker, adminDb, owner, auth, admin, staff, dir, invoices, today;
  const was = {};
  const run = `${Date.now()}`;
  const adm = async (path, body) => {
    const res = await admin.request(`/api/admin${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${staff}` }, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const pay = (invoice, n, amount = '100.00') => adm(`/invoices/${invoice}/receipts`, { amount, channel: 'transfer', reference: `RCPT-${run}-${n}`, paidOn: today });
  /* Stripe saying a checkout was paid, signed as Stripe signs it */
  const stripePaid = async (attempt, session) => {
    const raw = JSON.stringify({ type: 'checkout.session.completed', livemode: false, created: Math.floor(Date.now() / 1000), data: { object: {
      object: 'checkout.session', id: session, metadata: { easy_rent_invoice_checkout: attempt }, payment_status: 'paid', mode: 'payment', currency: 'thb', amount_total: TOTAL } } });
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.`).update(raw).digest('hex');
    const res = await admin.request('/api/admin/webhooks/stripe-invoices', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${v1}` }, body: raw });
    return res.status;
  };
  const broken = (on) => (on ? writeFile(join(dir, 'fail'), '') : rm(join(dir, 'fail'), { force: true }));
  const counter = (number) => Number(/^RC-\d{6}-(\d+)$/.exec(number)?.[1]);
  const last = async () => (await owner`select coalesce(max(split_part(number, '-', 3)::bigint), 0)::int as n from pay.shop_invoice_receipts`)[0].n;
  const receiptsOf = async (invoice) => (await owner`select number from pay.shop_invoice_receipts where invoice_id = ${invoice} order by id`).map((r) => r.number);
  /* everything this test made, a run that stopped half way included: receipts and invoices cannot be deleted by any app role */
  const clean = () => owner.begin(async (tx) => {
    const mine = tx`select i.id from pay.shop_invoices i join pay.shop_charge_drafts d on d.id = i.draft_id where d.period_month = ${MONTH}`;
    await tx`delete from sys.audit_log where entity_type = 'pay.shop_invoice_receipts'
      and entity_id in (select r.id::text from pay.shop_invoice_receipts r where r.invoice_id in (${mine}))`;
    await tx`delete from pay.shop_invoice_receipts where invoice_id in (${mine})`;
    await tx`delete from pay.invoice_checkouts where invoice_id in (${mine})`;
    await tx`delete from pay.shop_invoices where id in (${mine})`;
    await tx`delete from pay.shop_charge_drafts where period_month = ${MONTH}`;
  });

  before(async () => {
    sql = connect(process.env.DATABASE_URL, { max: 2 });
    worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
    adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 3 });
    owner = connect(ownerUrl(), { max: 1 });
    auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: SECRET, devLogin: true, log: { info: () => {} } });
    const app = createApp({ sql, worker, auth, devLogin: true, log: { error: () => {} } });
    admin = createAdminApp({ db: adminDb, secret: SECRET, devLogin: true, log: { error: () => {} } });
    const res = await app.request('/api/auth/dev/sign-in', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@example.com' }) });
    staff = (await res.json()).token;

    dir = await mkdtemp(join(tmpdir(), 'cn-receipts-'));
    await writeFile(join(dir, 'chromium'), CHROMIUM);
    await chmod(join(dir, 'chromium'), 0o755);
    for (const [k, v] of Object.entries({ ...ENV, INVOICE_CHROMIUM: join(dir, 'chromium') })) { was[k] = process.env[k]; process.env[k] = v; }

    /* three invoices of 1,070.00 baht, each for another shop */
    await clean();
    const [{ id: me }] = await owner`select id from core.users where email = 'admin@example.com'`;
    const shops = await owner`select id from shop.shops where archived_at is null order by slug limit 3`;
    invoices = [];
    for (const shop of shops) {
      const [draft] = await owner`insert into pay.shop_charge_drafts (shop_id, period_month, booking_count, commission, advertising, created_by)
        values (${shop.id}, ${MONTH}, 0, 100000, 0, ${me}) returning id`;
      invoices.push(await adminDb.begin(async (tx) => {
        await tx`select set_config('timezone', 'Asia/Bangkok', true)`;
        const { number, issuedOn } = await nextInvoiceNumber(tx);
        today = issuedOn;
        const [i] = await tx`insert into pay.shop_invoices (draft_id, shop_id, number, period_month, issued_on, due_on, subtotal, vat, pdf, issued_by)
          values (${draft.id}, ${shop.id}, ${number}, ${MONTH}, ${issuedOn}, ${issuedOn}, 100000, 7000, ${Buffer.from('%PDF-1.4 test')}, ${me}) returning id`;
        return i.id;
      }));
    }
  });
  after(async () => {
    for (const [k, v] of Object.entries(was)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    if (owner) { await clean().catch(() => {}); await owner.end(); }
    await sql?.end(); await worker?.end(); await adminDb?.end(); await auth?.close();
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('a payment whose receipt could not be made takes no number: the next receipt follows the last', async () => {
    const n = await last();
    await broken(true);
    assert.equal((await pay(invoices[0], 1)).status, 500);   // the PDF could not be made
    assert.deepEqual(await receiptsOf(invoices[0]), []);
    await broken(false);
    const first = await pay(invoices[0], 1);
    assert.equal(first.status, 201, JSON.stringify(first.json));
    assert.equal(counter(first.json.number), n + 1);
    /* the same payment sent again is the same receipt, and takes no number either */
    const again = await pay(invoices[0], 1);
    assert.deepEqual([again.status, again.json.number], [200, first.json.number]);
    const second = await pay(invoices[0], 2);
    assert.equal(counter(second.json.number), n + 2);
  });

  it('nor does a payment Stripe reports, when its receipt could not be made', async () => {
    const n = await last();
    const session = `cs_test_${run}`;
    const [attempt] = await owner`insert into pay.invoice_checkouts (invoice_id, amount, state, expires_at, session_id, checkout_url)
      values (${invoices[1]}, ${TOTAL}, 'active', ${Math.floor(Date.now() / 1000) + 3600}, ${session}, 'https://checkout.stripe.com/c/pay/test') returning id`;
    await broken(true);
    assert.equal(await stripePaid(attempt.id, session), 500);
    assert.deepEqual(await receiptsOf(invoices[1]), []);
    await broken(false);
    assert.equal(await stripePaid(attempt.id, session), 200);   // Stripe sends it again
    const [number] = await receiptsOf(invoices[1]);
    assert.equal(counter(number), n + 1);
    assert.equal(await stripePaid(attempt.id, session), 200);   // and once more: already paid, no second receipt
    assert.deepEqual(await receiptsOf(invoices[1]), [number]);
    assert.equal(await last(), n + 1);
  });

  it('two payments recorded at the same moment, on two invoices, get two numbers in a row', async () => {
    const n = await last();
    await writeFile(join(dir, 'slow'), '');
    try {
      const both = await Promise.all([pay(invoices[0], 3), pay(invoices[2], 4)]);
      assert.deepEqual(both.map((r) => r.status), [201, 201], JSON.stringify(both.map((r) => r.json)));
      assert.deepEqual(both.map((r) => counter(r.json.number)).sort((a, b) => a - b), [n + 1, n + 2]);
    } finally { await rm(join(dir, 'slow'), { force: true }); }
  });

  it('the sequences the numbers came from before are gone (0078): nothing can take a number from one by mistake', async () => {
    const [gone] = await owner`select to_regclass('pay.shop_receipt_number') as receipt, to_regclass('pay.shop_invoice_number') as invoice`;
    assert.deepEqual({ ...gone }, { receipt: null, invoice: null });
    /* what is left in pay is a row id (pay.ledger_entries.id, an identity column): no document's number comes from a sequence */
    const left = await owner`select sequencename as name from pg_sequences where schemaname = 'pay' order by 1`;
    assert.deepEqual(left.map((r) => r.name), ['ledger_entries_id_seq']);
  });
});
