/* The full tax invoice of a booking (0082, lib/tax-invoice.js).
   The traveller, for their own booking:
     GET    /bookings/:ref/tax-invoice        { request, doc }: what they asked for, and the paper (a preview until the shop issues it)
     PUT    /bookings/:ref/tax-invoice        ask, or correct the buyer's details, until it is issued
     DELETE /bookings/:ref/tax-invoice        not wanted any more: the details are taken out
     GET    /bookings/:ref/tax-invoice/file   the shop's own PDF
     GET PUT DELETE /bookings/:ref/tax-invoice/later   the same for a second paper, for the extensions agreed to since the first was
                                              issued (0099) → { amount: not on a paper yet, papers: [{ id, request, doc }] } · GET …/later/:id/file
   Whoever has the link in the email (the buyer's accountant may have no account): the code is in the body, not the address
     POST   /tax-invoice/open · /tax-invoice/file   { token }
   The shop, the owner and managers:
     GET    /partner/tax-invoices             every request with where it stands
     GET    /partner/tax-invoices/:id         one, with the buyer's details, the paper, a number to use and the days it may carry
     GET    /partner/tax-invoices/:id/file    the PDF the shop attached
     POST   /partner/tax-invoices/:id/issue   multipart: `data` { docNo, issuedOn, rowVersion }, `file` the shop's own PDF (else our form)
     POST   /partner/tax-invoices/:id/fix     { reason, rowVersion }: back to the traveller to correct */
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { FIX_REASONS, MAX_DOC_NO, MAX_TAX_PDF, neverBegan, splitVat, taxState } from '../../src/data/tax-invoice.js';
import { withCtx } from '../db.js';
import { cleanDocument, cleanName } from '../lib/documents.js';
import { contactShown } from '../lib/contact.js';
import { fail } from '../lib/errors.js';
import { body, day, parse, personName, ref, todayTh, userId, uuid } from '../lib/http.js';
import { bikes } from '../lib/notify.js';
import { shortName, teamBell } from '../lib/shop-bell.js';
import { shownName } from '../lib/shop-text.js';
import { PRIVATE_KEY } from '../lib/storage.js';
import { TaxInvoiceIn, buyerOf, docOf, holdBooking, newToken, laterOf, paperOf, requestOf, saveRequest, scopeOf, suggestNo, tokenHash, wiped } from '../lib/tax-invoice.js';
import { bookingDetail } from './customer.js';
import { bookHeaders } from './partner-business.js';

const moneyOn = async (tx, bookingId) => (await tx`select booking.money_on(${bookingId})::text as day`)[0].day;

/** the shop hears of a request asked for after booking, or corrected: an email and the bell of its owner and managers.
    (One asked for while booking is a line of the new booking's email.) */
export async function tellShop(tx, b, news, total = b.totalAmount) {
  const guest = shortName(b.guest?.firstName, b.guest?.lastName), asked = news === 'asked';
  const [shop] = await tx`select language from shop.shops where id = ${b.shopId}`;
  await tx`select booking.queue_shop_mail(${b.id}, 'email.shop_tax_invoice', ${tx.json({ lang: shop.language === 'en' ? 'en' : 'th', ref: b.refNo, guest, bikes: bikes(b),
    total, corrected: !asked, ready: taxState('requested', b) === 'todo', ...(b.rentalId && { starts: b.pickAt }) })})`;
  await teamBell(tx, b.shopId, 'booking', asked ? `${guest} ขอใบกำกับภาษี` : `${guest} แก้ข้อมูลใบกำกับภาษีแล้ว`, `${b.refNo} · ${bikes(b)}`, `/partner/#/tax-invoices?ref=${b.refNo}`,
    { managers: true, event: 'tax_invoice' });
}

const pdf = async (c, storage, t) => {
  if (t?.status !== 'issued' || !t.fileKey || !PRIVATE_KEY.test(t.fileKey) || !storage) fail(404, 'not_found');
  const bytes = await storage.get(t.fileKey);
  if (!bytes) fail(404, 'file_missing');
  return c.body(bytes, 200, bookHeaders('application/pdf', bytes.length, t.fileKey, 'tax-invoice'));
};

