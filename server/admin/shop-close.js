/* หลังบ้าน › หน้าร้าน › ปิดร้านถาวร (0059, docs/CONTENT-AUDIT.md A10 B, mockup output/design/close-shop-audit-search). Admins only.
     POST   /shops/:id/close    { mode: now|wind_down, reason, detail?, notify }
            now:       every booking still waiting for pick-up is cancelled as the team (no fee: the shop is going away;
                       what was paid online goes back on คืนเงินและโอนให้ร้าน, as for any cancellation), then the shop is
                       'closed'. Refused while a bike is out (bikes_out) or a booking is being paid for (paying).
            wind_down: the shop is 'closing': no new bookings, out of search, the bookings it has go ahead, and it closes
                       by itself once the last one is over (lib/shop-closing.js closeShops). With none left it closes now.
     DELETE /shops/:id/close    { reason }  a closing shop goes back to 'active'
     POST   /shops/:id/reopen   { reason }  a closed shop opens again ('active')
   Each one: sys.audit_log, the owners by email (unless notify is off) and the shop team's bell. */
import { z } from 'zod';
import { inShopsLanguage } from '../lib/shop-lang.js';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { bookingDetail } from '../routes/customer.js';
import { cancelAsTeam } from './booking-actions.js';
import { liveOf, tellShop } from '../lib/shop-closing.js';
import { mustChoose, nameNow } from '../lib/choices.js';

const why = z.string().trim().min(5).max(300);
const CloseIn = z.object({
  mode: z.enum(['now', 'wind_down']), reason: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/), detail: z.string().trim().max(400).optional(),
  notify: z.boolean().default(true),
}).refine((x) => x.reason !== 'other' || (x.detail && x.detail.length >= 5), { message: 'detail', path: ['detail'] });

