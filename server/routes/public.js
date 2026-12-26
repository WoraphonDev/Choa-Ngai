/* What anyone can see: destinations, search, a shop's page and its reviews. Read through RLS public_read policies. */
import { Hono } from 'hono';
import { z } from 'zod';
import { withCtx } from '../db.js';
import { fail } from '../lib/errors.js';
import { createHash } from 'node:crypto';
import { hashPin, legacyHash } from '../lib/pin.js';
import { body, checkPeriod, parse, period, ref, slug, todayTh } from '../lib/http.js';
import { limiter } from '../lib/limit.js';
import { clientIp, networkOf } from '../lib/client-ip.js';
import { PAYMENTS, addFees, bestPlan, loadOffers, oneDayOf, weekPerDay } from '../lib/offers.js';
import { daysOf } from '../lib/pricing.js';
import { REVIEW_BANDS as BANDS, REVIEW_TOPICS as TOPICS } from '../../src/config.js';
import { settingsOf } from '../lib/settings.js';
import { FEE_SETTING, feeQuoter } from '../lib/booking-fee.js';
import { choicesOf } from '../lib/choices.js';
import { mediaUrl } from '../lib/storage.js';
import { IS_NEW, PLUS, SHOWN } from '../lib/shop-badge.js';
import { byRecommended } from '../../src/rank.js';
import { closedFor, hoursOf } from '../lib/hours.js';
import { adToken, adTokenAge, visitorHash } from '../lib/ad-token.js';

/** A shop closed on the pick-up or return day of a search: every line shown as not free, with why (0056) */
const shut = (l) => ({ ...l, available: false, left: 0 });

/** A shop as cards show it (search, saved, shop page header). */
export const SHOP_FIELDS = (tx) => tx`
  s.id, s.slug, s.name_th, s.name_en, s.area_name, s.review_score, s.review_count, ${SHOWN(tx)} as is_recommended, ${PLUS(tx)} as is_plus, ${IS_NEW(tx)} as is_new, s.deposit_per_bike,
  s.cancel_notice_hours, s.cancel_policy, 0 as cancel_fee_days, to_char(s.open_time, 'HH24:MI') as open_time, to_char(s.close_time, 'HH24:MI') as close_time,
  st_y(s.location::geometry) as lat, st_x(s.location::geometry) as lng,
  round((st_distance(s.location, c.centre_point) / 1000)::numeric, 1) as km,
  c.code as city, c.name_th as city_name_th, c.centre_name_th,
  (select md.storage_key from shop.shop_photos sp join content.media md on md.id = sp.media_id
    where sp.shop_id = s.id and sp.archived_at is null order by sp.sort_order limit 1) as cover,
  array(select f.code from shop.shop_facilities sf join catalog.facilities f on f.id = sf.facility_id
         where sf.shop_id = s.id and sf.archived_at is null order by f.code) as facilities,
  s.listed_at, shop.vat_registered(s.id) as vat_registered,   /* 0081: what the pages say beside a price */
  (select coalesce(json_agg(json_build_object('minDays', d.min_days, 'pct', d.discount_pct::float) order by d.min_days), '[]'::json)
     from shop.long_stay_discounts d where d.shop_id = s.id and d.archived_at is null) as deals,
  (select json_build_object('fuelPolicy', r.fuel_policy, 'fuelPricePerQuarter', r.fuel_price_per_quarter, 'kmPerDay', r.km_per_day,
          'mayLeaveProvince', r.may_leave_province, 'minAge', r.min_age, 'minAgeBigBike', r.min_age_big_bike, 'lateGraceMinutes', r.late_grace_minutes,
          'lateFeePerHour', r.late_fee_per_hour, 'lateFullDayHours', r.late_full_day_hours, 'payMethods', r.pay_methods, 'languages', r.languages)
     from shop.shop_rules r where r.shop_id = s.id and r.archived_at is null) as rules`;   /* กฎของร้าน (0064) · null = the defaults */