export function taxInvoiceRoutes(sql, { storage = null, onQueued = () => {} } = {}) {
  const r = new Hono();
  const mine = (c, fn) => withCtx(sql, { userId: userId(c) }, async (tx) => {
    const b = await bookingDetail(tx, tx`b.ref_no = ${parse(ref, c.req.param('ref'))} and b.customer_id = ${c.get('userId')}`);
    return b ? fn(tx, b) : fail(404, 'unknown_booking');
  });
  const answer = async (c, tx, b, t) => {
    c.header('cache-control', 'no-store');
    if (!t) return c.json({ request: null, doc: null });
    return c.json(await sheet(tx, b, t));
  };
  const sheet = async (tx, b, t) => {
    const paidOn = await moneyOn(tx, b.id), { ext, later, taxCan } = await scopeOf(tx, b, t, paidOn);
    return { request: { status: t.status, state: taxState(t.status, { ...b, taxCan }), fixReason: t.fixReason, requestedAt: t.requestedAt, docNo: t.docNo, issuedOn: t.issuedOn, buyer: buyerOf(t) },
      doc: docOf(t, t.status === 'issued' ? null : paperOf(b, { moneyOn: paidOn, ext, later })) };
  };
  /* the papers after the first, and what is on none yet */
  const laterAnswer = async (c, tx, b) => {
    const { ext } = await scopeOf(tx, b, null, null), papers = [];
    for (const t of await laterOf(tx, b.id)) papers.push({ id: t.id, ...await sheet(tx, b, t) });
    c.header('cache-control', 'no-store');
    return c.json({ amount: ext.reduce((n, e) => n + e.totalAmount, 0), papers });
  };

  r.get('/bookings/:ref/tax-invoice', (c) => mine(c, async (tx, b) => answer(c, tx, b, await requestOf(tx, b.id))));

  r.put('/bookings/:ref/tax-invoice', async (c) => {
    const v = parse(TaxInvoiceIn, await body(c));
    const res = await mine(c, async (tx, seen) => {
      await holdBooking(tx, seen.id);
      const b = await bookingDetail(tx, tx`b.id = ${seen.id}`);
      const { row, news } = await saveRequest(tx, b, v);
      if (news && b.status !== 'awaiting_payment') await tellShop(tx, b, news, (await sheet(tx, b, row)).doc.total);
      return answer(c, tx, b, row);
    });
    onQueued();
    return res;
  });

  r.get('/bookings/:ref/tax-invoice/later', (c) => mine(c, (tx, b) => laterAnswer(c, tx, b)));
  r.put('/bookings/:ref/tax-invoice/later', async (c) => {
    const v = parse(TaxInvoiceIn, await body(c));
    const res = await mine(c, async (tx, seen) => {
      await holdBooking(tx, seen.id);
      const b = await bookingDetail(tx, tx`b.id = ${seen.id}`), { ext, taxCan } = await scopeOf(tx, b, { laterBookingId: b.id }, null);
      const { row, news } = await saveRequest(tx, { ...b, ext, taxCan }, v, { later: true });
      if (news) await tellShop(tx, b, news, (await sheet(tx, b, row)).doc.total);
      return laterAnswer(c, tx, b);
    });
    onQueued();
    return res;
  });
  r.delete('/bookings/:ref/tax-invoice/later', (c) => mine(c, async (tx, b) => {
    await holdBooking(tx, b.id);
    await tx`update booking.tax_invoices set ${wiped(tx)} where later_booking_id = ${b.id} and archived_at is null and status <> 'issued'`;
    return laterAnswer(c, tx, b);
  }));
  r.get('/bookings/:ref/tax-invoice/later/:id/file', async (c) => { const id = parse(uuid, c.req.param('id')); return pdf(c, storage, await mine(c, async (tx, b) => (await laterOf(tx, b.id)).find((t) => t.id === id))); });

  r.delete('/bookings/:ref/tax-invoice', (c) => mine(c, async (tx, b) => {
    await holdBooking(tx, b.id);
    const [t] = await tx`select id, status from booking.tax_invoices where booking_id = ${b.id} and archived_at is null`;
    if (t?.status === 'issued') fail(409, 'tax_invoice_issued');
    if (t) await tx`update booking.tax_invoices set ${wiped(tx)} where id = ${t.id}`;
    return answer(c, tx, b, null);
  }));

  r.get('/bookings/:ref/tax-invoice/file', async (c) => pdf(c, storage, await mine(c, (tx, b) => requestOf(tx, b.id))));

  /* ---------- the link in the email ---------- */
  const opened = async (c) => {
    const { token } = parse(z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'token') }), await body(c));
    const [t] = await withCtx(sql, {}, (tx) => tx`select t.*, t.issued_on::text as issued_on from booking.open_tax_invoice(${tokenHash(token)}) t`);
    return t || fail(404, 'unknown_link');
  };
  r.post('/tax-invoice/open', async (c) => { const t = await opened(c); c.header('cache-control', 'no-store'); return c.json({ doc: docOf(t) }); });
  r.post('/tax-invoice/file', async (c) => pdf(c, storage, await opened(c)));
  return r;
}

