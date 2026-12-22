/* ธุรกิจและบัญชีรับเงิน (/partner/#/business, 0053 shop.business_profiles, lib/business.js): the owner fills in who the
   shop is for the tax papers and where its money goes, adds a page of the bank book, and sends it to the team.
   Only the owner sees or changes it (the database refuses anyone else too). Changing it asks the owner to confirm it
   is them (lib/reauth.js): a payout account is what someone in a borrowed browser would want to change.
   Any change after sending or after approval makes it a draft again: the team checks every account before it is paid. */
import { bodyLimit } from 'hono/body-limit';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, parse } from '../lib/http.js';
import { needFresh } from '../lib/reauth.js';
import { MAX_DOC, cleanDocument, cleanName } from '../lib/documents.js';
import { PRIVATE_KEY } from '../lib/storage.js';
import { ProfileIn, missingOf, pick, profileOf, shown } from '../lib/business.js';
import { mustChoose } from '../lib/choices.js';

const owner = async (tx) => {
  const [{ role }] = await tx`select app.shop_role() as role`;
  if (role !== 'owner') fail(403, 'owner_only');
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function businessRoutes(r, { asShop, audit, storage }) {
  r.get('/business', (c) => asShop(c, async (tx) => {
    await owner(tx);
    return c.json(shown(await profileOf(tx, c.get('shopId'))));
  }));

  /* save it as a draft, or save and send it to the team (submit) */
  r.put('/business', async (c) => {
    const input = parse(ProfileIn.and(z.object({ submit: z.boolean().default(false) })), await body(c));
    const { submit, ...v } = input;
    await asShop(c, owner);   // a manager hears owner_only, not a request to confirm
    needFresh(c);
    return asShop(c, async (tx) => {
      await owner(tx);
      if (v.bankCode) await mustChoose(tx, 'bank', v.bankCode);
      const sid = c.get('shopId'), before = await profileOf(tx, sid);
      const next = { ...pick(before), ...v, bookSha256: before?.bookSha256 ?? null };
      const changed = !same({ ...pick(before), status: null }, { ...next, status: null });
      /* nothing changed: an approved profile stays approved, one waiting stays waiting */
      if (before && !changed && (before.status === 'approved' || (before.status === 'submitted' && submit))) return c.json(shown(before));
      if (submit) {
        const missing = missingOf({ ...next, bookKey: before?.bookKey });
        if (missing.length) fail(422, 'incomplete', { missing });
      }
      const status = submit ? 'submitted' : 'draft';
      const row = { entity_type: v.entityType, legal_name: v.legalName, tax_id: v.taxId, branch_code: v.branchCode, vat_registered: v.vatRegistered,
        registered_address: v.registeredAddress, payout_method: v.payoutMethod, promptpay_id: v.promptpayId, bank_code: v.bankCode,
        bank_account_no: v.bankAccountNo, account_name: v.accountName };
      if (before) {
        await tx`update shop.business_profiles set ${tx(row)}, status = ${status}, verified_by = null, verified_at = null,
                 submitted_at = ${submit ? tx`now()` : tx`submitted_at`}, review_note = ${submit ? null : before.reviewNote ?? null}
                 where id = ${before.id}`;
      } else {
        if (submit) fail(422, 'incomplete', { missing: ['book'] });   // a new profile has no bank book yet
        await tx`insert into shop.business_profiles ${tx({ shop_id: sid, ...row })}`;
      }
      const after = await profileOf(tx, sid);
      await audit(tx, c, submit ? 'business.submit' : 'business.save', 'shop.business_profiles', after.id, pick(before), pick(after));
      return c.json(shown(after));
    });
  });

  /* the page of the bank book (or of the banking app) that shows the account's name and number: multipart, file.
     A new file replaces the one before (its file goes at once) and makes the profile a draft again. */
  r.post('/business/book', bodyLimit({ maxSize: MAX_DOC + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) }), async (c) => {
    if (!storage) fail(503, 'no_storage');
    await asShop(c, owner);
    needFresh(c);
    const form = await c.req.parseBody().catch(() => fail(400, 'bad_form'));
    const file = form.file;
    if (!file || typeof file === 'string') fail(422, 'no_file');
    if (file.size > MAX_DOC) fail(413, 'file_too_large');
    const doc = await cleanDocument(Buffer.from(await file.arrayBuffer())).catch((e) => fail(e.code === 'file_too_large' ? 413 : 422, e.code || 'not_a_document'));
    const sid = c.get('shopId');
    const key = `private/shops/${sid}/${randomUUID()}.${doc.ext}`;
    await storage.put(key, doc.bytes);
    let old = null;
    try {
      const out = await asShop(c, async (tx) => {
        await owner(tx);
        const before = await profileOf(tx, sid);
        old = before?.bookKey ?? null;
        const book = { book_key: key, book_name: cleanName(file.name, doc.ext), book_mime: doc.mime, book_size: doc.bytes.length, book_sha256: doc.sha256 };
        if (before) {
          await tx`update shop.business_profiles set ${tx(book)}, status = 'draft', verified_by = null, verified_at = null where id = ${before.id}`;
        } else {
          await tx`insert into shop.business_profiles ${tx({ shop_id: sid, ...book })}`;
        }
        const after = await profileOf(tx, sid);
        await audit(tx, c, 'business.book', 'shop.business_profiles', after.id, pick(before), { ...pick(after), mime: doc.mime, byteSize: doc.bytes.length });
        return shown(after);
      });
      if (old) await storage.remove(old).catch(() => {});
      return c.json(out, 201);
    } catch (e) {
      await storage.remove(key).catch(() => {});
      throw e;
    }
  });

  /* the owner looks at the file they sent (shown in place: an image in the lightbox, a PDF in a dialog) */
  r.get('/business/book', (c) => asShop(c, async (tx) => {
    await owner(tx);
    const p = await profileOf(tx, c.get('shopId'));
    if (!p?.bookKey || !PRIVATE_KEY.test(p.bookKey) || !storage) fail(404, 'not_found');
    const bytes = await storage.get(p.bookKey);
    if (!bytes) fail(404, 'file_missing');
    return c.body(bytes, 200, bookHeaders(p.bookMime, bytes.length, p.bookKey));
  }));
}

/** a private file shown in place: never cached, never run as a page · a PDF (kept as sent, it may carry script)
    downloads instead and is sandboxed (QA L12) */
export const bookHeaders = (mime, length, key) => ({
  'content-type': mime, 'content-length': String(length),
  'content-disposition': `${mime === 'application/pdf' ? 'attachment' : 'inline'}; filename="bank-book${key.slice(key.lastIndexOf('.'))}"`,
  'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; sandbox", 'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer',
});
