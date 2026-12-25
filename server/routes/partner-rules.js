/* กฎและแพ็กเกจของร้าน (เฟส 4, 0064, mockup B in output/design/shop-rules):
     GET  /partner/rules                the shop's rules (shop.shop_rules, defaults while it has no row), its packages
                                        (shop.rate_plans) and whether the non-refundable one can sell now (online payments)
     PUT  /partner/rules                rules and packages in one save { ...rules, plans: { full, nonref, nonrefPct }, rowVersion }
                                        (owner or manager). card / English also tick the matching services (search filters).
     GET  /partner/quick-replies        the inbox's ready answers (msg.quick_replies), in order
     POST /partner/quick-replies        { title, body, auto, keywords } anyone on the team · auto: sent by itself when a traveller's
                                        message has one of the keywords and the shop turned ตอบอัตโนมัติ on (0065)
     PUT  /partner/quick-replies/order  { ids }                        the whole order
     PUT  /partner/quick-replies/:id    { title, body, auto, keywords, rowVersion }
     DELETE /partner/quick-replies/:id  archive
   Every change goes to sys.audit_log. */
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { bookingStripe, shopDestination } from '../lib/booking-online.js';
import { plansClosed, plansOpen } from '../lib/switches.js';

export const RULE_DEFAULTS = { fuelPolicy: 'full', fuelPricePerQuarter: null, kmPerDay: null, mayLeaveProvince: true, minAge: 18, minAgeBigBike: 21,
  lateGraceMinutes: 60, lateFeePerHour: null, lateFullDayHours: null, payMethods: ['cash', 'transfer'], languages: ['th'] };
const PAY = ['cash', 'transfer', 'card', 'wallet'];
const LANGS = ['th', 'en', 'zh', 'ja', 'ko', 'ru', 'fr', 'de'];
const MIRROR = [['card', 'payMethods', 'card'], ['english', 'languages', 'en']];   // a service in shop.shop_facilities ↔ a value of the rules
const PLAN_NAMES = { full: ['ยืดหยุ่น + ประกันเต็มรูปแบบ', 'Flexible + full insurance'], nonref: ['ราคาพิเศษ ไม่คืนเงิน', 'Special price, non-refundable'] };
const PCT = [5, 30];

const money = (max) => z.number().int().min(0).max(max).nullable();
const set = (all) => z.array(z.enum(all)).min(1).max(all.length).transform((a) => all.filter((x) => a.includes(x)));
const RulesIn = z.object({
  fuelPolicy: z.enum(['full', 'same', 'none']),
  fuelPricePerQuarter: money(100000),
  kmPerDay: z.number().int().min(50).max(2000).nullable(),
  mayLeaveProvince: z.boolean(),
  minAge: z.number().int().min(15).max(30),
  minAgeBigBike: z.number().int().min(15).max(30),
  lateGraceMinutes: z.number().int().min(0).max(240),
  lateFeePerHour: money(1000000),
  lateFullDayHours: z.number().int().min(1).max(24).nullable(),
  payMethods: set(PAY),
  languages: set(LANGS),
  plans: z.object({ full: z.boolean(), nonref: z.boolean(), nonrefPct: z.number().min(PCT[0]).max(PCT[1]) }),
  rowVersion: z.number().int().nullable(),
});
/* keywords: lower case, trimmed, no repeats; at least one when it sends itself (422 keywords_needed) */
const ReplyIn = z.object({
  title: z.string().trim().min(1).max(40), body: z.string().trim().min(1).max(1000),
  auto: z.boolean().default(false),
  keywords: z.array(z.string().trim().min(1).max(40)).max(20).default([]).transform((k) => [...new Set(k.map((w) => w.toLowerCase()))]),
});
const ReplyEdit = ReplyIn.extend({ rowVersion: z.number().int() });

