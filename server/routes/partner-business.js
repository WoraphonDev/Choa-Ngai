/* ธุรกิจและบัญชีรับเงิน (/partner/#/business, 0053, 0079, lib/business.js): three parts the owner fills in and sends, each
   on its own: who the shop is for the tax papers, its VAT registration (with the ภ.พ.20), and where its money goes (with a
   page of the bank book). Sending a part puts that part, and no other, in front of the team.
   Only the owner sees or changes them (the database refuses anyone else too). Changing one asks the owner to confirm it
   is them (lib/reauth.js): a payout account is what someone in a borrowed browser would want to change. */
import { bodyLimit } from 'hono/body-limit';
import { randomUUID } from 'node:crypto';
import { fail } from '../lib/errors.js';
import { body, parse } from '../lib/http.js';
import { needFresh } from '../lib/reauth.js';
import { MAX_DOC, cleanDocument, cleanName } from '../lib/documents.js';
import { PRIVATE_KEY } from '../lib/storage.js';
import { IdentityIn, PART_TABLE, PayoutIn, VatIn, businessOf, identityOf, payoutOf, pick, sameDetails, vatOf } from '../lib/business.js';
import { mustChoose } from '../lib/choices.js';

const owner = async (tx) => {
  const [{ role }] = await tx`select app.shop_role() as role`;
  if (role !== 'owner') fail(403, 'owner_only');
};
const WAITS = new Set(['submitted', 'approved']);   // sent again without a change: nothing to do
const oneFile = bodyLimit({ maxSize: MAX_DOC + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) });

