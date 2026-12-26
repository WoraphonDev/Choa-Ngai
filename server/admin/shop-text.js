/* หลังบ้าน › ข้อความที่มีช่องทางติดต่อ (KickRent spec 3.6): shops whose public text still has a phone, LINE, email or link from
   before the check (lib/shop-text.js). Travellers see it hidden already; the shop should take it out.
     GET  /shop-text             { shops: [{ id, slug, nameTh, city, status, fields: [{ field, count, kinds }], owners, toldAt }], checked }
     POST /shop-text/:id/tell    an email and a bell to that shop's owners, naming the fields; in the history
   Which fields, never the number found. Nothing is sent by itself: the team presses for one shop at a time. */
import { inShopsLanguage } from '../lib/shop-lang.js';
import { fail } from '../lib/errors.js';
import { parse, uuid } from '../lib/http.js';
import { hideContacts, scanShops } from '../lib/shop-text.js';
import { shopTextName } from '../../src/data/shop-text.js';

const ACTION = 'shop.contact_text_told';

export function mountShopTextCheck(r, { db, as, audit, tell, ownersOf, shopLang, onQueued = () => {} }) {
  r.get('/shop-text', (c) => as(db, c, async (tx) => {
    const found = await scanShops(tx), ids = [...found.keys()];
    const shops = ids.length ? await tx`
      select s.id, s.slug, s.name_th, ci.name_th as city, s.status,
             (select count(*)::int from shop.shop_members m join core.users u on u.id = m.user_id where m.shop_id = s.id and m.role = 'owner' and m.archived_at is null and u.archived_at is null) as owners,
             (select max(a.created_at) from sys.audit_log a where a.shop_id = s.id and a.action = ${ACTION}) as told_at
      from shop.shops s join catalog.cities ci on ci.id = s.city_id where s.id = any(${ids}::uuid[]) order by s.status = 'active' desc, s.name_th` : [];
    const [{ checked }] = await tx`select count(*)::int as checked from shop.shops where archived_at is null and status <> 'closed'`;
    return c.json({ shops: shops.map((s) => ({ ...s, nameTh: hideContacts(s.nameTh), fields: found.get(s.id) })), checked });
  }));

  r.post('/shop-text/:id/tell', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const res = await as(db, c, async (tx) => {
      const [s] = await tx`select id, name_th, name_en, language from shop.shops where id = ${id} and archived_at is null for update`;
      if (!s) fail(404, 'not_found');
      const fields = (await scanShops(tx, id)).get(id);
      if (!fields) fail(409, 'nothing_to_fix');
      const owners = await ownersOf(tx, id);
      if (!owners.length) fail(409, 'no_owner');
      const names = (lang) => fields.map((f) => shopTextName(f.field, lang)), en = s.language === 'en';
      for (const o of owners) {
        await tell(tx, o.userId, 'email.shop_contact_text', { ...shopLang(s), fields: names(en ? 'en' : 'th') },
          { ...inShopsLanguage(s, { th: (n) => ({ title: `ข้อความของ ${n} มีช่องทางติดต่อ`, body: `แก้ช่อง: ${names('th').join(', ')} · ลูกค้าไม่เห็นส่วนนั้นแล้ว`.slice(0, 1000) }),
            en: (n) => ({ title: `Contact details in the texts of ${n}`, body: `Please edit: ${names('en').join(', ')} · Customers no longer see those parts`.slice(0, 1000) }) }), link: '/partner/#/details', shopId: id });
      }
      await audit(tx, c, { shopId: id, action: ACTION, entityType: 'shop.shops', entityId: id, after: { fields: fields.map((f) => f.field), owners: owners.length } });
      return c.json({ told: owners.length, toldAt: new Date().toISOString() });
    });
    onQueued();
    return res;
  });
}
