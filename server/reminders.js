/* Timed emails: the day before pick-up (with trip ideas at the destination, 0024, and add-ons still to add, 0025), the day of return, a review request a
   day after the bikes came back, and the day before a trip (tour.bookings).
   Every few minutes each rule claims the bookings that are due and not yet done (a column on the booking marks it done,
   in the same transaction as the email, so each goes once even with several API copies running: rows are claimed with
   SKIP LOCKED). A traveller who turned these emails off (บัญชีของฉัน › อีเมลแจ้งเตือน) is marked done without an email.
   Runs on the worker connection: it reads every shop's bookings, which no single user may.
   The same pass also clears the papers shops sent with their applications once they are not needed (given storage):
   files the applicant took out, and every file 90 days after the team decided (lib/documents.js purgeDocuments).
   And it tells shops 30 days ahead when a bike's insurance or road tax runs out (bikePaperReminders, 0054), and closes a
   closing shop once its last booking is over (lib/shop-closing.js closeShops, 0059).
   A shop that has not marked a bike as back a day after its return time is told once (lib/late-return.js, 0087). */
import { bookingDetail, mailOf } from './routes/customer.js';
import { purgeDocuments } from './lib/documents.js';
import { clearOldRequests } from './lib/tax-invoice.js';
import { clearOldKeys } from './lib/request-key.js';
import { closeShops } from './lib/shop-closing.js';
import { badgePass } from './lib/shop-badge.js';
import { lateReturnReminders } from './lib/late-return.js';
import { walkInReminders } from './lib/walk-ins.js';
import { settingsOf } from './lib/settings.js';
import { topUpCalendar } from './lib/calendar.js';
import { dayWord, when } from './lib/notify.js';
import { shownName } from './lib/shop-text.js';
import { extendOpen } from './lib/extension.js';
import { teamBell } from './lib/shop-bell.js';
import { inShopsLanguage } from './lib/shop-lang.js';

/* the bell's day: sent from hours.pickup before to 2 hours before, so it may be today (or, set longer, neither) */
const dayOf = (at, en) => ({ day: dayWord(at, en), at: when(at, en) });

export const RULES = [
  { key: 'pickup', done: 'reminded_pickup_at', event: 'email.booking_reminder_pickup', pref: 'email_reminders',
    /* how far ahead and after: หลังบ้าน › ค่าตั้งค่ากลาง › อีเมลเตือน (sys.settings reminder.*, 0061) */
    due: (tx, st) => tx`b.status = 'confirmed' and b.pick_at > now() + interval '2 hours' and b.pick_at <= now() + make_interval(hours => ${st['reminder.pickup_hours']})
                    and b.created_at < now() - interval '2 hours'
                    and not (b.pms_status = 'conflict' and b.overbooking_escalated_at is not null)`,   // just booked: the confirmation says it all · the shop has no bike: nothing to come for
    bell: (b) => {
      const en = b.customerLanguage === 'en', { day, at } = dayOf(b.pickAt, en), shop = shownName(b, en);
      return en ? { title: `Pick up at ${shop}${day ? ` ${day}` : ''}`, body: `${at} · Bring your ID card or passport, licence and PIN` }
        : { title: `${day}รับรถที่ ${shop}`, body: `${at} · นำบัตรประชาชนหรือพาสปอร์ต ใบขับขี่ และ PIN ไปด้วย` };
    } },
  { key: 'return', done: 'reminded_return_at', event: 'email.booking_reminder_return', pref: 'email_reminders',
    due: (tx, st) => tx`b.status = 'picked_up' and b.return_at > now() + interval '1 hour' and b.return_at <= now() + make_interval(hours => ${st['reminder.return_hours']})` },
  { key: 'review', done: 'review_asked_at', event: 'email.review_request', pref: 'email_review_requests',
    due: (tx, st) => tx`b.status = 'returned' and b.returned_at <= now() - make_interval(hours => ${st['reminder.review_after_hours']}) and b.returned_at > now() - interval '7 days'
                    and not exists (select 1 from booking.reviews r where r.booking_id = b.id)` },
];

/** up to 3 trips at the destination of a bike booking for its pickup reminder (0024): the shop's own first, none the
    traveller already booked, none at all when they turned trip ideas off (บัญชีของฉัน › อีเมลแจ้งเตือน) */
