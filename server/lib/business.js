/* A shop's business details in three parts (0053, 0079), each checked by the team on its own, so a change to one does not
   stop the others:
     identity  shop.business_profiles     who the shop is for the tax papers: registered name, tax ID, branch, address
     vat       shop.vat_registrations     VAT: registered since when, and the ภ.พ.20 paper (no row: not registered)
     payout    shop.payout_accounts       where its money goes: PromptPay or a bank account, and a page of the bank book
   The owner fills them in on /partner/#/business (routes/partner-business.js), the team checks each in the back office
   (admin/app.js). Only an approved payout account is paid, only an approved VAT registration lets the shop give tax
   invoices. Changing the registered name or the tax ID sends the other two back to be checked (a database trigger). */
import { z } from 'zod';
import { ADDRESS_KEYS } from '../../src/data/address.js';
import { validTaxId } from '../../src/data/tax-invoice.js';
import { AddressIn } from './address.js';
import { day, personName, todayTh } from './http.js';
import { payoutsOpen } from './switches.js';

/* banks: catalog.choices 'bank' (0062, หลังบ้าน › รายการตัวเลือก) · the route checks the code is live (mustChoose) */

export { validTaxId };   // an ID card number or a tax ID
const digits = (s) => String(s ?? '').replace(/[\s-]/g, '');
const name = personName(200).pipe(z.string().min(2, 'too_short'));
const optDigits = (ok, message) => z.string().nullish().transform((s) => digits(s) || null).refine((s) => s === null || ok(s), { message });

/** what the owner may send for each part: complete, as it goes to the team at once */
export const IdentityIn = z.object({
  entityType: z.enum(['person', 'company']),
  legalName: name,
  taxId: z.string().transform(digits).refine(validTaxId, { message: 'bad_tax_id' }),
  branchCode: z.string().default('00000').transform(digits).pipe(z.string().regex(/^\d{5}$/, 'bad_branch')),
  address: AddressIn,
});   // a person registered for VAT has a head office and may have branches too: their tax invoices say which

export const PayoutIn = z.object({
  payoutMethod: z.enum(['promptpay', 'bank']),
  promptpayId: optDigits((s) => /^0\d{9}$/.test(s) || validTaxId(s), 'bad_promptpay'),
  bankCode: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/).nullish().transform((s) => s || null),
  bankAccountNo: optDigits((s) => /^\d{10,15}$/.test(s), 'bad_account'),
  accountName: name,
}).superRefine((v, ctx) => {
  const no = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
  if ((v.bankCode === null) !== (v.bankAccountNo === null)) no('bankAccountNo', 'bank_pair');
  else if (v.payoutMethod === 'bank' && !v.bankAccountNo) no('bankAccountNo', 'bad_account');
  if (v.payoutMethod === 'promptpay' && !v.promptpayId) no('promptpayId', 'bad_promptpay');
}).transform((v) => (v.payoutMethod === 'bank' ? { ...v, promptpayId: null } : v));

/** VAT began in Thailand on 1 January 1992; nobody is registered from tomorrow */
export const VatIn = z.object({ registeredOn: day.refine((d) => d >= '1992-01-01' && d <= todayTh(), { message: 'bad_vat_day' }) });

/* ---------- reading ---------- */
export const identityOf = async (tx, shopId) => (await tx`
  select id, shop_id, entity_type, legal_name, tax_id, branch_code, house_no, moo, building, soi, road, subdistrict, district, province, postcode,
         registered_address, status, submitted_at, review_note, verified_at, updated_at, row_version
  from shop.business_profiles where shop_id = ${shopId} and archived_at is null`)[0];
export const payoutOf = async (tx, shopId) => (await tx`
  select id, shop_id, payout_method, promptpay_id, bank_code, bank_account_no, account_name, book_key, book_name, book_mime, book_size, book_sha256,
         status, submitted_at, review_note, verified_at, updated_at, row_version
  from shop.payout_accounts where shop_id = ${shopId} and archived_at is null`)[0];
/** { open, inForce }: the one being sent or fixed, and the one the team approved. Both at once when a new ภ.พ.20 waits */
export const vatOf = async (tx, shopId) => {
  const rows = await tx`
    select id, shop_id, registered_on::text, doc_key, doc_name, doc_mime, doc_size, doc_sha256,
           status, submitted_at, review_note, verified_at, updated_at, row_version
    from shop.vat_registrations where shop_id = ${shopId} and archived_at is null`;
  return { open: rows.find((x) => x.status !== 'approved'), inForce: rows.find((x) => x.status === 'approved') };
};