/** the published questions of the help page (content.faqs, 0063) with their group's name, in the groups' order */
export const publishedFaqs = (tx) => tx`
  select f.code, f.group_code, f.question_th, f.question_en, f.question_zh, f.answer_th, f.answer_en, f.answer_zh, f.shows_when, g.name_th as group_th, g.name_en as group_en, g.name_zh as group_zh
  from content.faqs f join catalog.choices g on g.list_code = 'faq_group' and g.code = f.group_code
  where f.status = 'published' and f.archived_at is null and g.archived_at is null
  order by g.sort_order, f.sort_order, f.created_at`;
/** those of them for the way people pay now */
export const shownFaqs = async (tx) => (await publishedFaqs(tx)).filter((f) => !f.showsWhen || f.showsWhen === (PAYMENTS ? 'payments_on' : 'payments_off'));
/** photoUrl: key → address (mediaUrl with the app's storage: an uploaded cover may live in a bucket) */
export const shopCard = (s, photoUrl) => ({ ...s, cover: photoUrl(s.cover) });

/** a shop card as src/rank.js reads it */
export const ranked = (s) => ({ plus: s.isPlus, recommended: s.isRecommended, isNew: s.isNew, score: s.reviewScore, reviews: s.reviewCount });
const RANK = {
  price: (a, b) => a.cheapest.payTotal - b.cheapest.payTotal,   // with the booking fee, as shown: it differs between a shop rented from before and the others
  score: (a, b) => b.reviewScore - a.reviewScore || b.reviewCount - a.reviewCount,
  near: (a, b) => a.km - b.km,
};