async function tripIdeas(tx, b) {
  const [u] = await tx`select email_trip_ideas from core.users where id = ${b.customerId}`;
  if (!u?.emailTripIdeas) return [];
  const en = b.customerLanguage === 'en';
  const rows = await tx`
    select t.slug, ci.code as city, t.title_th, t.title_en, t.adult_price, t.pricing, s.name_th, s.name_en
    from tour.trips t join shop.shops s on s.id = t.shop_id join catalog.cities ci on ci.id = t.city_id
    where t.city_id = (select city_id from shop.shops where id = ${b.shopId}) and t.status = 'published' and t.archived_at is null and s.status = 'active'
      and not exists (select 1 from tour.bookings x where x.trip_id = t.id and x.customer_id = ${b.customerId} and x.status = 'confirmed')
    order by (t.shop_id = ${b.shopId}) desc, t.verified_at, t.slug limit 3`;
  return rows.map((t) => ({ title: (en && t.titleEn) || t.titleTh, shop: (en && t.nameEn) || t.nameTh, price: Number(t.adultPrice), pricing: t.pricing, url: `/#/tours/${t.city}/${t.slug}` }));
}

/** add-ons the traveller could still add, for the pickup reminder (0025): the shop's active ones not in the booking, the
    paid ones first, up to 3. Same switch as the trip ideas (บัญชีของฉัน › อีเมลแจ้งเตือน › แนะนำทริปและบริการเสริม). */
async function addonIdeas(tx, b) {
  const [u] = await tx`select email_trip_ideas from core.users where id = ${b.customerId}`;
  if (!u?.emailTripIdeas) return [];
  const en = b.customerLanguage === 'en', have = b.addons.map((a) => a.code).filter(Boolean);
  const rows = await tx`select code, name_th, name_en, price, charge_per from shop.addons
    where shop_id = ${b.shopId} and is_active and archived_at is null and not (code = any(${have}::text[]))
    order by (price > 0) desc, code limit 3`;
  return rows.map((a) => ({ name: (en && a.nameEn) || a.nameTh, price: Number(a.price), per: a.chargePer === 'day' ? 'day' : 'once' }));
}

/** the day before a trip: a bell and (email_reminders) an email, once per booking (reminded_at) */
async function tourReminders(tx, batch, st) {
  const due = await tx`
    select b.id from tour.bookings b where b.status = 'confirmed' and b.reminded_at is null
      and b.start_at > now() + interval '2 hours' and b.start_at <= now() + make_interval(hours => ${st['reminder.pickup_hours']}) and b.created_at < now() - interval '2 hours'
    order by b.id limit ${batch} for update of b skip locked`;
  let n = 0;
  for (const { id } of due) {
    await tx`update tour.bookings set reminded_at = now() where id = ${id}`;
    const [b] = await tx`
      select b.*, t.title_th, t.title_en, t.pricing, t.meeting_point_th, t.meeting_point_en, s.name_th as shop_th, s.name_en as shop_en, s.phone as shop_phone,
             to_char(d.start_time, 'HH24:MI') as start, to_char(d.end_time, 'HH24:MI') as end_time, d.label_th, d.label_en, u.language, u.email_reminders, u.archived_at as gone
      from tour.bookings b join tour.trips t on t.id = b.trip_id join tour.departures d on d.id = b.departure_id
      join shop.shops s on s.id = b.shop_id join core.users u on u.id = b.customer_id where b.id = ${id}`;
    if (b.gone) continue;
    const en = b.language === 'en', { day, at } = dayOf(b.startAt, en);
    await tx`insert into core.notifications (user_id, kind, title, body, link)
             values (${b.customerId}, 'booking', ${en ? `Your trip${day ? ` ${day}` : ''}: ${b.titleEn || b.titleTh}` : `${day}ไปทริป: ${b.titleTh}`},
                     ${`${at} · ${(en && b.meetingPointEn) || b.meetingPointTh}`}, ${`#/tours/booking/${b.refNo}`})`;
    if (!b.emailReminders) continue;
    await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.tour_reminder', 'tour.bookings', ${id}, ${tx.json({
      lang: en ? 'en' : 'th', to: b.email, ref: b.refNo, name: b.firstName, title: (en && b.titleEn) || b.titleTh, shop: { name: (en && b.shopEn) || b.shopTh, phone: b.shopPhone },
      startAt: b.startAt, start: b.start, end: b.endTime, label: (en ? b.labelEn : b.labelTh) || null, meeting: (en && b.meetingPointEn) || b.meetingPointTh,
      pickupAddress: b.pickupAddress, note: b.note, adults: b.adults, children: b.children, pricing: b.pricing, total: Number(b.totalAmount), freeCancelUntil: b.freeCancelUntil })})`;
    n++;
  }
  return n;
}

/* รถแต่ละคัน (0054): the shop's owner, managers and the shop's own address hear once, 30 days ahead, that a bike's
   compulsory insurance (พ.ร.บ.) or road tax runs out: one email a shop listing its bikes, and one row in the bell, each to those
   who want it that way (การแจ้งเตือน, shop.notify_wants). expiry_reminded_on marks the
   bike told for the date due; when the shop enters a new date the bike can be told again 30 days before that one. Bikes
   already past the date are in it too (once), since they can no longer be handed over. */
export async function bikePaperReminders(tx, batch = 200) {
  const due = await tx`
    select k.id, k.shop_id, k.plate_no, k.plate_province, k.insurance_expires_on::text as insurance, k.tax_expires_on::text as tax, m.name as model
    from shop.bikes k join shop.fleet_lines f on f.id = k.fleet_line_id join catalog.bike_models m on m.id = f.bike_model_id
    join shop.shops s on s.id = k.shop_id
    where k.archived_at is null and s.archived_at is null
      and least(coalesce(k.insurance_expires_on, 'infinity'), coalesce(k.tax_expires_on, 'infinity')) <= (now() at time zone 'Asia/Bangkok')::date + 30
      and (k.expiry_reminded_on is null
           or k.expiry_reminded_on < least(coalesce(k.insurance_expires_on, 'infinity'), coalesce(k.tax_expires_on, 'infinity')) - 30)
    order by k.shop_id, k.plate_no limit ${batch} for update of k skip locked`;
  if (!due.length) return 0;
  await tx`update shop.bikes set expiry_reminded_on = (now() at time zone 'Asia/Bangkok')::date where id = any(${due.map((k) => k.id)}::uuid[])`;
  let n = 0;
  for (const shopId of [...new Set(due.map((k) => k.shopId))]) {
    const [shop] = await tx`select name_th, name_en, language from shop.shops where id = ${shopId}`;
    const to = await tx`select email from shop.mail_to(${shopId}, 'bike_papers')`;   // the shop's address and who wants it (0060)
    const en = shop.language === 'en';
    const bikes = due.filter((k) => k.shopId === shopId).map((k) => ({ plate: `${k.plateNo} ${k.plateProvince}`, model: k.model, insurance: k.insurance, tax: k.tax }));
    const short = bikes.slice(0, 5).map((k) => k.plate).join(', ') + (bikes.length > 5 ? ` +${bikes.length - 5}` : '');
    await teamBell(tx, shopId, 'system', ...inShopsLanguage(shop, { th: [`พ.ร.บ. หรือภาษีรถใกล้หมด ${bikes.length} คัน`, `${short} · ต่ออายุแล้วใส่วันใหม่ที่ รถแต่ละคัน`],
      en: [`Insurance or road tax runs out soon: ${bikes.length} ${bikes.length === 1 ? 'bike' : 'bikes'}`, `${short} · Renew, then enter the new date under Bikes`] }), '/partner/#/fleet?tab=bikes', { event: 'bike_papers' });
    for (const { email } of to) {
      await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.shop_bike_papers', 'shop.shops', ${shopId}, ${tx.json({
        lang: en ? 'en' : 'th', to: email, shop: (en && shop.nameEn) || shop.nameTh, bikes })})`;
      n++;
    }
  }
  return n;
}

