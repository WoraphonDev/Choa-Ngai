/* บริการของร้าน (S9, in ข้อมูลร้าน) and การแจ้งเตือน (S10), 0060.
     GET  /partner/services        the catalog's services, the ones this shop ticked with their notes, and the add-ons that
                                   decide whether a "free …" service shows (the customer site shows it only while that add-on is free)
     PUT  /partner/services        the whole list { items: [{ code, note }] } (owner or manager)
     GET  /partner/notify          the signed-in person's settings, event by event, with how often each happened in 30 days
     PUT  /partner/notify          their own settings { prefs: [{ event, email, bell }] } (anyone on the team, for themselves)
     POST /partner/notify/test     a test email to themselves
   What a setting does: shop.notify_wants (0060) decides for the bell (shop.notify_team) and the emails (shop.mail_to). */
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, parse } from '../lib/http.js';
import { mirrorToRules } from './partner-rules.js';

/* the events in the order the page lists them (shop.notify_prefs.event) */
export const EVENTS = ['booking_new', 'booking_cancelled', 'booking_dates', 'booking_addons', 'booking_extension', 'overbooking', 'tax_invoice', 'return_overdue', 'tour_booked', 'tour_cancelled',
  'message', 'review', 'question', 'bike_papers', 'change_result', 'team_notice'];
const REQUIRED = ['overbooking', 'team_notice'];          // the owner and managers cannot turn these off: the shop has to act in time
const OWNERS_ONLY = ['change_result'];                    // only the owner gets it at all (server/admin/app.js)
const LEADS_ONLY = ['tax_invoice'];                       // the owner and managers issue them; staff cannot open the page
const OWNER_MAIL = ['team_notice'];                       // everyone sees it in the bell; the email goes to the owner
const BY_MAIL = ['message', 'review', 'question'];        // no email until someone turns it on
const lead = (role) => role === 'owner' || role === 'manager';
/** the setting when someone has not chosen (as shop.notify_wants) */
export const defaultWants = (role, event, channel) => channel === 'bell' || (lead(role) && !BY_MAIL.includes(event));

/** the rows the page shows to someone with this role, and what they may change */
export function rowsFor(role, mine) {
  return EVENTS.filter((e) => (role === 'owner' || !OWNERS_ONLY.includes(e)) && (lead(role) || !LEADS_ONLY.includes(e))).map((event) => {
    const lockBell = REQUIRED.includes(event) && (lead(role) || event === 'team_notice');
    const lockEmail = OWNER_MAIL.includes(event) && role !== 'owner' ? 'owner_only' : REQUIRED.includes(event) && lead(role) ? 'required' : null;
    const own = mine.get(event);
    return {
      event,
      email: lockEmail === 'owner_only' ? false : lockEmail === 'required' ? true : own ? own.email : defaultWants(role, event, 'email'),
      bell: lockBell ? true : own ? own.bell : defaultWants(role, event, 'bell'),
      lockEmail, lockBell: lockBell ? 'required' : null,
    };
  });
}

const ServicesIn = z.object({
  items: z.array(z.object({ code: z.string().trim().min(1).max(30), note: z.string().trim().max(80).nullish().transform((x) => x || null) })).max(40),
});
const NotifyIn = z.object({ prefs: z.array(z.object({ event: z.enum(EVENTS), email: z.boolean(), bell: z.boolean() })).min(1).max(EVENTS.length) });
const FREE_ADDON = ['delivery', 'helmet2', 'rain', 'holder'];   // "free …" services the customer site shows only while the add-on of that code is free