export function publicRoutes(sql, { storage = null, secret = process.env.BETTER_AUTH_SECRET } = {}) {
  const r = new Hono();
  const photoUrl = (key) => mediaUrl(storage, key);
  /** A line and its plans, for the API (photos as URLs). */
  const offerOut = (l) => ({ ...l, photo: photoUrl(l.photo), best: bestPlan(l)?.code ?? null });
  /* prices carry the booking fee, which is lower for someone who rented from the shop before: an answer with prices is that
     person's own. Signed in it is kept nowhere; else it may be kept (or not) as before, but never for another sign-in */
  const ownPrices = (c, cache = 'no-store') => { c.header('cache-control', c.get('userId') ? 'no-store' : cache); c.header('vary', 'Cookie, Authorization', { append: true }); };

  r.get('/health', async (c) => { await sql`select 1`; return c.json({ ok: true }); });

  /* the platform's settings the pages show (commission, insurance prices, review days...): src/config.js applySettings.
     Nothing secret lives there (0016_settings.sql); a minute in caches, as the server's own copy (server/lib/settings.js) */
  r.get('/settings', (c) => withCtx(sql, {}, async (tx) => {
    c.header('cache-control', 'public, max-age=60');
    /* but the booking fee's: a traveller sees the fee in baht, never its rate (KickRent 3.4). Nor the account invoices are paid to: shops read it with their invoices. Nor money.*: whether money is taken and sent, and up to how much a day */
    const faqs = await shownFaqs(tx);   // which questions the help page has: the foot of the app links to those only
    return c.json({ help: { codes: faqs.map((f) => f.code), en: faqs.some((f) => f.questionEn) }, settings: Object.fromEntries(Object.entries(await settingsOf(tx)).filter(([k]) => !FEE_SETTING.test(k) && !/^(billing|money)\./.test(k))) });
  }));

  /* the lists people pick from (catalog.choices, 0062): src/data/choices.js applyChoices. Archived rows come too, marked,
     so an old record still reads its name; the pages offer only the live ones */
  r.get('/choices', (c) => withCtx(sql, {}, async (tx) => {
    c.header('cache-control', 'public, max-age=60');
    return c.json({ choices: await choicesOf(tx) });
  }));

  /* the help page's questions (content.faqs, 0063): published ones, in their groups' order; the page picks the language */
  r.get('/faqs', (c) => withCtx(sql, {}, async (tx) => {
    c.header('cache-control', 'public, max-age=60');
    return c.json({ faqs: (await publishedFaqs(tx)).map(({ groupTh, groupEn, groupZh, ...f }) => f) });
  }));

  /* the sponsors showing today (ads.sponsors, 0063): src/data/sponsors.js applySponsors; the site shows them only while
     the back office's switch (site.sponsors) is on */
  r.get('/sponsors', (c) => withCtx(sql, {}, async (tx) => {
    c.header('cache-control', 'public, max-age=60');
    return c.json({ sponsors: (await tx`
      select s.code, s.name, s.tier, s.category_code, s.icon, s.color, s.tagline_th, s.tagline_en, s.offer_th, s.offer_en, s.promo_code,
             s.cta_th, s.cta_en, s.url, s.ad_title_th, s.ad_title_en, s.ad_text_th, s.ad_text_en, s.placements, ci.code as city,
             s.logo_key, s.image_key
      from ads.sponsors s left join catalog.cities ci on ci.id = s.city_id
      where s.archived_at is null and s.paused_at is null and s.starts_on <= (now() at time zone 'Asia/Bangkok')::date
        and (s.ends_on is null or s.ends_on >= (now() at time zone 'Asia/Bangkok')::date)
      order by s.sort_order, s.name`).map(({ logoKey, imageKey, ...s }) => ({ ...s, logo: logoKey ? photoUrl(logoKey) : null, image: imageKey ? photoUrl(imageKey) : null })) });   // 0068
  }));

  /* a sponsor seen or clicked: like /ads/events, nothing personal, the tab's random id kept only as a hash */
  const perIpSponsor = limiter({ max: 120, windowMs: 60_000 });
  r.post('/sponsors/events', async (c) => {
    const input = parse(z.object({ sponsor: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/), kind: z.enum(['view', 'click']),
      placement: z.enum(['bar', 'page', 'feed', 'detail', 'saved']), city: z.string().regex(/^[a-z]{2,10}$/).nullish(),
      session: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) }), await body(c));
    const ip = networkOf(ipOf(c));
    if (!perIpSponsor.ok(ip)) fail(429, 'too_many_tries');
    perIpSponsor.hit(ip);
    const hash = createHash('sha256').update(`sponsor:${input.session}`).digest('hex');
    const [row] = await withCtx(sql, {}, (tx) => tx`select ads.record_sponsor_event(${input.sponsor}, ${input.kind}, ${input.placement}, ${input.city ?? null}, ${hash}) as ok`);
    return c.json({ ok: !!row?.ok });
  });

  /* a destination's written topics (content.area_contents): the published ones, every language */
  r.get('/area-texts/:city', (c) => withCtx(sql, {}, async (tx) => {
    const city = parse(z.string().regex(/^[a-z0-9-]{2,60}$/), c.req.param('city'));
    c.header('cache-control', 'public, max-age=60');
    return c.json({ texts: await tx`
      select a.language, a.section_code, a.title, a.body, a.published_at
      from content.area_contents a join catalog.cities ci on ci.id = a.city_id
      where (ci.code = ${city} or ci.slug = ${city}) and a.status = 'published' and a.archived_at is null` });
  }));

  r.get('/cities', (c) => withCtx(sql, { userId: c.get('userId') }, async (tx) => c.json({
    cities: await tx`
      select c.code, c.slug, c.name_th, c.name_en, c.name_zh, c.centre_name_th, c.centre_name_en, c.is_island,
             st_y(c.centre_point::geometry) as lat, st_x(c.centre_point::geometry) as lng,
             count(distinct s.id)::int as shops, min(f.base_price_per_day) as from_price_per_day,
             (select md.storage_key from catalog.city_photos cp join content.media md on md.id = cp.media_id
               where cp.city_id = c.id and cp.archived_at is null and md.archived_at is null order by cp.sort_order, cp.created_at desc limit 1) as photo   -- the cover the back office set (0076)
      from catalog.cities c
      left join shop.shops s on s.city_id = c.id and s.status = 'active' and s.archived_at is null
      left join shop.fleet_lines f on f.shop_id = s.id and f.is_on_sale and f.archived_at is null
      where c.archived_at is null group by c.id order by c.sort_order`.then((rows) => rows.map((x) => ({ ...x, photo: photoUrl(x.photo) }))),
  })));

  r.get('/models', (c) => withCtx(sql, {}, async (tx) => c.json({
    types: await tx`select code, name_th, name_en, icon from catalog.bike_types where archived_at is null order by sort_order`,
    /* photos: the model's own in their order, what the back office set (0077); none = the pages draw one */
    models: (await tx`select m.code, m.name, t.code as type, m.engine_cc, m.gear, m.tank_litres, m.seats, m.needs_big_bike_licence, m.description_th,
                       (select coalesce(json_agg(json_build_object('key', md.storage_key, 'author', md.author, 'licence', md.licence) order by bp.sort_order, bp.created_at), '[]'::json)
                          from catalog.bike_model_photos bp join content.media md on md.id = bp.media_id
                          where bp.bike_model_id = m.id and bp.archived_at is null and md.archived_at is null) as photos
                     from catalog.bike_models m join catalog.bike_types t on t.id = m.bike_type_id where m.archived_at is null order by m.engine_cc, m.name`)
      .map((m) => ({ ...m, photos: m.photos.map((p) => ({ src: photoUrl(p.key), author: p.author || null, licence: p.licence || null })) })),
    facilities: await tx`select code, name_th, name_en, icon from catalog.facilities where archived_at is null order by code`,
  })));

  /* every shop on the site, without dates: what the pages show of a shop before any search (cards, home, guides,
     the map): its card, base prices per line and the plans it sells with their discount, add-ons and hours.
     The web app builds its shop list from this (src/data/catalog.js loadLive), never from sample data. */
  r.get('/shops', (c) => withCtx(sql, { userId: c.get('userId') }, async (tx) => {
    const shops = await tx`select ${SHOP_FIELDS(tx)} from shop.shops s join catalog.cities c on c.id = s.city_id
                           where s.status = 'active' and s.archived_at is null order by s.review_score desc nulls last, s.slug`;
    const ids = shops.map((s) => s.id);
    const [offers, hours, feeAt, settings, allAddons] = await Promise.all([loadOffers(tx, ids, [todayTh()]), hoursOf(tx, ids), feeQuoter(tx, c.get('userId')), settingsOf(tx),
      tx`select shop_id, code, name_th, name_en, price, charge_per, free_from_days, note_th, note_en from shop.addons where shop_id = any(${ids}::uuid[]) and is_active and archived_at is null order by price, code`]);
    ownPrices(c, 'private, max-age=30');
    return c.json({ shops: shops.map((s) => ({
      ...shopCard(s, photoUrl), hours: hours.get(s.id).week, closures: hours.get(s.id).closures,
      addons: allAddons.filter((a) => a.shopId === s.id).map(({ shopId, ...a }) => a),
      lines: offers.get(s.id).map((l) => ({ model: l.model, modelName: l.modelName, type: l.type, engineCc: l.engineCc, gear: l.gear, units: l.units,
        basePricePerDay: l.basePricePerDay, oneDay: oneDayOf(s.id, l, feeAt, settings), weekPerDay: weekPerDay(s.id, l, s.deals, feeAt, settings), photo: photoUrl(l.photo),
        plans: l.plans.map((p) => ({ code: p.code, nameTh: p.nameTh, nameEn: p.nameEn, paymentTiming: p.paymentTiming, discountPct: Number(p.discountPct), includesInsurance: p.includesInsurance })) })),
    })) });
  }));

  /* search: every active shop in the city, with what it can rent for these days; shops with nothing free go last */
  const SearchQ = period.extend({
    city: z.string().min(2).max(10).optional(),                  // none = every destination
    sort: z.enum(['rec', 'price', 'score', 'near']).default('rec'),
    type: z.string().optional(),                                   // bike types, comma separated
    facilities: z.string().optional(),                             // facility codes, all required, comma separated
    maxPerDay: z.coerce.number().int().positive().optional(),      // satang, against the price a day as shown: with the booking fee
    all: z.enum(['0', '1']).default('0'),                         // 1 = also every line of every shop, free or not (the web app's availability)
  });
  r.get('/search', (c) => withCtx(sql, { userId: c.get('userId') }, async (tx) => {
    const settings = await settingsOf(tx);   // rentalDays reads booking.late_day_minutes (0066) from it
    const q = checkPeriod(parse(SearchQ, c.req.query()));
    const days = daysOf(q.from, q.to, q.pick, q.drop);
    let city = null;
    if (q.city) {
      [city] = await tx`select id, code, slug, name_th, name_en, centre_name_th from catalog.cities where code = ${q.city} and archived_at is null`;
      if (!city) fail(404, 'unknown_city');
    }
    const shops = await tx`select ${SHOP_FIELDS(tx)} from shop.shops s join catalog.cities c on c.id = s.city_id
                           where ${city ? tx`s.city_id = ${city.id}` : tx`true`} and s.status = 'active' and s.archived_at is null`;
    const ids = shops.map((s) => s.id);
    const [offers, hours, feeAt, allAddons] = await Promise.all([loadOffers(tx, ids, days), hoursOf(tx, ids), feeQuoter(tx, c.get('userId')),
      tx`select shop_id, code, name_th, name_en, price, charge_per, free_from_days, note_th, note_en from shop.addons where shop_id = any(${ids}::uuid[]) and is_active and archived_at is null order by price, code`]);
    addFees(offers, feeAt, days.length, settings);
    ownPrices(c);
    const types = q.type ? q.type.split(',') : null;
    const facs = q.facilities ? q.facilities.split(',') : [];
    const results = shops.filter((s) => facs.every((f) => s.facilities.includes(f))).map((s) => {
      const h = hours.get(s.id), closed = closedFor(h, q);
      if (closed) offers.set(s.id, offers.get(s.id).map(shut));
      const extra = { hours: h.week, closures: h.closures, closed, addons: allAddons.filter((a) => a.shopId === s.id).map(({ shopId, ...a }) => a) };
      const lines = offers.get(s.id)
        .filter((l) => l.available && (!types || types.includes(l.type)))
        .filter((l) => !q.maxPerDay || bestPlan(l).payPerDay <= q.maxPerDay)
        .sort((a, b) => bestPlan(a).quote.total - bestPlan(b).quote.total);
      const cheapest = lines[0] ? { model: lines[0].model, modelName: lines[0].modelName, ...bestPlan(lines[0]) } : null;
      return { ...shopCard(s, photoUrl), ...extra, soldOut: !lines.length, cheapest, offers: lines.map(offerOut), ...(q.all === '1' && { lines: offers.get(s.id).map(offerOut) }) };
    });
    const free = results.filter((s) => !s.soldOut), open = q.sort === 'rec' ? byRecommended(free, ranked) : free.sort(RANK[q.sort]);
    const sponsored = new Set((await tx`select s as id from ads.sponsored_shops(${city?.id ?? null}::uuid) s`).map((x) => x.id));   // no city: every destination (0029)
    return c.json({
      city, search: { ...q, days: days.length },
      count: open.length,
      results: [...open, ...results.filter((s) => s.soldOut).sort(RANK.score)],
      sponsored: open.filter((s) => sponsored.has(s.id)).map((s) => s.slug),   // in the order the shops bid
      /* each sponsored place shown gets a token: its views and clicks count only with it (lib/ad-token.js, QA audit M1) */
      adTokens: Object.fromEntries(open.filter((s) => sponsored.has(s.id)).map((s) => [s.slug, adToken(secret, s.slug)])),
    });
  }));

  /* a shop's page: everything about it, and the availability table when dates are given */
  r.get('/shops/:slug', (c) => withCtx(sql, { userId: c.get('userId') }, async (tx) => {
    const s = parse(slug, c.req.param('slug'));
    const [shop] = await tx`select ${SHOP_FIELDS(tx)}, s.description_th, s.description_en, s.established_year, s.address
                            from shop.shops s join catalog.cities c on c.id = s.city_id where s.slug = ${s} and s.archived_at is null`;
    if (!shop) fail(404, 'unknown_shop');
    const settings = await settingsOf(tx);   // rentalDays reads booking.late_day_minutes (0066) from it
    const q = c.req.query('from') ? checkPeriod(parse(period, c.req.query())) : null;
    const days = q ? daysOf(q.from, q.to, q.pick, q.drop) : [todayTh()];   // no dates: base prices and plans only, no availability
    const [offers, photos, facilities, addons, aspects, reviews, [recent], topics, hours] = await Promise.all([
      loadOffers(tx, [shop.id], days),
      tx`select md.storage_key, md.author, md.licence, md.source_url, sp.caption from shop.shop_photos sp join content.media md on md.id = sp.media_id
         where sp.shop_id = ${shop.id} and sp.archived_at is null order by sp.sort_order`,
      tx`select f.code, f.name_th, f.name_en, f.icon, sf.note from shop.shop_facilities sf join catalog.facilities f on f.id = sf.facility_id
         where sf.shop_id = ${shop.id} and sf.archived_at is null order by f.code`,
      tx`select code, name_th, name_en, price, charge_per, free_from_days, note_th, note_en from shop.addons where shop_id = ${shop.id} and is_active and archived_at is null order by price, code`,
      tx`select rs.aspect, round(avg(rs.score)::numeric, 1) as score from booking.review_scores rs join booking.reviews r on r.id = rs.review_id
         where r.shop_id = ${shop.id} and r.status = 'published' and r.counted group by rs.aspect order by rs.aspect`,
      tx`select * from booking.public_reviews(${shop.id}, 8, 0)`,
      tx`select booking.shop_recent_bookings(${shop.id}, 24) as n`,
      /* how many reviews each topic finds (REVIEW_TOPICS, the same test as the reviews' topic filter): the page offers only topics with some */
      tx`select t.topic, count(r.id)::int as n
         from unnest(${Object.keys(TOPICS)}::text[], ${Object.values(TOPICS).map((w) => w.join('|'))}::text[]) as t(topic, words)
         left join booking.reviews r on r.shop_id = ${shop.id} and r.status = 'published' and r.archived_at is null
           and exists (select 1 from unnest(string_to_array(t.words, '|')) w where strpos(lower(r.body), lower(w)) > 0)
         group by t.topic`,
      hoursOf(tx, [shop.id]).then((m) => m.get(shop.id)),
    ]);
    const closed = q ? closedFor(hours, q) : null, feeAt = await feeQuoter(tx, c.get('userId'));
    addFees(offers, feeAt, days.length, settings);
    ownPrices(c);
    if (closed) offers.set(shop.id, offers.get(shop.id).map(shut));
    return c.json({
      bookedLast24h: recent.n,
      reviewTopics: Object.fromEntries(topics.map((x) => [x.topic, x.n])),   // "booked N times in the last 24 hours" on the shop page (0017_shop_page.sql)
      shop: shopCard(shop, photoUrl),
      photos: photos.map((p) => ({ src: photoUrl(p.storageKey), caption: p.caption, author: p.author, licence: p.licence, sourceUrl: p.sourceUrl })),
      facilities, addons, reviewAspects: aspects, reviews, hours: hours.week, closures: hours.closures, closed,
      search: q ? { ...q, days: days.length } : null,
      lines: offers.get(shop.id).map((l) => (q ? offerOut(l) : { ...offerOut(l), left: null, available: null, plans: l.plans.map(({ quote, bookingFee, payTotal, payPerDay, payWas, ...p }) => p) })),
    });
  }));

  /* all of a shop's reviews: newest, highest or lowest first, one score band (BANDS), one language. `total` is how many
     match; `counts` how many each band and language has (with the other filter applied), for the filter buttons */
  /* find a booking without signing in: booking number + PIN (both in the confirmation email) give a read-only summary
     and the account it belongs to, to sign in with. A wrong number and a wrong PIN answer the same. The PIN has 4
     digits, so wrong tries are capped per booking number (5 in 15 minutes, 10 a day) and per address. */
  /* counted in Postgres (0034), so every API copy shares them and a restart forgets nothing; keys are keyed hashes */
  const RULES = { ref: [15 * 60, 5], refDay: [24 * 3600, 10], ip: [15 * 60, 30] };
  const keyOf = (kind, v) => `find:${kind}:${visitorHash(secret, `find-${kind}`, v).slice(0, 32)}`;
  const under = (tx, kind, v) => tx`select sys.rate_ok(${keyOf(kind, v)}, ${RULES[kind][0]}, ${RULES[kind][1]}) as ok`.then(([x]) => x.ok);
  const count = (tx, kind, v) => tx`select sys.rate_hit(${keyOf(kind, v)}, ${RULES[kind][0]})`;
  const ipOf = (c) => clientIp(c);
  r.post('/bookings/find', async (c) => {
    const input = parse(z.object({ ref: z.string().trim().transform((x) => x.replace(/\D/g, '').replace(/^(\d{4})(\d{3})(\d{3})$/, '$1.$2.$3')).pipe(ref),
      pin: z.string().trim().regex(/^\d{4}$/, 'pin') }), await body(c));
    const ip = networkOf(ipOf(c));   // an IPv6 visitor is their whole /64
    /* the check, the counts and the look-up are one transaction, and it ends before the answer is decided below: a wrong
       try is counted though the answer is an error, because nothing in here throws */
    const found = await withCtx(sql, {}, async (tx) => {
      /* one try at a time per address and per booking number, held until this transaction ends: forty tries sent at the
         same moment used to all pass the check before any was counted (14 PINs tried against a limit of 5, FIX-22) */
      await tx`select pg_advisory_xact_lock(hashtextextended(${keyOf('ip', ip)}, 0))`;
      await tx`select pg_advisory_xact_lock(hashtextextended(${keyOf('ref', input.ref)}, 0))`;
      const ok = (await Promise.all([under(tx, 'ip', ip), under(tx, 'ref', input.ref), under(tx, 'refDay', input.ref)])).every(Boolean);
      if (!ok) return { limited: true };
      await count(tx, 'ip', ip);
      /* keyed hash first; a booking made before 0031 still has a plain SHA-256 until the shop checks its PIN */
      const [row] = await tx`select coalesce(booking.find_booking(${input.ref}, ${hashPin(input.pin)}),
                                             booking.find_booking(${input.ref}, ${legacyHash(input.pin)})) as b`;
      if (!row?.b) { await count(tx, 'ref', input.ref); await count(tx, 'refDay', input.ref); return {}; }
      /* its booking fee, by the same two proofs (0098); none on a booking from before the fee */
      const [{ fee }] = await tx`select coalesce(booking.find_booking_paid(${input.ref}, ${hashPin(input.pin)}), booking.find_booking_paid(${input.ref}, ${legacyHash(input.pin)})) as fee`;
      /* and its extensions (0099), beside its own days and total */
      const [{ extended }] = await tx`select coalesce(booking.find_booking_extended(${input.ref}, ${hashPin(input.pin)}), booking.find_booking_extended(${input.ref}, ${legacyHash(input.pin)})) as extended`;
      /* and the days past the free ones, each with a fee of its own (0100, 0110) */
      const [{ added }] = await tx`select coalesce(booking.find_booking_added(${input.ref}, ${hashPin(input.pin)}), booking.find_booking_added(${input.ref}, ${legacyHash(input.pin)})) as added`;
      return { b: { ...row.b, ...(extended && { extended }), ...(added && { added }), ...(fee != null && { bookingFee: { amount: Number(fee) }, payTotal: row.b.totalAmount + Number(fee) }) } };
    });
    if (found.limited) fail(429, 'too_many_tries');
    if (!found.b) fail(404, 'not_found');
    return c.json({ booking: found.b });
  });

  /* a shop's sponsored place in the search results seen (half of it on screen for a second) or clicked: anyone, no sign-in,
     nothing personal. `session` is a random id of the browser tab, kept here only as a keyed hash; ads.record_event counts a
     view once an hour and a paid click once a day per tab and shop, and prices the click at the shop's bid (0029). */
  const perIpAd = limiter({ max: 120, windowMs: 60_000 });
  r.post('/ads/events', async (c) => {
    const input = parse(z.object({ shop: slug, kind: z.enum(['view', 'click']), placement: z.enum(['search_top', 'search_inline']),
      session: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/), token: z.string().max(80).optional() }), await body(c));
    const net = networkOf(ipOf(c));   // an IPv6 visitor is their whole /64
    if (!perIpAd.ok(net)) fail(429, 'too_many_tries');
    perIpAd.hit(net);
    /* only a place this server showed counts, and a click only a second or more after it was shown (QA audit M1) */
    const age = adTokenAge(secret, input.shop, input.token);
    if (age == null || (input.kind === 'click' && age < 1)) return c.json({ ok: false });
    /* a paid click once a day per visitor address and shop, not per tab id (which a script makes up anew each time):
       views stay per tab, they cost nothing. The function also stops charging a shop past ads.max_paid_clicks_hour, from
       all addresses together (0074) */
    const hash = input.kind === 'click' ? visitorHash(secret, 'click', net) : visitorHash(secret, 'view', input.session);
    const [row] = await withCtx(sql, {}, (tx) => tx`select ads.record_event(${input.shop}, ${input.kind}, ${input.placement}, ${hash}) as ok`);
    return c.json({ ok: !!row?.ok });
  });

  /* the same test as booking.public_reviews' p_words, for the counts beside the filter buttons */
  const topicMatch = (tx, words) => (words ? tx`exists (select 1 from unnest(${words}::text[]) w where strpos(lower(body), lower(w)) > 0)` : tx`true`);
  r.get('/shops/:slug/reviews', (c) => withCtx(sql, {}, async (tx) => {
    const p = parse(z.object({
      limit: z.coerce.number().int().min(1).max(50).default(10), offset: z.coerce.number().int().min(0).default(0),
      sort: z.enum(['new', 'high', 'low']).default('new'), band: z.enum(Object.keys(BANDS)).optional(), lang: z.enum(['th', 'en', 'zh']).optional(),
      topic: z.enum(Object.keys(TOPICS)).optional(),
    }), c.req.query());
    const words = p.topic ? TOPICS[p.topic] : null;   // a topic: reviews whose text has one of its words (src/config.js)
    const [shop] = await tx`select id from shop.shops where slug = ${parse(slug, c.req.param('slug'))} and archived_at is null`;
    if (!shop) fail(404, 'unknown_shop');
    const [min, max] = p.band ? BANDS[p.band] : [null, null];
    const [reviews, langs, bands] = await Promise.all([
      tx`select * from booking.public_reviews(${shop.id}, ${p.limit}, ${p.offset}, ${p.sort}, ${min}, ${max}, ${p.lang ?? null}, ${words}::text[])`,
      tx`select language, count(*)::int as n from booking.reviews where shop_id = ${shop.id} and status = 'published' and archived_at is null
         and (${min}::numeric is null or score >= ${min}) and (${max}::numeric is null or score < ${max}) and ${topicMatch(tx, words)} group by language`,
      tx`select score from booking.reviews where shop_id = ${shop.id} and status = 'published' and archived_at is null and (${p.lang ?? null}::text is null or language = ${p.lang ?? null})
         and ${topicMatch(tx, words)}`,
    ]);
    const band = Object.fromEntries(Object.entries(BANDS).map(([k, [lo, hi]]) => [k, bands.filter((x) => Number(x.score) >= lo && Number(x.score) < hi).length]));
    const lang = Object.fromEntries(langs.map((x) => [x.language, x.n]));
    const total = p.lang ? lang[p.lang] || 0 : Object.values(lang).reduce((n, x) => n + x, 0);   // langs already has the band applied
    return c.json({ reviews, total, counts: { band, lang } });
  }));

  /* questions travellers asked and the shop answered (shop.questions, migration 0011): newest answer first, no names */
  r.get('/shops/:slug/questions', (c) => withCtx(sql, {}, async (tx) => {
    const p = parse(z.object({ limit: z.coerce.number().int().min(1).max(50).default(5), offset: z.coerce.number().int().min(0).default(0) }), c.req.query());
    const [shop] = await tx`select id from shop.shops where slug = ${parse(slug, c.req.param('slug'))} and archived_at is null`;
    if (!shop) fail(404, 'unknown_shop');
    const [questions, [n]] = await Promise.all([
      tx`select id, body, language, answer, created_at as asked_at, answered_at from shop.questions
         where shop_id = ${shop.id} and status = 'answered' and archived_at is null order by answered_at desc, id limit ${p.limit} offset ${p.offset}`,
      tx`select count(*)::int as total from shop.questions where shop_id = ${shop.id} and status = 'answered' and archived_at is null`,
    ]);
    return c.json({ questions, total: n.total });
  }));

  return r;
}