/* Sponsored places: a shop whose place was clicked 30 times or more in ten minutes goes into the team's history
   (หลังบ้าน › ประวัติการแก้ไข, risky), once an hour per shop. A click is paid once a day per visitor address and only
   with a token this server gave (lib/ad-token.js), so a burst costs the shop little; the team still wants to see it
   (FIX-05). → how many shops were noted */
export const AD_SPIKE = { clicks: 30, minutes: 10 };
export async function adClickAlerts(tx) {
  const rows = await tx`
    insert into sys.audit_log (shop_id, action, entity_type, entity_id, risk, after, reason, program_name)
    select e.shop_id, 'ads.click_spike', 'shop.shops', e.shop_id::text, 'risky',
           jsonb_build_object('clicks', count(*), 'paid', count(*) filter (where e.cost > 0), 'cost', coalesce(sum(e.cost), 0), 'minutes', ${AD_SPIKE.minutes}::int),
           'คลิกโฆษณาของร้านพุ่งผิดปกติ ตรวจว่าเป็นคนจริงหรือสคริปต์', 'worker:reminders'
      from ads.ad_events e
     where e.kind = 'click' and e.created_at > now() - make_interval(mins => ${AD_SPIKE.minutes}::int)
     group by e.shop_id
    having count(*) >= ${AD_SPIKE.clicks}::int
       and not exists (select 1 from sys.audit_log a where a.action = 'ads.click_spike' and a.entity_id = e.shop_id::text and a.created_at > now() - interval '1 hour')
    returning 1`;
  return rows.length;
}

