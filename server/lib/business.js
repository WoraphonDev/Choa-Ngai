/* A shop's business and payout details (0053 shop.business_profiles): who the shop is for the tax papers (its name
   as registered, the 13-digit tax ID, the branch, VAT) and where its money goes (PromptPay first, a bank account as
   the other choice or a backup). The owner fills them in on /partner/#/business, the team checks them against the
   page of the bank book in the back office (admin/app.js), and only an approved profile is used to pay the shop.
   Any change after sending or after approval makes it a draft again, to be sent and checked again. */
import { z } from 'zod';

/** bank code → name, the order a Thai person expects them in (the web words them the same: partner-business.js) */
export const BANKS = {
  bbl: 'ธนาคารกรุงเทพ', kbank: 'ธนาคารกสิกรไทย', ktb: 'ธนาคารกรุงไทย', scb: 'ธนาคารไทยพาณิชย์', bay: 'ธนาคารกรุงศรีอยุธยา',
  ttb: 'ธนาคารทหารไทยธนชาต', gsb: 'ธนาคารออมสิน', baac: 'ธ.ก.ส.', ghb: 'ธนาคารอาคารสงเคราะห์', kkp: 'ธนาคารเกียรตินาคินภัทร',
  cimb: 'ธนาคารซีไอเอ็มบี ไทย', uob: 'ธนาคารยูโอบี', lhb: 'ธนาคารแลนด์ แอนด์ เฮ้าส์', tisco: 'ธนาคารทิสโก้', icbc: 'ธนาคารไอซีบีซี (ไทย)',
};

/** a Thai ID card number or tax ID: 13 digits, the last one a check digit of the first 12 */
export function validTaxId(s) {
  if (!/^\d{13}$/.test(s || '')) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(s[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(s[12]);
}

const digits = (s) => String(s ?? '').replace(/[\s-]/g, '');
const text = (min, max) => z.string().trim().max(max).transform((s) => s || null).refine((s) => s === null || s.length >= min, { message: 'too_short' });

/** what the owner may send: every field may be empty while it is a draft (the database checks it is complete when sent) */
export const ProfileIn = z.object({
  entityType: z.enum(['person', 'company']),
  legalName: text(2, 200),
  taxId: z.string().transform(digits).transform((s) => s || null).refine((s) => s === null || validTaxId(s), { message: 'bad_tax_id' }),
  branchCode: z.string().transform(digits).pipe(z.string().regex(/^\d{5}$/, 'bad_branch')).default('00000'),
  vatRegistered: z.boolean(),
  registeredAddress: text(10, 500),
  payoutMethod: z.enum(['promptpay', 'bank']),
  promptpayId: z.string().transform(digits).transform((s) => s || null)
    .refine((s) => s === null || /^0\d{9}$/.test(s) || validTaxId(s), { message: 'bad_promptpay' }),
  bankCode: z.enum(Object.keys(BANKS)).nullable(),
  bankAccountNo: z.string().transform(digits).transform((s) => s || null).refine((s) => s === null || /^\d{10,15}$/.test(s), { message: 'bad_account' }),
  accountName: text(2, 200),
}).refine((v) => (v.bankCode === null) === (v.bankAccountNo === null), { message: 'bank_pair', path: ['bankAccountNo'] });

/** the fields still missing before it can be sent to the team (their names as the page knows them) */
export function missingOf(p) {
  if (!p) return ['legalName', 'taxId', 'registeredAddress', 'promptpayId', 'accountName', 'book'];
  const need = ['legalName', 'taxId', 'registeredAddress', 'accountName'].filter((k) => !p[k]);
  if (p.payoutMethod === 'promptpay' && !p.promptpayId) need.push('promptpayId');
  if (p.payoutMethod === 'bank' && !p.bankAccountNo) need.push('bankAccountNo');
  if (!p.bookKey) need.push('book');
  return need;
}

/** the columns the change history compares (the file by its hash, never its place in the storage) */
export const AUDITED = ['entityType', 'legalName', 'taxId', 'branchCode', 'vatRegistered', 'registeredAddress', 'payoutMethod',
  'promptpayId', 'bankCode', 'bankAccountNo', 'accountName', 'bookSha256', 'status'];
export const pick = (p) => (p ? Object.fromEntries(AUDITED.map((k) => [k, p[k] ?? null])) : null);

/** the shop's profile in use, or undefined */
export const profileOf = async (tx, shopId) => (await tx`
  select id, shop_id, entity_type, legal_name, tax_id, branch_code, vat_registered, registered_address, payout_method, promptpay_id,
         bank_code, bank_account_no, account_name, book_key, book_name, book_mime, book_size, book_sha256,
         status, submitted_at, review_note, verified_at, updated_at, row_version
  from shop.business_profiles where shop_id = ${shopId} and archived_at is null`)[0];

/** what the page is sent: the profile without the file's place in the storage, and what is missing */
export const shown = (p) => {
  if (!p) return { profile: null, missing: missingOf(null) };
  const { bookKey, bookSha256, bookName, bookMime, bookSize, ...rest } = p;
  return { profile: { ...rest, book: bookKey ? { name: bookName, mime: bookMime, size: bookSize } : null }, missing: missingOf(p) };
};