const rulesOf = async (tx, sid) => {
  const [x] = await tx`select fuel_policy, fuel_price_per_quarter, km_per_day, may_leave_province, min_age, min_age_big_bike, late_grace_minutes,
                              late_fee_per_hour, late_full_day_hours, pay_methods, languages, row_version
                       from shop.shop_rules where shop_id = ${sid} and archived_at is null`;
  if (!x) return { ...RULE_DEFAULTS, rowVersion: null };
  const n = (v) => (v == null ? null : Number(v));
  return { fuelPolicy: x.fuelPolicy, fuelPricePerQuarter: n(x.fuelPricePerQuarter), kmPerDay: x.kmPerDay, mayLeaveProvince: x.mayLeaveProvince,
    minAge: x.minAge, minAgeBigBike: x.minAgeBigBike, lateGraceMinutes: x.lateGraceMinutes, lateFeePerHour: n(x.lateFeePerHour),
    lateFullDayHours: x.lateFullDayHours, payMethods: x.payMethods, languages: x.languages, rowVersion: x.rowVersion };
};
const plansOf = async (tx, sid) => {
  const rows = await tx`select code, is_active, discount_pct from shop.rate_plans where shop_id = ${sid} and archived_at is null`;
  const closed = plansClosed(), has = (code) => rows.find((p) => p.code === code && !closed.includes(code));   // a closed one reads as off
  return { flex: true, full: !!has('full')?.isActive, nonref: !!has('nonref')?.isActive, nonrefPct: Number(has('nonref')?.discountPct ?? 10) };
};