export function servicesRoutes(r, { asShop, audit, manager }) {
  const servicesOf = async (tx, sid) => {
    const catalog = await tx`select code, name_th, name_en, icon, is_popular_filter as popular from catalog.facilities where archived_at is null order by created_at, code`;
    const chosen = await tx`select f.code, sf.note from shop.shop_facilities sf join catalog.facilities f on f.id = sf.facility_id
                            where sf.shop_id = ${sid} and sf.archived_at is null and f.archived_at is null order by f.code`;
    const addons = await tx`select code, name_th, price, is_active as active from shop.addons where shop_id = ${sid} and archived_at is null and code = any(${FREE_ADDON})`;
    const [{ role }] = await tx`select app.shop_role() as role`;
    return { catalog, chosen, addons, canEdit: lead(role) };
  };

  r.get('/services', (c) => asShop(c, async (tx) => c.json(await servicesOf(tx, c.get('shopId')))));

  r.put('/services', async (c) => {
    const v = parse(ServicesIn, await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);
      const sid = c.get('shopId');
      const codes = [...new Set(v.items.map((i) => i.code))];
      if (codes.length !== v.items.length) fail(422, 'duplicate_service');
      const known = await tx`select id, code from catalog.facilities where archived_at is null and code = any(${codes})`;
      if (known.length !== codes.length) fail(422, 'unknown_service');
      const before = await tx`select f.code, sf.note from shop.shop_facilities sf join catalog.facilities f on f.id = sf.facility_id where sf.shop_id = ${sid} and sf.archived_at is null order by f.code`;
      const idOf = new Map(known.map((k) => [k.code, k.id]));
      await tx`update shop.shop_facilities set archived_at = now(), updated_by = app.user_id()
               where shop_id = ${sid} and archived_at is null and not (facility_id = any(${known.map((k) => k.id)}::uuid[]))`;
      for (const i of v.items) {
        await tx`insert into shop.shop_facilities (shop_id, facility_id, note) values (${sid}, ${idOf.get(i.code)}, ${i.note})
                 on conflict (shop_id, facility_id) do update set archived_at = null, note = excluded.note, updated_by = app.user_id()
                 where shop_facilities.archived_at is not null or shop_facilities.note is distinct from excluded.note`;
      }
      const after = v.items.map((i) => ({ code: i.code, note: i.note })).sort((a, b) => a.code.localeCompare(b.code));
      await mirrorToRules(tx, sid, codes);   // card and English are also in the shop's rules (0064)
      await audit(tx, c, 'shop.services', 'shop.shops', sid, { services: before }, { services: after });
      return c.json(await servicesOf(tx, sid));
    });
  });

  const notifyOf = async (tx, sid) => {
    const [me] = await tx`select u.email::text as email, app.shop_role() as role from core.users u where u.id = app.user_id()`;
    const mine = new Map((await tx`select event, email, bell from shop.notify_prefs where shop_id = ${sid} and user_id = app.user_id() and archived_at is null`).map((p) => [p.event, p]));
    const counts = Object.fromEntries((await tx`select event, n from shop.notify_counts(${sid})`).map((x) => [x.event, Number(x.n)]));
    const [shop] = await tx`select email::text as email, language from shop.shops where id = ${sid}`;
    return {
      rows: rowsFor(me.role, mine), counts, me: { email: me.email, role: me.role },
      shopEmail: shop.email, shopEmailIsMine: !!shop.email && !!me.email && shop.email.toLowerCase() === me.email.toLowerCase(),
      language: shop.language === 'en' ? 'en' : 'th', canSetLanguage: lead(me.role),
    };
  };

  r.get('/notify', (c) => asShop(c, async (tx) => c.json(await notifyOf(tx, c.get('shopId')))));

  r.put('/notify', async (c) => {
    const v = parse(NotifyIn, await body(c));
    return asShop(c, async (tx) => {
      const sid = c.get('shopId');
      const [{ role }] = await tx`select app.shop_role() as role`;
      const allowed = new Map(rowsFor(role, new Map()).map((x) => [x.event, x]));
      const before = await notifyOf(tx, sid);
      for (const p of v.prefs) {
        const row = allowed.get(p.event);
        if (!row) continue;                                           // not theirs to set (only the owner gets it)
        const email = row.lockEmail === 'required' ? true : row.lockEmail === 'owner_only' ? false : p.email;
        const bell = row.lockBell ? true : p.bell;
        await tx`insert into shop.notify_prefs (shop_id, user_id, event, email, bell) values (${sid}, app.user_id(), ${p.event}, ${email}, ${bell})
                 on conflict (shop_id, user_id, event) do update set email = excluded.email, bell = excluded.bell, updated_by = app.user_id()
                 where notify_prefs.email is distinct from excluded.email or notify_prefs.bell is distinct from excluded.bell`;
      }
      const after = await notifyOf(tx, sid);
      const changed = after.rows.filter((x) => { const b = before.rows.find((y) => y.event === x.event); return b && (b.email !== x.email || b.bell !== x.bell); });
      if (changed.length) {
        await audit(tx, c, 'shop.notify_prefs', 'shop.notify_prefs', c.get('userId'),
          Object.fromEntries(changed.map((x) => [x.event, (({ email, bell }) => ({ email, bell }))(before.rows.find((y) => y.event === x.event))])),
          Object.fromEntries(changed.map((x) => [x.event, { email: x.email, bell: x.bell }])));
      }
      return c.json(after);
    });
  });

  r.post('/notify/test', (c) => asShop(c, async (tx) => {
    const sid = c.get('shopId');
    const [me] = await tx`select email::text as email from core.users where id = app.user_id()`;
    if (!me?.email) fail(409, 'no_email');
    const [s] = await tx`select name_th, name_en, language from shop.shops where id = ${sid}`;
    const en = s.language === 'en';
    await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload)
             values ('email.shop_bell', 'shop.shops', ${sid}, ${tx.json({ to: me.email.toLowerCase(), lang: en ? 'en' : 'th', shop: (en && s.nameEn) || s.nameTh, test: true })})`;
    return c.json({ to: me.email });
  }));
}