export function createReminders({ worker, storage = null, log = console, every = 5 * 60_000, batch = 50, onQueued = () => {} }) {
  let timer = null, stopped = false, running = null;

  /** one pass over every rule → how many emails were queued */
  async function runOnce() {
    let queued = 0;
    const st = await worker.begin((tx) => settingsOf(tx)), cutoff = st['booking.addons_cutoff_hours'];
    /** one that fails holds up none of the others, and its turn comes again at the next pass */
    const step = (name, fn) => worker.begin(fn).catch((e) => { log.error?.(`${name}:`, e.message); return 0; });
    for (const rule of RULES) {
      queued += await step(`reminder ${rule.key}`, async (tx) => {
        const due = await tx`
          select b.id from booking.bookings b where b.rental_id is null and ${rule.due(tx, st)}   -- one rental, one reminder: at its first booking, which has the latest return (0100)
            and ${tx(rule.done)} is null
          order by b.id limit ${batch} for update of b skip locked`;
        let n = 0;
        for (const { id } of due) {
          await tx`update booking.bookings set ${tx(rule.done)} = now() where id = ${id}`;
          const b = await bookingDetail(tx, tx`b.id = ${id}`);
          const [u] = await tx`select ${tx(rule.pref)} as wants, archived_at from core.users where id = ${b.customerId}`;
          if (!u || u.archivedAt) continue;
          if (rule.bell) {   // the bell says it either way: it is not an email
            const n2 = rule.bell(b);
            await tx`insert into core.notifications (user_id, kind, title, body, link) values (${b.customerId}, 'booking', ${n2.title}, ${n2.body}, ${`#/trips/${b.refNo}`})`;
          }
          if (!u.wants || !b.guest?.email) continue;
          const [place] = await tx`select address, st_y(location::geometry) as lat, st_x(location::geometry) as lng from shop.shops where id = ${b.shopId}`;
          const trips = rule.key === 'pickup' ? await tripIdeas(tx, b) : [];
          const extras = rule.key === 'pickup' && new Date(b.pickAt) - Date.now() > cutoff * 36e5 ? await addonIdeas(tx, b) : [];   // still in time to add (booking.addons_cutoff_hours)
          await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
                   values (${rule.event}, 'booking.bookings', ${id}, ${tx.json({ ...mailOf(b, place), ...(rule.key === 'return' && { extendOpen: await extendOpen(tx) }), ...(trips.length ? { trips } : {}), ...(extras.length ? { extras, addonsCutoffHours: cutoff } : {}) })})`;
          n++;
        }
        return n;
      });
    }
    queued += await step('trip reminders', (tx) => tourReminders(tx, batch, st));
    queued += await step('bike papers', (tx) => bikePaperReminders(tx));
    queued += await step('closing shops', (tx) => closeShops(tx, st));   // closing shops: the day moves with the last booking, then closed (0059)
    queued += await worker.begin((tx) => lateReturnReminders(tx, batch)).catch((e) => { log.error?.('late returns:', e.message); return 0; });   // the shop forgot to mark a bike as back (0087)
    await worker.begin((tx) => walkInReminders(tx)).catch((e) => log.error?.('walk-ins:', e.message));   // bikes rented at the counter: overdue, or never handed over (0160) · the bell only
    const badges = await badgePass(worker).catch((e) => { log.error?.('badges:', e.message); return {}; });   // ป้ายร้านแนะนำ (0102): its emails go out with the rest
    queued += (badges.given || 0) + (badges.warned || 0) + (badges.ended || 0);
    await worker.begin((tx) => topUpCalendar(tx)).catch((e) => log.error?.('calendar:', e.message));   // every bike bookable CALENDAR_DAYS ahead (FIX-02)
    await worker.begin((tx) => adClickAlerts(tx)).catch((e) => log.error?.('ad clicks:', e.message));   // a burst of clicks on a sponsored place (FIX-05)
    await worker.begin((tx) => clearOldRequests(tx)).catch((e) => log.error?.('tax invoices:', e.message));   // buyers' details nobody issued a document for (0082)
    await worker.begin((tx) => clearOldKeys(tx)).catch((e) => log.error?.('request keys:', e.message));   // keys of bookings sent long ago (0089)
    await worker.begin((tx) => tx`delete from sys.rate_counters where expires_at < now()`).catch((e) => log.error?.('rate counters:', e.message));   // how often a network asked: gone when its window is over (0136)
    if (queued) onQueued();
    if (storage) await purgeDocuments({ worker, storage, log, batch, keepDays: st['legal.document_keep_days'] }).catch((e) => log.error?.('documents:', e.message));
    return queued;
  }

  const loop = async () => {
    running = runOnce().catch((e) => log.error?.('reminders:', e.message)).finally(() => { running = null; });
    await running;
    if (!stopped) timer = setTimeout(loop, every);
  };
  return {
    runOnce,
    start() { stopped = false; timer = setTimeout(loop, 5000); },
    async stop() { stopped = true; clearTimeout(timer); await running; },
  };
}