export function rulesRoutes(r, { asShop, audit, manager, env = process.env }) {
  const pageOf = async (tx, sid) => {
    const [s] = await tx`select slug from shop.shops where id = ${sid}`;
    const [{ role }] = await tx`select app.shop_role() as role`;
    return { rules: await rulesOf(tx, sid), plans: await plansOf(tx, sid), pctRange: PCT, openPlans: plansOpen(),
      online: !!bookingStripe(env) && !!shopDestination(s.slug, env), canEdit: role === 'owner' || role === 'manager' };
  };
  r.get('/rules', (c) => asShop(c, async (tx) => c.json(await pageOf(tx, c.get('shopId')))));

  r.put('/rules', async (c) => {
    const v = parse(RulesIn, await body(c));
    if (v.minAgeBigBike < v.minAge) fail(422, 'age_order');
    if (v.lateFullDayHours != null && v.lateFeePerHour == null) fail(422, 'late_day_needs_hourly');
    return asShop(c, async (tx) => {
      await manager(tx);
      const sid = c.get('shopId'), before = { rules: await rulesOf(tx, sid), plans: await plansOf(tx, sid) };
      if (before.rules.rowVersion !== v.rowVersion) fail(409, 'changed');
      const { plans, rowVersion, ...rules } = v;
      const cols = { shop_id: sid, fuel_policy: rules.fuelPolicy, fuel_price_per_quarter: rules.fuelPricePerQuarter, km_per_day: rules.kmPerDay,
        may_leave_province: rules.mayLeaveProvince, min_age: rules.minAge, min_age_big_bike: rules.minAgeBigBike, late_grace_minutes: rules.lateGraceMinutes,
        late_fee_per_hour: rules.lateFeePerHour, late_full_day_hours: rules.lateFullDayHours, pay_methods: rules.payMethods, languages: rules.languages };
      if (rowVersion == null) await tx`insert into shop.shop_rules ${tx(cols)}`;
      else await tx`update shop.shop_rules set ${tx(cols, Object.keys(cols).filter((k) => k !== 'shop_id'))} where shop_id = ${sid}`;

      /* packages: ยืดหยุ่น always sells; the other two are turned on and off (a first "on" creates the shop's row);
         one closed for every shop (lib/switches.js) cannot be turned on, and its row stays as it is: bookings already made
         on it still read their terms from there, and move to other days on it */
      const [shop] = await tx`select cancel_notice_hours, cancel_fee_days from shop.shops where id = ${sid}`;
      const closed = plansClosed();
      if (closed.some((code) => plans[code])) fail(409, 'plan_closed');
      for (const code of ['full', 'nonref'].filter((x) => !closed.includes(x))) {
        const on = plans[code], [row] = await tx`select id from shop.rate_plans where shop_id = ${sid} and code = ${code} and archived_at is null`;
        const pct = code === 'nonref' ? plans.nonrefPct : 0;
        if (row) await tx`update shop.rate_plans set is_active = ${on}, discount_pct = ${pct} where id = ${row.id}`;
        else if (on) {
          await tx`insert into shop.rate_plans (shop_id, code, name_th, name_en, payment_timing, free_cancel_hours, late_cancel_fee_days, discount_pct, includes_insurance)
                   values (${sid}, ${code}, ${PLAN_NAMES[code][0]}, ${PLAN_NAMES[code][1]}, ${code === 'nonref' ? 'at_booking' : 'at_shop'},
                           ${code === 'nonref' ? null : shop.cancelNoticeHours}, ${code === 'nonref' ? 1 : shop.cancelFeeDays}, ${pct}, ${code === 'full'})`;
        }
      }
      await mirrorToServices(tx, sid, rules);
      const page = await pageOf(tx, sid);
      await audit(tx, c, 'shop.rules', 'shop.shop_rules', sid, before, { rules: page.rules, plans: page.plans });
      return c.json(page);
    });
  });

  /* ---------- quick replies ---------- */
  const repliesOf = async (tx, sid) => (await tx`select id, title, body, is_auto_reply, keywords, row_version from msg.quick_replies
    where shop_id = ${sid} and archived_at is null order by sort_order, created_at`)
    .map((x) => ({ id: x.id, title: x.title, body: x.body, auto: x.isAutoReply, keywords: x.keywords || [], rowVersion: x.rowVersion }));
  const checked = (v) => { if (v.auto && !v.keywords.length) fail(422, 'keywords_needed'); return v; };
  const said = (x) => ({ title: x.title, body: x.body, auto: x.auto ?? x.isAutoReply, keywords: x.keywords || [] });
  const one = async (tx, sid, id) => {
    const [x] = await tx`select id, title, body, is_auto_reply, keywords, row_version from msg.quick_replies where id = ${id} and shop_id = ${sid} and archived_at is null`;
    if (!x) fail(404, 'unknown_reply');
    return x;
  };
  r.get('/quick-replies', (c) => asShop(c, async (tx) => c.json({ replies: await repliesOf(tx, c.get('shopId')) })));
  r.post('/quick-replies', async (c) => {
    const v = checked(parse(ReplyIn, await body(c)));
    return asShop(c, async (tx) => {
      await manager(tx);   // what the shop says to every traveller: the owner's or a manager's (QA LM1)
      const sid = c.get('shopId');
      const [{ n, top }] = await tx`select count(*)::int as n, coalesce(max(sort_order), 0)::int as top from msg.quick_replies where shop_id = ${sid} and archived_at is null`;
      if (n >= 30) fail(409, 'too_many_replies');
      const [x] = await tx`insert into msg.quick_replies (shop_id, title, body, is_auto_reply, keywords, sort_order)
                             values (${sid}, ${v.title}, ${v.body}, ${v.auto}, ${v.keywords.length ? v.keywords : null}, ${top + 1}) returning id`;
      await audit(tx, c, 'reply.create', 'msg.quick_replies', x.id, null, said(v));
      return c.json({ replies: await repliesOf(tx, sid) }, 201);
    });
  });
  r.put('/quick-replies/order', async (c) => {
    const v = parse(z.object({ ids: z.array(uuid).min(1).max(30) }), await body(c));
    return asShop(c, async (tx) => {
      await manager(tx);   // what the shop says to every traveller: the owner's or a manager's (QA LM1)
      const sid = c.get('shopId'), now = await repliesOf(tx, sid);
      if (now.length !== v.ids.length || !now.every((x) => v.ids.includes(x.id))) fail(409, 'changed');
      for (const [i, id] of v.ids.entries()) await tx`update msg.quick_replies set sort_order = ${i + 1} where id = ${id} and shop_id = ${sid}`;
      await audit(tx, c, 'reply.order', 'msg.quick_replies', sid, { ids: now.map((x) => x.id) }, { ids: v.ids });
      return c.json({ replies: await repliesOf(tx, sid) });
    });
  });
  r.put('/quick-replies/:id', async (c) => {
    const id = parse(uuid, c.req.param('id')), v = checked(parse(ReplyEdit, await body(c)));
    return asShop(c, async (tx) => {
      await manager(tx);   // what the shop says to every traveller: the owner's or a manager's (QA LM1)
      const sid = c.get('shopId'), x = await one(tx, sid, id);
      if (x.rowVersion !== v.rowVersion) fail(409, 'changed');
      await tx`update msg.quick_replies set title = ${v.title}, body = ${v.body}, is_auto_reply = ${v.auto}, keywords = ${v.keywords.length ? v.keywords : null} where id = ${id}`;
      await audit(tx, c, 'reply.update', 'msg.quick_replies', id, said(x), said(v));
      return c.json({ replies: await repliesOf(tx, sid) });
    });
  });
  r.delete('/quick-replies/:id', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    return asShop(c, async (tx) => {
      await manager(tx);
      const sid = c.get('shopId'), x = await one(tx, sid, id);
      await tx`update msg.quick_replies set archived_at = now() where id = ${id}`;
      await audit(tx, c, 'reply.archive', 'msg.quick_replies', id, said(x), null);
      return c.json({ replies: await repliesOf(tx, sid) });
    });
  });
}

