/* ป้ายร้านแนะนำ จากผลงาน (KickRent spec 7.1 and 3.14 no. 19, 0102). The rule is in src/badge.js, the numbers in the database
   (shop.badge_numbers), what each shop has in shop.shops.is_recommended, and the last check in shop.shop_badges.
     given     as soon as a shop passes, by the next pass of the timed jobs (server/reminders.js)
     checked   a shop with the badge on the 1st of each month (Thai time), and whenever the team asks or changes the rule. One that
               fails is warned: what it fails and the day the badge goes, the first 1st that is a month or more later
     ended     on that day if it still fails; the warning is cleared as soon as it passes again
     removed   by the team with a reason: at once, and not given back until the team lifts it
   The search reads shops.is_recommended only. Each shop's row is locked while it is decided, so two passes, or a pass and the team, take turns:
   for no key update, which lets bookings and messages for the shop in meanwhile (their foreign key only asks for key share). */
import { CRITERIA, criteria, failsOf, limitsOf } from '../../src/badge.js';
import { SETTINGS } from '../../src/config.js';
import { translate } from '../../src/i18n/with-dicts.js';

const BATCH = 200;
const LINK = '/partner/#/promote';

/** badge settings straight from the table: the cached copy may be a minute old, and a badge would be given by a rule just changed */
export async function badgeSettings(tx, over = {}) {
  const rows = await tx`select key, value from sys.settings where group_code = 'badge' and archived_at is null`;
  const own = Object.entries(SETTINGS).filter(([k]) => k.startsWith('badge.'));
  return { ...Object.fromEntries(own), ...Object.fromEntries(rows.map((r) => [r.key, r.value])), ...over };
}

/* ---------- what travellers see: SQL over shop.shops s ---------- */
/** the badge shows, and counts in the ranking: not while the shop is suspended or closing, nor with the whole thing off */
export const SHOWN = (tx) => tx`(s.is_recommended and s.status = 'active' and coalesce((select value = 'true'::jsonb from sys.settings where key = 'badge.on'), true))`;
/** ร้านแนะนำพลัส: only with the badge showing */
export const PLUS = (tx) => tx`(s.in_plus and ${SHOWN(tx)})`;
/** "ร้านใหม่": the day the team opened the shop is day 1, in Thai time */
export const IS_NEW = (tx) => tx`coalesce((now() at time zone 'Asia/Bangkok')::date - (s.listed_at at time zone 'Asia/Bangkok')::date
  < coalesce((select (value #>> '{}')::int from sys.settings where key = 'badge.new_shop_days'), 60), false)`;

/* ---------- numbers ---------- */
const numbers = ({ shopId, ...n }) => ({ ...n, score: n.score == null ? null : Number(n.score) });
const numbersOf = async (tx, ids, lim) => new Map((await tx`select * from shop.badge_numbers(${ids}::uuid[], ${lim.days}, ${lim.returnHours}, ${lim.chatHours})`).map((r) => [r.shopId, numbers(r)]));

