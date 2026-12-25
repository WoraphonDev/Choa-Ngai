/* The full tax invoice a traveller asks a shop for (booking.tax_invoices, 0082). The traveller gives the buyer's details
   with the booking or from its page until the bikes are back; the shop, registered for VAT, issues the paper itself
   (routes/tax-invoices.js): our form filled in, or its own PDF. An issued one never changes: who sold, what, and how it was
   paid are copied into it (snapshot). The buyer's tax ID is a person's ID card number: only the traveller, the shop's
   owner and managers, and whoever has the link in the email read it. */
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { ADDRESS_KEYS } from '../../src/data/address.js';
import { mayAskTax, nextNo, paperLines, splitVat, taxState, validEmail, validTaxId } from '../../src/data/tax-invoice.js';
import { AddressIn } from './address.js';
import { fail } from './errors.js';
import { personName, todayTh } from './http.js';

const digits = (s) => String(s ?? '').replace(/[\s-]/g, '');

/** the buyer: a company needs its tax ID and branch, a person may leave the ID out and has no branch */
export const TaxInvoiceIn = z.object({
  type: z.enum(['person', 'company']),
  name: personName(200).pipe(z.string().min(2, 'too_short')),
  taxId: z.string().nullish().transform((s) => digits(s) || null).refine((s) => s === null || validTaxId(s), { message: 'bad_tax_id' }),
  branchCode: z.string().nullish().transform((s) => digits(s) || '00000').pipe(z.string().regex(/^\d{5}$/, 'bad_branch')),
  address: AddressIn,
  email: z.string().trim().max(254).refine(validEmail, 'bad_email'),
}).superRefine((v, ctx) => {
  if (v.type === 'company' && !v.taxId) ctx.addIssue({ code: 'custom', path: ['taxId'], message: 'bad_tax_id' });
}).transform((v) => (v.type === 'person' ? { ...v, branchCode: '00000' } : v));

const columnsOf = (v) => ({ buyerType: v.type, buyerName: v.name, buyerTaxId: v.taxId, buyerBranchCode: v.branchCode, ...v.address, email: v.email });
export const buyerOf = (t) => ({ type: t.buyerType, name: t.buyerName, taxId: t.buyerTaxId, branchCode: t.buyerBranchCode,
  address: Object.fromEntries(ADDRESS_KEYS.map((k) => [k, t[k]])), email: t.email });

/** the request in use of a booking, all of it (the traveller's own, or the shop's owner and managers) */
export const requestOf = async (tx, bookingId) => (await tx`
  select t.*, t.issued_on::text as issued_on from booking.tax_invoices t where t.booking_id = ${bookingId} and t.archived_at is null`)[0] ?? null;

/** one at a time: the traveller and the shop both take the booking's row first. Not the request's own: a lock on it obeys the
    rules for changing it, so an issued one would look as if there were none */
export const holdBooking = (tx, bookingId) => tx`select id from booking.bookings where id = ${bookingId} for update`;

/** ask, or correct what was asked · b: { id, shopId, status, paymentMode, pickedUpAt, taxCan } → { row, news }: news is what
    the shop hears of: 'asked' the first time, 'corrected' when it had asked for a correction, null for the rest. A request
    dropped and asked again is news too, up to NEWS_A_DAY for a booking: the shop's list has it anyway, its mailbox is not
    there to be filled. The caller holds the booking (holdBooking), so the shop does not issue it in between */
export const NEWS_A_DAY = 3;
export async function saveRequest(tx, b, v) {
  const [old] = await tx`select id, status from booking.tax_invoices where booking_id = ${b.id} and archived_at is null`;
  if (old?.status === 'issued') fail(409, 'tax_invoice_issued');
  if (old) {
    const at = taxState(old.status, b);
    if (at === 'gone') fail(409, 'tax_invoice_closed');
    if (at === 'unable') fail(409, 'tax_invoice_unable');
    await tx`update booking.tax_invoices set ${tx(columnsOf(v))}, status = 'requested', fix_reason = null, requested_at = now() where id = ${old.id}`;
    return { row: await requestOf(tx, b.id), news: old.status === 'fix' ? 'corrected' : null };
  }
  const [{ ok }] = await tx`select shop.vat_registered(${b.shopId}) as ok`;
  if (!ok) fail(409, 'tax_invoice_unavailable');
  if (b.taxCan === 'no') fail(409, 'tax_invoice_unable');   // registered now, but not on the day it was paid
  if (!mayAskTax(b)) fail(409, 'tax_invoice_closed');
  await tx`insert into booking.tax_invoices ${tx({ shopId: b.shopId, bookingId: b.id, ...columnsOf(v) })}`;
  const [{ asked }] = await tx`select count(*)::int as asked from booking.tax_invoices where booking_id = ${b.id} and created_at > now() - interval '1 day'`;   // the dropped ones too
  return { row: await requestOf(tx, b.id), news: asked > NEWS_A_DAY ? null : 'asked' };
}

