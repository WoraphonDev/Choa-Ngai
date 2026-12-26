/* The back office's check of the tips shops write for the guide pages (content.area_tips, 0020_area_guides.sql).
     GET /tips?status=pending|published|rejected|all     waiting ones oldest first, the others newest first
     PUT /tips/:id { decision: published | rejected, note }   publish, say why not (note to the shop, required),
                                                            or take a published one down (rejected)
   A tip on the law (licence, helmet, insurance) carries a link to an official address (officialUrl in
   src/data/guides.js): the shop's API refuses others, and so does publishing here. Every decision goes into sys.audit_log in the same transaction, and the shop's owners hear about
   it in their bell. Mounted by server/admin/app.js with its helpers (as, audit), like master.js. */
import { z } from 'zod';
import { inShopsLanguage } from '../lib/shop-lang.js';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { LEGAL_SECTIONS, officialUrl } from '../../src/data/guides.js';

const page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0) });
const SECTION = { intro: 'ภาพรวม', roads: 'ถนนและการขับขี่', documents: 'ใบขับขี่ หมวกกันน็อก และประกัน', fuel: 'น้ำมันและที่จอด', seasons: 'ฤดูกาลและการจองล่วงหน้า', tips: 'เคล็ดลับจากคนในพื้นที่' };
const SECTION_EN = { intro: 'Overview', roads: 'Roads and riding', documents: 'Licence, helmet and insurance', fuel: 'Fuel and parking', seasons: 'Seasons and booking ahead', tips: 'Local tips' };

export function mountGuides(r, { db, as, audit }) {
  r.get('/tips', (c) => as(db, c, async (tx) => {
    const q = parse(page.extend({ status: z.enum(['pending', 'published', 'rejected', 'all']).default('pending') }), c.req.query());
    const where = q.status === 'all' ? tx`t.status <> 'withdrawn'` : tx`t.status = ${q.status}`;
    const rows = await tx`
      select t.id, t.section_code as section, t.language, t.body, t.source_url, t.status, t.review_note, t.verified_at as reviewed_at, t.created_at,
             case when t.district_id is not null then 'district' when t.place_id is not null then 'place' else 'city' end as scope,
             coalesce(d.slug, p.slug) as area, coalesce(d.name_th, p.name_th) as area_name,
             ci.slug as city_slug, ci.name_th as city, s.id as shop_id, s.slug as shop_slug, s.name_th as shop,
             u.display_name as author, rv.display_name as reviewed_by
      from content.area_tips t join shop.shops s on s.id = t.shop_id join catalog.cities ci on ci.id = t.city_id
      left join catalog.districts d on d.id = t.district_id left join catalog.places p on p.id = t.place_id
      left join core.users u on u.id = t.created_by left join core.users rv on rv.id = t.verified_by
      where t.archived_at is null and ${where}
      order by ${q.status === 'pending' ? tx`t.created_at asc` : tx`coalesce(t.verified_at, t.created_at) desc`} limit ${q.limit} offset ${q.offset}`;
    const [{ total }] = await tx`select count(*)::int as total from content.area_tips t where t.archived_at is null and ${where}`;
    const [{ pending }] = await tx`select count(*)::int as pending from content.area_tips where status = 'pending' and archived_at is null`;
    return c.json({ tips: rows, total, pending });
  }));

  r.put('/tips/:id', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ decision: z.enum(['published', 'rejected']), note: z.string().trim().max(1000).optional() }), await body(c));
    if (input.decision === 'rejected' && (input.note?.length ?? 0) < 5) fail(422, 'note_required');
    return as(db, c, async (tx) => {
      const [t] = await tx`select t.id, t.shop_id, t.status, t.section_code, t.source_url, s.name_th, s.name_en, s.language from content.area_tips t join shop.shops s on s.id = t.shop_id
                           where t.id = ${id} and t.archived_at is null for update of t`;
      if (!t) fail(404, 'not_found');
      const allowed = input.decision === 'published' ? ['pending'] : ['pending', 'published'];   // a published tip can be taken down
      if (!allowed.includes(t.status)) fail(409, 'not_pending', { status: t.status });
      if (input.decision === 'published' && LEGAL_SECTIONS.includes(t.sectionCode) && !officialUrl(t.sourceUrl)) fail(422, 'source_not_official');   // the law: official sources only
      const [after] = await tx`update content.area_tips set status = ${input.decision}, review_note = ${input.note || null},
                                 verified_by = ${c.get('userId')}, verified_at = now() where id = ${id} returning id, status, verified_at as reviewed_at`;
      await audit(tx, c, { shopId: t.shopId, action: input.decision === 'published' ? 'tip.publish' : t.status === 'published' ? 'tip.unpublish' : 'tip.reject',
        entityType: 'content.area_tips', entityId: id, before: { status: t.status }, after: { status: after.status }, why: input.note ? input.note.slice(0, 300) : null });
      /* the shop's owners and managers see it in their bell (no email: a tip is a small thing) */
      const bell = input.decision === 'published'
        ? inShopsLanguage(t, { th: (n) => ({ title: `เคล็ดลับของ ${n} ขึ้นในคู่มือจุดหมายแล้ว`, body: `หัวข้อ ${SECTION[t.sectionCode] || t.sectionCode}` }),
          en: (n) => ({ title: `The tip from ${n} is in the destination guide`, body: `Topic: ${SECTION_EN[t.sectionCode] || t.sectionCode}` }) })
        : { title: inShopsLanguage(t, { th: (n) => (t.status === 'published' ? `ทีมงานเอาเคล็ดลับของ ${n} ออกจากคู่มือ` : `เคล็ดลับของ ${n} ยังไม่ผ่านการตรวจ`),
          en: (n) => (t.status === 'published' ? `Our team took the tip from ${n} out of the guide` : `The tip from ${n} was not approved yet`) }), body: input.note.slice(0, 300) };
      await tx`insert into core.notifications (user_id, shop_id, kind, title, body, link)
               select m.user_id, m.shop_id, 'system', ${bell.title}, ${bell.body}, '/partner/#/guides' from shop.shop_members m join core.users u on u.id = m.user_id
               where m.shop_id = ${t.shopId} and m.role in ('owner', 'manager') and m.archived_at is null and u.archived_at is null`;
      return c.json({ tip: after });
    });
  });
}