export function mountShopClose(r, { db, as, audit, adminOnly, onQueued = () => {} }) {
  const lockedShop = async (tx, c) => {
    const id = parse(uuid, c.req.param('id'));
    const [s] = await tx`select id, name_th, status, closes_on::text, close_reason from shop.shops where id = ${id} and archived_at is null for update`;
    if (!s) fail(404, 'not_found');
    return s;
  };
  const shopOut = (tx, id) => tx`select id, status, closing_since, closes_on::text, closed_at, close_reason from shop.shops where id = ${id}`.then(([x]) => x);

  r.post('/shops/:id/close', async (c) => {
    adminOnly(c);
    const input = parse(CloseIn, await body(c));
    const res = await as(db, c, async (tx) => {
      const s = await lockedShop(tx, c);
      if (!['active', 'suspended'].includes(s.status)) fail(409, 'not_closable', { status: s.status });
      await mustChoose(tx, 'close_reason', input.reason);   // catalog.choices 'close_reason' (0062)
      const reason = `${nameNow('close_reason', input.reason)}${input.detail ? ` · ${input.detail}` : ''}`;
      const l = await liveOf(tx, s.id);
      let cancelled = 0;
      if (input.mode === 'now' || !l.live) {
        if (l.out) fail(409, 'bikes_out', { count: l.out });
        if (l.paying) fail(409, 'paying', { count: l.paying });
        const ids = await tx`select id from booking.bookings where shop_id = ${s.id} and status = 'confirmed' and rental_id is null order by pick_at for update`;
        for (const { id } of ids) {
          const b = await bookingDetail(tx, tx`b.id = ${id}`);
          await cancelAsTeam(tx, c, audit, b, { who: 'team', reason: 'shop_closed', detail: nameNow('close_reason', input.reason), fee: 'waive',
            waiveReason: 'ร้านปิดถาวร ลูกค้าไม่ต้องจ่ายค่ายกเลิก', notifyGuest: true, notifyShop: false });
          cancelled++;
        }
        await tx`update shop.shops set status = 'closed', closed_at = now(), closing_since = null, closes_on = null, close_reason = ${reason}, close_reminded_on = null
                 where id = ${s.id}`;
        await audit(tx, c, { shopId: s.id, action: 'shop.close', entityType: 'shop.shops', entityId: s.id, before: { status: s.status },
          after: { status: 'closed', cancelled, notified: input.notify, reasonCode: input.reason }, why: reason, risky: true });
        if (input.notify) await tellShop(tx, s.id, { kind: 'closed', note: reason }, { th: (n) => ({ title: `${n} ปิดแล้ว`, body: reason }), en: (n) => ({ title: `${n} is closed`, body: reason }) });
      } else {
        const today = (await tx`select (now() at time zone 'Asia/Bangkok')::date::text as d`)[0].d;
        const closesOn = l.lastReturn > today ? l.lastReturn : today;
        await tx`update shop.shops set status = 'closing', closing_since = now(), closes_on = ${closesOn}, close_reason = ${reason}, close_reminded_on = null
                 where id = ${s.id}`;
        await audit(tx, c, { shopId: s.id, action: 'shop.closing', entityType: 'shop.shops', entityId: s.id, before: { status: s.status },
          after: { status: 'closing', closesOn, bookings: l.live, notified: input.notify, reasonCode: input.reason }, why: reason, risky: true });
        if (input.notify) await tellShop(tx, s.id, { kind: 'closing', closesOn, bookings: l.live, note: reason },
          { th: (n) => ({ title: `${n} หยุดรับจองใหม่แล้ว`, body: `การจองที่มีอยู่ ${l.live} รายการเดินต่อ ร้านปิดหลังคืนรถคันสุดท้าย · ${reason}` }),
            en: (n) => ({ title: `${n} takes no new bookings`, body: `${l.live === 1 ? '1 booking goes' : `${l.live} bookings go`} ahead. The shop closes once the last bike is back · ${reason}` }) });
      }
      return c.json({ shop: await shopOut(tx, s.id), cancelled });
    });
    onQueued();
    return res;
  });

  /* a closing shop stays open after all: back to taking bookings */
  r.delete('/shops/:id/close', async (c) => {
    adminOnly(c);
    const input = parse(z.object({ reason: why }), await body(c));
    const res = await as(db, c, async (tx) => {
      const s = await lockedShop(tx, c);
      if (s.status !== 'closing') fail(409, 'not_closing', { status: s.status });
      await tx`update shop.shops set status = 'active', closing_since = null, closes_on = null, close_reason = null, close_reminded_on = null where id = ${s.id}`;
      await audit(tx, c, { shopId: s.id, action: 'shop.closing_cancel', entityType: 'shop.shops', entityId: s.id,
        before: { status: 'closing', closesOn: s.closesOn }, after: { status: 'active' }, why: input.reason, risky: true });
      await tellShopOpen(tx, s);
      return c.json({ shop: await shopOut(tx, s.id) });
    });
    onQueued();
    return res;
  });

  r.post('/shops/:id/reopen', async (c) => {
    adminOnly(c);
    const input = parse(z.object({ reason: why }), await body(c));
    const res = await as(db, c, async (tx) => {
      const s = await lockedShop(tx, c);
      if (s.status !== 'closed') fail(409, 'not_closed', { status: s.status });
      await tx`update shop.shops set status = 'active', closed_at = null, close_reason = null where id = ${s.id}`;
      await audit(tx, c, { shopId: s.id, action: 'shop.reopen', entityType: 'shop.shops', entityId: s.id,
        before: { status: 'closed', reason: s.closeReason }, after: { status: 'active' }, why: input.reason, risky: true });
      await tellShopOpen(tx, s);
      return c.json({ shop: await shopOut(tx, s.id) });
    });
    onQueued();
    return res;
  });

  /* "open again": the same email as after a suspension, and the bell */
  const tellShopOpen = async (tx, s) => {
    const [x] = await tx`select name_th, name_en, language from shop.shops where id = ${s.id}`;
    const en = x.language === 'en';
    const to = await tx`select u.email from shop.shop_members m join core.users u on u.id = m.user_id
                        where m.shop_id = ${s.id} and m.role = 'owner' and m.archived_at is null and u.email is not null and u.archived_at is null`;
    for (const { email } of to) {
      await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.shop_reinstated', 'shop.shops', ${s.id},
        ${tx.json({ to: email, ...(en ? { lang: 'en' } : {}), shopName: (en && x.nameEn) || x.nameTh })})`;
    }
    const [title, line] = inShopsLanguage(x, { th: (n) => [`${n} เปิดรับจองอีกครั้งแล้ว`, 'ร้านกลับมาอยู่ในผลค้นหาและรับจองได้ตามปกติ'], en: (n) => [`${n} is open again`, 'Your shop is back in search and takes bookings as before'] });
    await tx`select shop.notify_team(${s.id}, 'system', ${title}, ${line}, '/partner/#/overview', false)`;
  };
}