export function businessRoutes(r, { asShop, audit, storage }) {
  const log = (tx, c, part, verb, id, before, after) => audit(tx, c, `business.${part}.${verb}`, PART_TABLE[part], id, pick(part, before), pick(part, after));

  /* a part sent with its paper (multipart): `data`, the fields as JSON, and `file`, left out when the one sent before stays */
  const sent = async (c, schema, readForm) => {
    if (!storage) fail(503, 'no_storage');
    await asShop(c, owner);   // a manager hears owner_only, not a request to confirm
    needFresh(c);
    const form = await readForm().catch(() => fail(400, 'bad_form'));
    let data;
    try { data = JSON.parse(String(form.data ?? '')); } catch { fail(400, 'bad_form'); }
    if (JSON.stringify(data).includes('\\u0000')) fail(422, 'invalid_text');
    const v = parse(schema, data), f = form.file;
    if (!f || typeof f === 'string') return { v, doc: null };
    if (f.size > MAX_DOC) fail(413, 'file_too_large');
    const doc = await cleanDocument(Buffer.from(await f.arrayBuffer())).catch((e) => fail(e.code === 'file_too_large' ? 413 : 422, e.code || 'not_a_document'));
    return { v, doc: { ...doc, name: cleanName(f.name, doc.ext) } };
  };
  /* the file is kept only if the change it came with is, and the one it takes the place of goes after that */
  const withFile = async (c, doc, work) => {
    const key = doc && `private/shops/${c.get('shopId')}/${randomUUID()}.${doc.ext}`;
    if (key) await storage.put(key, doc.bytes);
    let out;
    try { out = await asShop(c, (tx) => work(tx, key)); } catch (e) { if (key) await storage.remove(key).catch(() => {}); throw e; }
    if (out.old) await storage.remove(out.old).catch(() => {});
    return c.json(out.all);
  };
  const columns = (k, key, doc) => (doc ? { [`${k}_key`]: key, [`${k}_name`]: doc.name, [`${k}_mime`]: doc.mime, [`${k}_size`]: doc.bytes.length, [`${k}_sha256`]: doc.sha256 } : {});
  const toTeam = (tx) => tx`status = 'submitted', submitted_at = now(), review_note = null, verified_by = null, verified_at = null`;

  r.get('/business', (c) => asShop(c, async (tx) => {
    await owner(tx);
    return c.json(await businessOf(tx, c.get('shopId')));
  }));

  /* ---------- who the shop is ---------- */
  r.put('/business/identity', async (c) => {
    const { address, ...v } = parse(IdentityIn, await body(c));
    await asShop(c, owner);
    needFresh(c);
    return asShop(c, async (tx) => {
      await owner(tx);
      const sid = c.get('shopId'), before = await identityOf(tx, sid);
      const next = { ...v, ...address, registeredAddress: null };   // the old one-line address goes once there is one in fields
      if (sameDetails('identity', before, next) && WAITS.has(before.status)) return c.json(await businessOf(tx, sid));
      const parts = { payout: await payoutOf(tx, sid), vat: (await vatOf(tx, sid)).inForce };
      if (before) await tx`update shop.business_profiles set ${tx(next)}, ${toTeam(tx)} where id = ${before.id}`;
      else await tx`insert into shop.business_profiles ${tx({ shopId: sid, ...next, status: 'submitted', submittedAt: new Date() })}`;
      const after = await identityOf(tx, sid);
      await log(tx, c, 'identity', 'save', after.id, before, after);
      /* another name or tax ID: the approved account and ภ.พ.20 were checked against the old one, so the database sends them
         back to the team (0079 shop.recheck_business_parts); the history says so */
      if (parts.payout?.status === 'approved') {
        const p = await payoutOf(tx, sid);
        if (p.status !== 'approved') await log(tx, c, 'payout', 'recheck', p.id, parts.payout, p);
      }
      if (parts.vat && !(await vatOf(tx, sid)).inForce) await log(tx, c, 'vat', 'recheck', parts.vat.id, parts.vat, { ...parts.vat, status: 'submitted' });
      return c.json(await businessOf(tx, sid));
    });
  });

  /* ---------- where its money goes ---------- */
  r.put('/business/payout', oneFile, async (c) => {
    const { v, doc } = await sent(c, PayoutIn, () => c.req.parseBody());
    return withFile(c, doc, async (tx, key) => {
      await owner(tx);
      if (v.bankCode) await mustChoose(tx, 'bank', v.bankCode);
      const sid = c.get('shopId'), before = await payoutOf(tx, sid);
      if (!doc && !before?.bookKey) fail(422, 'incomplete', { missing: ['book'] });
      const next = { ...v, bookSha256: doc?.sha256 ?? before.bookSha256 };
      if (!doc && sameDetails('payout', before, next) && WAITS.has(before.status)) return { all: await businessOf(tx, sid) };
      const row = { ...v, ...columns('book', key, doc) };
      if (before) await tx`update shop.payout_accounts set ${tx(row)}, ${toTeam(tx)} where id = ${before.id}`;
      else await tx`insert into shop.payout_accounts ${tx({ shopId: sid, ...row, status: 'submitted', submittedAt: new Date() })}`;
      const after = await payoutOf(tx, sid);
      await log(tx, c, 'payout', 'save', after.id, before, after);
      return { all: await businessOf(tx, sid), old: doc && before?.bookKey };
    });
  });

  /* ---------- VAT ----------
     A shop already approved sends a new ภ.พ.20 as a row of its own: the approved one stays in force until the team
     approves the new one (admin/app.js), so its customers can go on asking for tax invoices. */
  r.put('/business/vat', oneFile, async (c) => {
    let { v, doc } = await sent(c, VatIn, () => c.req.parseBody());
    const sid = c.get('shopId');
    if (!doc) {
      /* only the date changed on an approved one: the new row gets its own copy of the paper */
      const { open, inForce } = await asShop(c, (tx) => vatOf(tx, sid));
      if (!open?.docKey && inForce && inForce.registeredOn !== v.registeredOn) {
        const bytes = await storage.get(inForce.docKey);
        if (!bytes) fail(422, 'incomplete', { missing: ['doc'] });
        doc = { bytes, name: inForce.docName, mime: inForce.docMime, sha256: inForce.docSha256, ext: inForce.docKey.split('.').pop() };
      }
    }
    return withFile(c, doc, async (tx, key) => {
      await owner(tx);
      const { open, inForce } = await vatOf(tx, sid);
      if (!doc && !open && inForce) return { all: await businessOf(tx, sid) };   // nothing changed
      if (!doc && !open?.docKey) fail(422, 'incomplete', { missing: ['doc'] });
      if (!doc && open.status === 'submitted' && open.registeredOn === v.registeredOn) return { all: await businessOf(tx, sid) };
      const row = { ...v, ...columns('doc', key, doc) };
      if (open) await tx`update shop.vat_registrations set ${tx(row)}, ${toTeam(tx)} where id = ${open.id}`;
      else await tx`insert into shop.vat_registrations ${tx({ shopId: sid, ...row, status: 'submitted', submittedAt: new Date() })}`;
      const after = (await vatOf(tx, sid)).open;
      await log(tx, c, 'vat', 'save', after.id, open, after);
      return { all: await businessOf(tx, sid), old: doc && open?.docKey };
    });
  });
  /* not registered for VAT any more (or never was): the rows are closed, not deleted, with their papers */
  r.delete('/business/vat', async (c) => {
    await asShop(c, owner);
    needFresh(c);
    return asShop(c, async (tx) => {
      await owner(tx);
      const sid = c.get('shopId'), { open, inForce } = await vatOf(tx, sid);
      await tx`update shop.vat_registrations set archived_at = now() where shop_id = ${sid} and archived_at is null`;
      for (const x of [inForce, open].filter(Boolean)) await log(tx, c, 'vat', 'end', x.id, x, null);
      return c.json(await businessOf(tx, sid));
    });
  });

  /* the owner looks at a file they sent (shown in place: an image in the lightbox, a PDF in a dialog) */
  const show = (path, find) => r.get(path, (c) => asShop(c, async (tx) => {
    await owner(tx);
    const f = await find(tx, c.get('shopId'));
    if (!f?.key || !PRIVATE_KEY.test(f.key) || !storage) fail(404, 'not_found');
    const bytes = await storage.get(f.key);
    if (!bytes) fail(404, 'file_missing');
    return c.body(bytes, 200, bookHeaders(f.mime, bytes.length, f.key, f.as));
  }));
  show('/business/payout/book', bookFile);
  show('/business/vat/doc', vatFile);
}

/** the two papers, for the owner here and the team in the back office: { id, key, mime, sha256, as } */
export const bookFile = async (tx, shopId) => { const p = await payoutOf(tx, shopId); return p && { id: p.id, key: p.bookKey, mime: p.bookMime, sha256: p.bookSha256, as: 'bank-book' }; };
export const vatFile = async (tx, shopId) => { const { open, inForce } = await vatOf(tx, shopId), v = open || inForce; return v && { id: v.id, key: v.docKey, mime: v.docMime, sha256: v.docSha256, as: 'vat-registration' }; };

/** a private file shown in place: never cached, never run as a page · a PDF (kept as sent, it may carry script)
    downloads instead and is sandboxed (QA L12) */
export const bookHeaders = (mime, length, key, as = 'bank-book') => ({
  'content-type': mime, 'content-length': String(length),
  'content-disposition': `${mime === 'application/pdf' ? 'attachment' : 'inline'}; filename="${as}${key.slice(key.lastIndexOf('.'))}"`,
  'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; sandbox", 'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer',
});