/* closing a request takes the buyer's details out of the row: nothing needs them any more */
export const wiped = (tx) => tx`status = 'requested', fix_reason = null, archived_at = now(), buyer_name = null, buyer_tax_id = null, house_no = null, moo = null, building = null,
  soi = null, road = null, subdistrict = null, district = null, province = null, postcode = null, email = null`;
/** requests never issued, 90 days after the booking was cancelled or the bikes were back (or due back, when the shop never
    said they were), and one never paid for from the day it was made (0088): the buyer's details go (server/reminders.js, on the worker) */
export const KEEP_DAYS = 90;
export const clearOldRequests = (tx, days = KEEP_DAYS) => tx`
  update booking.tax_invoices t set ${wiped(tx)} from booking.bookings b
   where b.id = t.booking_id and t.archived_at is null and t.status <> 'issued'
     and coalesce(case when b.unconfirmed then b.created_at end, b.cancelled_at, b.no_show_at, b.returned_at, b.return_at) < now() - make_interval(days => ${days})
  returning t.id`;

/* ---------- the paper ---------- */
/** what a booking puts on it (b: bookingDetail) */
export const linesOf = (b) => paperLines([
  ...b.items.map((i) => ({ kind: 'bike', name: i.modelName, qty: i.quantity, price: Number(i.lineAmount) / i.quantity, amount: Number(i.lineAmount) })),
  ...b.addons.filter((a) => Number(a.lineAmount) > 0).map((a) => ({ kind: 'addon', name: a.name, qty: 1, price: Number(a.lineAmount), amount: Number(a.lineAmount) })),
], Number(b.packageDiscount) || 0, Number(b.totalAmount));
/** the seller, the lines and the payment as they are now: shown before it is issued, and kept in it from then on */
export const paperOf = (b, { seller, moneyOn }) => ({
  ref: b.refNo, shopName: b.shopName, seller: seller ?? null, ...linesOf(b),
  period: { from: b.pickAt, to: b.returnAt, days: b.rentalDays }, paid: { by: b.paymentMode === 'pay_now' ? 'online' : 'shop', on: moneyOn ?? null }, deposit: Number(b.depositAmount) || 0,
});
/** a request → what src/tax-doc.js draws · paper: its own snapshot once issued, else paperOf */
export function docOf(t, paper) {
  const p = t.status === 'issued' ? t.snapshot : paper, total = t.status === 'issued' ? t.totalAmount : paper.total;
  return { ...p, total, ...(t.status === 'issued' ? { base: t.baseAmount, vat: t.vatAmount } : splitVat(total)), buyer: buyerOf(t),
    docNo: t.docNo, issuedOn: t.issuedOn, issued: t.status === 'issued', source: t.source, file: t.fileKey ? { name: t.fileName, size: t.fileSize } : null };
}

/** a number to start from: the one after the shop's last (starting again with the year, if the number carries it), or its
    initials, the Buddhist year and 0001 · '' when the shop has to say (nextNo) */
export async function suggestNo(tx, shop, year = Number(todayTh().slice(0, 4))) {
  const [last] = await tx`select doc_no, extract(year from issued_on)::int as year from booking.tax_invoices where shop_id = ${shop.id} and doc_no is not null order by issued_on desc, issued_at desc limit 1`;
  const initials = shop.slug.split('-').map((w) => w[0]).join('').toUpperCase().slice(0, 4);
  let no = last ? nextNo(last.docNo, last.year, year) : `${initials}-${year + 543}-0001`;
  for (let i = 0; no && i < 50; i++) {
    const [used] = await tx`select 1 from booking.tax_invoices where shop_id = ${shop.id} and lower(doc_no) = lower(${no})`;
    if (!used) break;
    no = nextNo(no, year);
  }
  return no.length <= 30 ? no : '';
}

/* the link in the email: 256 random bits, of which only the hash is kept (as with a password reset) */
export const newToken = () => { const token = randomBytes(32).toString('base64url'); return { token, hash: tokenHash(token) }; };
export const tokenHash = (token) => createHash('sha256').update(token).digest('hex');