const oneFile = bodyLimit({ maxSize: MAX_TAX_PDF + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) });
const docNo = personName(MAX_DOC_NO).pipe(z.string().min(1, 'doc_no_missing'));
/* total: what the shop's page showed. An extension it agreed to since makes the paper another: 409 changed, and it looks again */
const IssueIn = z.object({ docNo, issuedOn: day, rowVersion: z.number().int(), total: z.number().int().optional() });
const FixIn = z.object({ reason: z.enum(FIX_REASONS), rowVersion: z.number().int() });

export function shopTaxInvoiceRoutes(r, { asShop, audit, storage, onQueued = () => {} }) {
  const asLead = (c, fn) => asShop(c, async (tx) => {
    const [{ role }] = await tx`select app.shop_role() as role`;
    if (role !== 'owner' && role !== 'manager') fail(403, 'manager_only');
    c.header('cache-control', 'no-store');
    return fn(tx, c.get('shopId'));
  });
  /* one request with its booking. A booking whose online payment never came is not the shop's to see */
  const one = async (tx, c, sid, lock = false) => {
    const id = parse(uuid, c.req.param('id'));
    const read = () => tx`select t.*, t.issued_on::text as issued_on from booking.tax_invoices t where t.id = ${id} and t.shop_id = ${sid} and t.archived_at is null`;
    let [t] = await read();
    if (t && lock) { await holdBooking(tx, t.bookingId ?? t.laterBookingId); [t] = await read(); }
    const b = t && await bookingDetail(tx, tx`b.id = ${t.bookingId ?? t.laterBookingId} and not b.unconfirmed and b.status <> 'awaiting_payment'`);
    if (!b) fail(404, 'unknown_tax_invoice');
    const paidOn = await moneyOn(tx, b.id), scope = await scopeOf(tx, b, t, paidOn);
    return { t, b, paidOn, ...scope, state: taxState(t.status, { ...b, taxCan: scope.taxCan }) };
  };
  const sellerOf = async (tx, sid) => (await tx`select shop.tax_seller(${sid}) as seller`)[0].seller;
  const shown = async (tx, sid, { t, b, state, paidOn, ext, later, taxCan, minOn }) => {
    const seller = t.status === 'issued' ? null : await sellerOf(tx, sid);
    /* the paper was never issued and the booking is off: nothing left to send it for (lib/contact.js) */
    const noMail = (x) => (t.status !== 'issued' && (state === 'gone' || !contactShown(b)) ? { ...x, email: null } : x), doc = docOf(t, paperOf(b, { seller, moneyOn: paidOn, ext, later }));
    return {
      id: t.id, state, status: t.status, fixReason: t.fixReason, requestedAt: t.requestedAt, rowVersion: t.rowVersion, later, buyer: noMail(buyerOf(t)),
      booking: { ref: b.refNo, status: b.status, paymentMode: b.paymentMode, paidOn, cancelledAt: b.cancelledAt, ...(b.rentalId && { partOf: b.partOf.ref, starts: b.pickAt }) }, unused: neverBegan(b), doc: { ...doc, buyer: noMail(doc.buyer) },
      ...(state === 'todo' ? { suggestedNo: await suggestNo(tx, { id: sid, slug: b.shopSlug }), sellerReady: !!seller, minOn, maxOn: todayTh(), mayIssue: taxCan === 'yes' } : {}),
    };
  };

  r.get('/tax-invoices', (c) => asLead(c, async (tx, sid) => {
    const [vat] = await tx`select shop.vat_registered(${sid}) as registered, shop.vat_declared(${sid}) as declared`;
    const rows = await tx`
      select t.id, t.status, t.buyer_name, t.requested_at, t.fix_reason, t.doc_no, t.issued_on::text as issued_on, t.booking_id is null as later,
             coalesce(t.total_amount, case when t.booking_id is null then 0 else b.total_amount end + coalesce((select sum(e.total_amount) from booking.extensions e   -- as extensionsFor (0099)
               where e.booking_id = b.id and e.status = 'accepted' and e.tax_invoice_id is null and booking.tax_can_on(b.id, (e.ended_at at time zone 'Asia/Bangkok')::date) <> 'no'), 0))::bigint as total,
             b.ref_no, b.status as booking_status, b.payment_mode, b.picked_up_at, b.pick_at, b.rental_id, b.returned_at,
             case when t.booking_id is not null then booking.tax_invoice_can(b.id) else (select booking.tax_can_on(b.id, (max(e.ended_at) at time zone 'Asia/Bangkok')::date) from booking.extensions e where e.booking_id = b.id and e.status = 'accepted') end as tax_can,
             (select string_agg(i.quantity || ' × ' || m.name, ', ' order by i.id) from booking.booking_items i
               join catalog.bike_models m on m.id = i.bike_model_id where i.booking_id = b.id) as bikes
        from booking.tax_invoices t join booking.bookings b on b.id = coalesce(t.booking_id, t.later_booking_id)
       where t.shop_id = ${sid} and t.archived_at is null and not b.unconfirmed and b.status <> 'awaiting_payment'
         and (b.status <> 'cancelled' or b.payment_mode <> 'pay_now' or booking.money_on(b.id) is not null)
       order by t.status = 'issued', t.requested_at desc limit 500`;
    return c.json({ vat, items: rows.map(({ bookingStatus, pickedUpAt, taxCan, rentalId, returnedAt, ...x }) => { const b = { status: bookingStatus, paymentMode: x.paymentMode, pickedUpAt, taxCan, rentalId, returnedAt }; return { ...x, unused: neverBegan(b), state: taxState(x.status, b) }; }) });
  }));

  r.get('/tax-invoices/:id', (c) => asLead(c, async (tx, sid) => c.json(await shown(tx, sid, await one(tx, c, sid)))));
  r.get('/tax-invoices/:id/file', async (c) => {
    const t = await asLead(c, async (tx, sid) => (await one(tx, c, sid)).t);
    return pdf(c, storage, t);
  });

  /* to the traveller: the bell, and an email. `to`: the booking's own address, or the one typed for the paper */
  const tellTraveller = async (tx, b, event, to, th, en, payload) => {
    const [{ language }] = await tx`select booking.customer_language(${b.id}) as language`;   // their account is hidden from the shop
    const [title, text] = language === 'en' ? en : th;
    await tx`select core.notify_customer(${b.id}, null, 'booking', ${title}, ${text})`;
    if (to) await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
      values (${event}, 'booking.bookings', ${b.id}, ${tx.json({ lang: language === 'en' ? 'en' : 'th', to, ref: b.refNo, shop: { th: b.shopName, en: b.shopNameEn || b.shopName }, ...payload })})`;
  };
  const REASON_TH = { tax_id: 'เลขผู้เสียภาษีไม่ถูกต้อง', name: 'ชื่อไม่ตรงกับทะเบียน', address: 'ที่อยู่ไม่ครบ' };
  const REASON_EN = { tax_id: 'The tax ID is not right', name: 'The name does not match the register', address: 'The address is incomplete' };

  r.post('/tax-invoices/:id/fix', async (c) => {
    const v = parse(FixIn, await body(c));
    const res = await asLead(c, async (tx, sid) => {
      const x = await one(tx, c, sid, true);
      if (!['todo', 'later'].includes(x.state)) fail(409, 'tax_invoice_not_open', { state: x.state });
      if (x.t.rowVersion !== v.rowVersion) fail(409, 'changed');
      await tx`update booking.tax_invoices set status = 'fix', fix_reason = ${v.reason} where id = ${x.t.id}`;
      await audit(tx, c, 'tax_invoice.fix', 'booking.tax_invoices', x.t.id, { status: x.t.status }, { status: 'fix', reason: v.reason });
      await tellTraveller(tx, x.b, 'email.tax_invoice_fix', x.b.guest?.email, [`${shownName(x.b)} ขอให้แก้ข้อมูลใบกำกับภาษี`, `${REASON_TH[v.reason]} · แก้ได้ในหน้าการจอง`],
        [`${shownName(x.b, true)} asks you to fix your tax invoice details`, `${REASON_EN[v.reason]} · Fix them in your booking`], { reason: v.reason, name: x.b.guest?.firstName });
      return c.json(await shown(tx, sid, await one(tx, c, sid)));
    });
    onQueued();
    return res;
  });

  r.post('/tax-invoices/:id/issue', oneFile, async (c) => {
    await asLead(c, async () => {});   // someone who may not hears so before the file is read
    const form = await c.req.parseBody().catch(() => fail(400, 'bad_form'));
    let data;
    try { data = JSON.parse(String(form.data ?? '')); } catch { fail(400, 'bad_form'); }
    if (JSON.stringify(data).includes('\\u0000')) fail(422, 'invalid_text');
    const v = parse(IssueIn, data), f = form.file && typeof form.file !== 'string' ? form.file : null;
    let doc = null, key = null;
    if (f) {
      if (!storage) fail(503, 'no_storage');
      if (f.size > MAX_TAX_PDF) fail(413, 'file_too_large');
      doc = await cleanDocument(Buffer.from(await f.arrayBuffer())).catch((e) => fail(e.code === 'file_too_large' ? 413 : 422, 'pdf_only'));
      if (doc.ext !== 'pdf') fail(422, 'pdf_only');
      key = `private/shops/${c.get('shopId')}/${randomUUID()}.pdf`;
      await storage.put(key, doc.bytes);
    }
    let res;
    try {
      res = await asLead(c, async (tx, sid) => {
        const x = await one(tx, c, sid, true), { t, b, paidOn, ext, later } = x;
        if (x.state === 'unable' || (x.state === 'todo' && x.taxCan !== 'yes')) fail(409, 'not_vat_registered');
        if (x.state !== 'todo') fail(409, 'tax_invoice_not_open', { state: x.state });
        if (t.rowVersion !== v.rowVersion) fail(409, 'changed');   // the traveller corrected it while the shop was looking
        if (v.issuedOn < x.minOn) fail(422, 'before_payment', { from: x.minOn });
        if (v.issuedOn > todayTh()) fail(422, 'after_today');
        const seller = await sellerOf(tx, sid);
        if (!seller && !doc) fail(422, 'seller_incomplete');
        const paper = paperOf(b, { seller, moneyOn: paidOn, ext, later }), { token, hash } = newToken(), { total } = paper, { base, vat } = splitVat(total);
        if (v.total !== undefined && v.total !== total) fail(409, 'changed');
        const [used] = await tx`select 1 from booking.tax_invoices where shop_id = ${sid} and lower(doc_no) = lower(${v.docNo})`;
        if (used) fail(409, 'doc_no_taken');
        await tx`update booking.tax_invoices set ${tx({ status: 'issued', docNo: v.docNo, issuedOn: v.issuedOn, source: doc ? 'file' : 'form', baseAmount: base, vatAmount: vat, totalAmount: total,
          openTokenHash: hash, ...(doc ? { fileKey: key, fileName: cleanName(f.name, 'pdf'), fileMime: doc.mime, fileSize: doc.bytes.length, fileSha256: doc.sha256 } : {}) })},
          issued_at = now(), snapshot = ${tx.json(paper)} where id = ${t.id}`.catch((e) => { if (e.code === '23505') fail(409, 'doc_no_taken'); throw e; });   // its extensions are tied to it by the database, or it is not issued (0099)
        await audit(tx, c, 'tax_invoice.issue', 'booking.tax_invoices', t.id, { status: t.status }, { status: 'issued', docNo: v.docNo, issuedOn: v.issuedOn, total, source: doc ? 'file' : 'form', ref: b.refNo });
        await tellTraveller(tx, b, 'email.tax_invoice_issued', t.email, [`${shownName(b)} ออกใบกำกับภาษีแล้ว`, `เลขที่ ${v.docNo} · เปิดได้ในหน้าการจอง`],
          [`${shownName(b, true)} issued your tax invoice`, `No. ${v.docNo} · Open it from your booking`],
          { openToken: token, buyer: t.buyerName, docNo: v.docNo, issuedOn: v.issuedOn, total, seller: seller?.name ?? null });
        return c.json(await shown(tx, sid, await one(tx, c, sid)));
      });
    } catch (e) { if (key) await storage.remove(key).catch(() => {}); throw e; }
    onQueued();
    return res;
  });
}