/* ---------- telling the owners, each in their own language ---------- */
const BELL = {
  given: ['ร้านได้ป้ายร้านแนะนำแล้ว', 'ลูกค้าเห็นป้ายนี้บนการ์ดร้านและหน้าร้าน ไม่มีค่าใช้จ่าย'],
  warned: ['ป้ายร้านแนะนำจะถูกถอดวันที่ {day}', 'ยังไม่ผ่าน: {what}'],
  ended: ['ป้ายร้านแนะนำถูกถอดแล้ว', 'ยังไม่ผ่าน: {what}'],
  removed: ['ทีมงานถอดป้ายร้านแนะนำ', '{reason}'],
};
export const dayText = (iso, lang) => new Date(`${iso}T12:00:00+07:00`).toLocaleDateString(lang === 'en' ? 'en-GB' : 'th-TH-u-ca-gregory', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' });
async function tellOwners(tx, shop, kind, { n = null, lim = null, fails = [], endsOn = null, reason = null, plus = false } = {}) {
  const owners = await tx`select u.id, lower(u.email::text) as email, u.language from shop.shop_members m join core.users u on u.id = m.user_id
    where m.shop_id = ${shop.id} and m.role = 'owner' and m.archived_at is null and u.archived_at is null`;
  for (const o of owners) {
    const lang = o.language === 'en' ? 'en' : 'th', T = (th, vars) => translate(lang, th, vars);
    const failing = n ? criteria(n, lim, T).filter((x) => fails.includes(x.key)).map(({ name, need, have }) => ({ name, need, have })) : [];
    const vars = { day: endsOn ? dayText(endsOn, lang) : '', what: failing.map((x) => x.name).join(', '), reason: reason ?? '' };
    await tx`insert into core.notifications (user_id, shop_id, kind, title, body, link) values (${o.id}, ${shop.id}, 'system', ${T(BELL[kind][0], vars)}, ${`${T(BELL[kind][1], vars)}${plus ? ` · ${T('ร้านออกจากร้านแนะนำพลัสด้วย')}` : ''}`.slice(0, 1000)}, ${LINK})`;
    if (o.email && !/\.invalid$/.test(o.email)) await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values (${`email.shop_badge_${kind}`}, 'shop.shops', ${shop.id},
      ${tx.json({ to: o.email, lang, shopName: (lang === 'en' && shop.nameEn) || shop.nameTh, ...(failing.length && { failing }), ...(endsOn && { endsOn }), ...(reason && { reason }), ...(plus && { plus }) })})`;
  }
}
const note = (tx, shopId, action, { after = null, reason = null, actor = null } = {}) => tx`
  insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, after, reason, program_name)
  values (${shopId}, ${actor}, ${action}, 'shop.shops', ${shopId}, ${actor && reason ? 'risky' : 'normal'}, ${after && tx.json(after)}, ${reason}, ${actor ? 'api:admin' : 'worker:badge'})`;

/* ---------- deciding ---------- */
/* a check reads the rule under a shared lock and a change of the rule takes it alone, so no badge is given by the rule just replaced */
const RULE = 'shop-badge-rule';
export const holdRule = (tx) => tx`select pg_advisory_xact_lock(hashtextextended(${RULE}, 0))`;
/** check these shops and do what follows → how many of each. end: also take the badge from those whose month is over (the timed pass only) */
export async function checkShops(tx, ids, { actor = null, warn = true, end = false } = {}) {
  await tx`select pg_advisory_xact_lock_shared(hashtextextended(${RULE}, 0))`;
  const lim = limitsOf(await badgeSettings(tx)), did = { given: 0, warned: 0, cleared: 0, ended: 0 };
  if (!ids.length) return did;
  await tx`select id from shop.shops where id = any(${ids}::uuid[]) order by id for no key update`;
  const shops = await tx`select s.id, s.name_th, s.name_en, s.is_recommended as has, s.in_plus as plus, s.status, b.warned_at, b.ends_on::text, b.removed_at,
      (now() at time zone 'Asia/Bangkok')::date::text as today
    from shop.shops s left join shop.shop_badges b on b.shop_id = s.id where s.id = any(${ids}::uuid[]) order by s.id`;
  const all = await numbersOf(tx, ids, lim);
  for (const s of shops) {
    if (s.status !== 'active' || s.removedAt) continue;   // suspended, closing or taken off by the team: nothing is given, warned about or ended
    const n = all.get(s.id), fails = failsOf(n, lim), month = `${s.today.slice(0, 7)}-01`;
    const act = !s.has ? (fails.length ? null : 'given')
      : !fails.length ? (s.warnedAt ? 'cleared' : null)
      : !s.warnedAt ? (warn ? 'warned' : null)
      : end && s.today >= s.endsOn ? 'ended' : null;
    const row = { checkedAt: new Date(), failing: fails.length ? fails : null, numbers: tx.json(n), ...(s.has || act === 'given' ? { checkedMonth: month } : {}),
      ...(act === 'given' && { givenAt: new Date(), endedAt: null }), ...(act === 'ended' && { endedAt: new Date() }),
      ...(['given', 'cleared', 'ended'].includes(act) && { warnedAt: null, endsOn: null }) };
    if (act === 'warned') {
      const [{ endsOn }] = await tx`select (date_trunc('month', ${s.today}::date + interval '1 month' - interval '1 day') + interval '1 month')::date::text as ends_on`;
      Object.assign(row, { warnedAt: new Date(), endsOn });
    }
    await tx`insert into shop.shop_badges ${tx({ shopId: s.id, ...row })} on conflict (shop_id) do update set ${tx(row)}`;
    if (!act) continue;
    did[act]++;
    if (act === 'given') await tx`update shop.shops set is_recommended = true where id = ${s.id}`;
    if (act === 'ended') await tx`update shop.shops set is_recommended = false, in_plus = false where id = ${s.id}`;
    await note(tx, s.id, `shop.badge_${act}`, { actor, after: { ...(fails.length && { failing: fails }), ...(act === 'warned' && { endsOn: row.endsOn }), ...(act === 'ended' && s.plus && { leftPlus: true }) } });
    if (act !== 'cleared') await tellOwners(tx, s, act, { n, lim, fails, endsOn: row.endsOn ?? null, plus: act === 'ended' && s.plus });
  }
  return did;
}

/** one timed pass: shops that may have earned it, those with a warning, and on the 1st every shop with the badge */
export async function badgePass(worker) {
  const total = { given: 0, warned: 0, cleared: 0, ended: 0 };
  const ids = await worker.begin(async (tx) => {
    const st = await badgeSettings(tx), lim = limitsOf(st);
    if (!st['badge.on']) return [];
    /* without the badge: only those with the reviews, the rentals and the papers, so a pass does not add up every shop's 90 days */
    const rows = await tx`
      select s.id from shop.shops s left join shop.shop_badges b on b.shop_id = s.id
      where s.status = 'active' and s.archived_at is null and b.removed_at is null and case when s.is_recommended
        then b.warned_at is not null or b.checked_month is null or b.checked_month < date_trunc('month', now() at time zone 'Asia/Bangkok')::date
        else exists (select from shop.business_profiles p where p.shop_id = s.id and p.status = 'approved' and p.archived_at is null)
          and (select count(*) from booking.reviews r where r.shop_id = s.id and r.status = 'published' and r.counted and r.archived_at is null and r.created_at > now() - make_interval(days => ${lim.days})) >= ${lim.reviews}
          and (select count(*) from booking.shop_rentals r where r.shop_id = s.id and r.returned_at > now() - make_interval(days => ${lim.days})) >= ${lim.rentals} end
      order by s.id`;
    return rows.map((r) => r.id);
  });
  for (let i = 0; i < ids.length; i += BATCH) {
    const did = await worker.begin((tx) => checkShops(tx, ids.slice(i, i + BATCH), { end: true }));
    for (const k of Object.keys(total)) total[k] += did[k];
  }
  return total;
}

/** every shop with the badge that would fail under these settings, for the team before it changes the rule */
export async function wouldFail(tx, over = {}) {
  const shops = await tx`select s.id, s.name_th, b.warned_at from shop.shops s left join shop.shop_badges b on b.shop_id = s.id where s.is_recommended and s.status = 'active' and s.archived_at is null order by s.name_th`;
  if (!shops.length) return [];
  const lim = limitsOf(await badgeSettings(tx, over)), all = await numbersOf(tx, shops.map((s) => s.id), lim);
  return shops.map((s) => ({ id: s.id, nameTh: s.nameTh, warned: !!s.warnedAt, failing: failsOf(all.get(s.id), lim) })).filter((s) => s.failing.length);
}

/** the team asks for a check now: of one shop, or of all */
export async function checkNow(tx, actor, shopId = null) {
  const did = { given: 0, warned: 0, cleared: 0, ended: 0 };
  const ids = shopId ? [shopId] : (await tx`select id from shop.shops where status = 'active' and archived_at is null order by id`).map((r) => r.id);
  for (let i = 0; i < ids.length; i += BATCH) for (const [k, v] of Object.entries(await checkShops(tx, ids.slice(i, i + BATCH), { actor }))) did[k] += v;
  return did;
}

/** the rule changed: who fails now is warned at once (none loses it for a month) */
export async function ruleChanged(tx, actor) {
  const ids = (await tx`select id from shop.shops where is_recommended and status = 'active' and archived_at is null order by id`).map((r) => r.id);
  return checkShops(tx, ids, { actor });
}

/** the team takes the badge off, and it stays off. A shop without one may be kept from getting it the same way */
export async function removeBadge(tx, shopId, reason, actor) {
  const [s] = await tx`select id, name_th, name_en, is_recommended as has, in_plus as plus from shop.shops where id = ${shopId} and archived_at is null for no key update`;
  if (!s) return null;
  const [b] = await tx`select removed_at from shop.shop_badges where shop_id = ${shopId}`;
  if (b?.removedAt) return { already: true };
  const row = { removedAt: new Date(), removedReason: reason, removedBy: actor, warnedAt: null, endsOn: null, ...(s.has && { endedAt: new Date() }) };
  await tx`insert into shop.shop_badges ${tx({ shopId, ...row })} on conflict (shop_id) do update set ${tx(row)}`;
  await tx`update shop.shops set is_recommended = false, in_plus = false where id = ${shopId}`;
  await note(tx, shopId, 'shop.badge_removed', { actor, reason, ...(s.plus && { after: { leftPlus: true } }) });
  if (s.has) await tellOwners(tx, s, 'removed', { reason, plus: s.plus });
  return { had: s.has };
}
/** ...and lifts that: the shop gets the badge at the next pass if it passes */
export async function allowBadge(tx, shopId, reason, actor) {
  await tx`select id from shop.shops where id = ${shopId} for no key update`;
  const [b] = await tx`update shop.shop_badges set removed_at = null, removed_reason = null, removed_by = null where shop_id = ${shopId} and removed_at is not null returning id`;
  if (b) await note(tx, shopId, 'shop.badge_allowed', { actor, reason });
  return !!b;
}

/* ---------- one shop's page: worked out as it is opened ---------- */
const stateOf = (s, b, st) => ({ on: !!st['badge.on'], has: s.has, plus: s.plus, shown: s.has && s.status === 'active' && !!st['badge.on'], givenAt: b?.givenAt ?? null, warnedAt: b?.warnedAt ?? null, endsOn: b?.endsOn ?? null,
  removedAt: b?.removedAt ?? null, removedReason: b?.removedReason ?? null });
const LATE = ({ kind, ref, threadId, since, doneAt, byTeam }) => ({ kind, ...(ref && { ref }), ...(threadId && { threadId }), since, doneAt, ...(byTeam && { byTeam }) });
/** as the shop itself (RLS): its numbers through functions that answer for its own shop only */
export async function myBadge(tx, shopId) {
  const st = await badgeSettings(tx), lim = limitsOf(st);
  const [s] = await tx`select is_recommended as has, in_plus as plus, status from shop.shops where id = ${shopId}`;
  const [b] = await tx`select given_at, warned_at, ends_on::text, removed_at, removed_reason from shop.shop_badges where shop_id = ${shopId}`;
  const [n] = await tx`select * from shop.my_badge_numbers(${lim.days}, ${lim.returnHours}, ${lim.chatHours})`;
  const late = await tx`select * from shop.my_badge_late(${lim.days}, ${lim.returnHours}, ${lim.chatHours})`;
  return { ...stateOf(s, b, st), limits: lim, numbers: numbers(n), failing: failsOf(numbers(n), lim), late: late.map(LATE) };
}
/** for the back office */
export async function badgeOf(tx, shopId) {
  const st = await badgeSettings(tx), lim = limitsOf(st);
  const [s] = await tx`select is_recommended as has, in_plus as plus, status from shop.shops where id = ${shopId}`;
  const [b] = await tx`select b.given_at, b.ended_at, b.warned_at, b.ends_on::text, b.removed_at, b.removed_reason, b.checked_at, u.display_name as removed_by
                       from shop.shop_badges b left join core.users u on u.id = b.removed_by where b.shop_id = ${shopId}`;
  const n = (await numbersOf(tx, [shopId], lim)).get(shopId);
  const late = await tx`select * from shop.badge_late(${shopId}, ${lim.days}, ${lim.returnHours}, ${lim.chatHours})`;
  return { ...stateOf(s, b, st), endedAt: b?.endedAt ?? null, checkedAt: b?.checkedAt ?? null, removedBy: b?.removedBy ?? null, limits: lim, numbers: n, failing: failsOf(n, lim), late: late.map(LATE) };
}
export { CRITERIA };
