/* ปิดร้านถาวร (0059, docs/CONTENT-AUDIT.md A10 B): what the back office and the timed jobs share.
   A closing shop (status 'closing') takes no new bookings and is in no search (everything travellers see needs
   status 'active'); the bookings it has go ahead. closeShops, run by server/reminders.js every few minutes, moves the
   shop on: closes_on follows the last booking still to finish, the owners hear shop_closing.notice_days (7) days before, and once no booking is
   left the shop is 'closed'. */
import { settingsOf } from './settings.js';
import { inShopsLanguage } from './shop-lang.js';

/** bookings that keep a shop open while it is closing: being paid for, waiting for pick-up, or out on the road */
export const LIVE = ['awaiting_payment', 'confirmed', 'picked_up'];

/* why a shop closes: catalog.choices 'close_reason' (0062, หลังบ้าน › รายการตัวเลือก) */

/** the bookings of a shop that are not over yet: how many, how many bikes are out, and the day the last comes back */
export const liveOf = async (tx, shopId) => (await tx`
  select count(*)::int as live,
         count(*) filter (where status = 'confirmed')::int as upcoming,
         count(*) filter (where status = 'picked_up')::int as out,
         count(*) filter (where status = 'awaiting_payment')::int as paying,
         max((return_at at time zone 'Asia/Bangkok')::date)::text as last_return
  from booking.bookings where shop_id = ${shopId} and rental_id is null and status = any(${LIVE})`)[0];

/** an email to each owner of the shop (in the shop's language) and a line in the bell of its whole team */
/** words: the bell in both languages (lib/shop-lang.js), { th: (name) => ({ title, body }), en: … }, or null for none */
export async function tellShop(tx, shopId, payload, words) {
  const [s] = await tx`select name_th, name_en, language from shop.shops where id = ${shopId}`;
  const en = s.language === 'en';
  const to = await tx`select distinct lower(u.email::text) as email from shop.shop_members m join core.users u on u.id = m.user_id
                      where m.shop_id = ${shopId} and m.role = 'owner' and m.archived_at is null and u.email is not null and u.archived_at is null`;
  for (const { email } of to) {
    await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.shop_closing', 'shop.shops', ${shopId},
      ${tx.json({ to: email, ...(en ? { lang: 'en' } : {}), shopName: (en && s.nameEn) || s.nameTh, ...payload })})`;
  }
  const bell = words && inShopsLanguage(s, words);
  if (bell) await tx`select shop.notify_team(${shopId}, 'system', ${bell.title}, ${bell.body}, '/partner/#/overview', false)`;
  return to.length;
}

/** one pass over the closing shops (worker connection) → how many emails were queued */
export async function closeShops(tx, st = null) {
  const notice = (st || await settingsOf(tx))['shop_closing.notice_days'];   // ค่าตั้งค่ากลาง › เกณฑ์หลังบ้าน (0061)
  const shops = await tx`select id, name_th, closes_on::text, close_reason, close_reminded_on from shop.shops
                         where status = 'closing' and archived_at is null order by id for update skip locked`;
  let n = 0;
  const today = (await tx`select (now() at time zone 'Asia/Bangkok')::date::text as d`)[0].d;
  for (const s of shops) {
    const l = await liveOf(tx, s.id);
    if (!l.live) {
      await tx`update shop.shops set status = 'closed', closed_at = now() where id = ${s.id}`;
      await tx`insert into sys.audit_log (shop_id, action, entity_type, entity_id, risk, before, after, reason, program_name)
               values (${s.id}, 'shop.close', 'shop.shops', ${s.id}, 'risky', ${tx.json({ status: 'closing', closesOn: s.closesOn })},
                       ${tx.json({ status: 'closed', by: 'last_booking_over' })}, ${s.closeReason}, 'worker:shops')`;
      n += await tellShop(tx, s.id, { kind: 'closed', note: s.closeReason }, { th: (x) => ({ title: `${x} ปิดแล้ว`, body: 'การจองสุดท้ายจบแล้ว ร้านปิดตามที่ทีมงานแจ้งไว้' }),
        en: (x) => ({ title: `${x} is closed`, body: 'The last booking is over. The shop closed as our team told you' }) });
      continue;
    }
    const closesOn = l.lastReturn && l.lastReturn > today ? l.lastReturn : today;
    if (closesOn !== s.closesOn) await tx`update shop.shops set closes_on = ${closesOn} where id = ${s.id}`;
    const days = (Date.parse(closesOn) - Date.parse(today)) / 864e5;
    if (days <= notice && !s.closeRemindedOn) {
      await tx`update shop.shops set close_reminded_on = ${today} where id = ${s.id}`;
      n += await tellShop(tx, s.id, { kind: 'reminder', closesOn }, null);
    }
  }
  return n;
}