/** the rules' card and English → the services of the same meaning (search filters read shop.shop_facilities) */
async function mirrorToServices(tx, sid, rules) {
  for (const [code, key, value] of MIRROR) {
    const on = rules[key].includes(value);
    const [f] = await tx`select id from catalog.facilities where code = ${code} and archived_at is null`;
    if (!f) continue;
    if (on) await tx`insert into shop.shop_facilities (shop_id, facility_id) values (${sid}, ${f.id})
                     on conflict (shop_id, facility_id) do update set archived_at = null where shop_facilities.archived_at is not null`;
    else await tx`update shop.shop_facilities set archived_at = now() where shop_id = ${sid} and facility_id = ${f.id} and archived_at is null`;
  }
}

/** a service ticked or unticked in บริการของร้าน → the matching value of the rules (the other way round) */
export async function mirrorToRules(tx, sid, codes) {
  const [x] = await tx`select pay_methods, languages from shop.shop_rules where shop_id = ${sid} and archived_at is null`;
  const now = x ? { payMethods: x.payMethods, languages: x.languages } : { payMethods: RULE_DEFAULTS.payMethods, languages: RULE_DEFAULTS.languages };
  const next = { payMethods: [...now.payMethods], languages: [...now.languages] };
  for (const [code, key, value] of MIRROR) {
    const has = next[key].includes(value), want = codes.includes(code);
    if (want && !has) next[key].push(value);
    if (!want && has && next[key].length > 1) next[key] = next[key].filter((v) => v !== value);
  }
  next.payMethods = PAY.filter((v) => next.payMethods.includes(v)); next.languages = LANGS.filter((v) => next.languages.includes(v));
  if (String(next.payMethods) === String(now.payMethods) && String(next.languages) === String(now.languages)) return;
  if (x) await tx`update shop.shop_rules set pay_methods = ${next.payMethods}, languages = ${next.languages} where shop_id = ${sid}`;
  else await tx`insert into shop.shop_rules (shop_id, pay_methods, languages) values (${sid}, ${next.payMethods}, ${next.languages})`;
}