/** For a review: nobody else changes the part, or who the shop is, until this transaction ends, so what is read next is
    what gets approved. Who the shop is comes first, as when the owner changes it and the trigger goes on to the others */
export const holdParts = async (tx, shopId, part) => {
  for (const k of new Set(['identity', part])) await tx`select id from ${tx(PART_TABLE[k])} where shop_id = ${shopId} and archived_at is null for update`;
};

/** the columns the change history compares (a file by its hash, never its place in the storage) */
export const AUDITED = {
  identity: ['entityType', 'legalName', 'taxId', 'branchCode', ...ADDRESS_KEYS, 'registeredAddress', 'status'],
  payout: ['payoutMethod', 'promptpayId', 'bankCode', 'bankAccountNo', 'accountName', 'bookSha256', 'status'],
  vat: ['registeredOn', 'docSha256', 'status'],
};
export const pick = (part, p) => (p ? Object.fromEntries(AUDITED[part].map((k) => [k, p[k] ?? null])) : null);
/** the same details, whatever their status */
export const sameDetails = (part, a, b) => { const of = (x) => JSON.stringify({ ...pick(part, x), status: null }); return !!a && !!b && of(a) === of(b); };

/* ---------- what the pages are sent: never where a file is kept ---------- */
const review = ({ status, submittedAt, reviewNote, verifiedAt, rowVersion }) => ({ status, submittedAt, reviewNote, verifiedAt, rowVersion });
const file = (p, k) => (p[`${k}Key`] ? { name: p[`${k}Name`], mime: p[`${k}Mime`], size: p[`${k}Size`] } : null);
export const shownIdentity = (p) => (p ? { entityType: p.entityType, legalName: p.legalName, taxId: p.taxId, branchCode: p.branchCode,
  address: p.houseNo ? Object.fromEntries(ADDRESS_KEYS.map((k) => [k, p[k]])) : null, oldAddress: p.registeredAddress, ...review(p) } : null);
export const shownPayout = (p) => (p ? { payoutMethod: p.payoutMethod, promptpayId: p.promptpayId, bankCode: p.bankCode, bankAccountNo: p.bankAccountNo,
  accountName: p.accountName, book: file(p, 'book'), ...review(p) } : null);
/** stillInForce: an earlier paper is approved, so tax invoices go on while this one is checked */
export const shownVat = ({ open, inForce }) => { const p = open || inForce; return p ? { registeredOn: p.registeredOn, doc: file(p, 'doc'), stillInForce: !!(open && inForce), ...review(p) } : null; };
export const businessOf = async (tx, shopId) => {
  const [i, p, v] = [await identityOf(tx, shopId), await payoutOf(tx, shopId), await vatOf(tx, shopId)];
  return { identity: shownIdentity(i), vat: shownVat(v), payout: shownPayout(p) };
};

/** as the team reads it: while the pages of the payout account are closed (switches.js), that one was sent and where it stands, never
    whose account or its number. The shop's owner still reads their own */
export const forTeam = (all) => (payoutsOpen() || !all.payout ? all : { ...all, payout: review(all.payout) });
const ACCOUNT = ['promptpayId', 'bankCode', 'bankAccountNo', 'accountName', 'payoutMethod', 'bookSha256'];
/** the same of the change history: a column of sys.audit_log (before or after) without them */
export const auditForTeam = (tx, col) => (payoutsOpen() ? col : tx`case when jsonb_typeof(${col}) = 'object' then ${col} - ${ACCOUNT}::text[] else ${col} end`);

/* ---------- the back office's lists: `s` is shop.shops ---------- */
export const PART_TABLE = { identity: 'shop.business_profiles', vat: 'shop.vat_registrations', payout: 'shop.payout_accounts' };
export const partStatuses = (tx) => tx`
  (select x.status from shop.business_profiles x where x.shop_id = s.id and x.archived_at is null) as identity_status,
  (select x.status from shop.vat_registrations x where x.shop_id = s.id and x.archived_at is null order by x.status = 'approved' limit 1) as vat_status,
  (select x.status from shop.payout_accounts x where x.shop_id = s.id and x.archived_at is null) as payout_status`;
/* the payout account waits for nobody while its pages are closed (switches.js) */
export const partWaiting = (tx) => tx`(
  exists (select from shop.business_profiles x where x.shop_id = s.id and x.status = 'submitted' and x.archived_at is null)
  or exists (select from shop.vat_registrations x where x.shop_id = s.id and x.status = 'submitted' and x.archived_at is null)
  or ${payoutsOpen()}::boolean and exists (select from shop.payout_accounts x where x.shop_id = s.id and x.status = 'submitted' and x.archived_at is null))`;
