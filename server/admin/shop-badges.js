/* หลังบ้าน › ป้ายร้านแนะนำ (KickRent spec 7.1, 3.14 no. 19, 0102; the rule: src/badge.js, what follows a check: lib/shop-badge.js)
     GET  /badges                    { on, stage, limits, counts, shops: [warned first, then with the badge, then taken off by the team] }
     POST /badges/preview            { changes: { key: value } } → { shops: with the badge that would fail under these settings }
     POST /badges/check              checks every shop now: one that passes gets the badge, one that fails is warned, none loses it here
     GET  /shops/:id/badge           the shop's numbers against the criteria, as of now, its badge and warning
     POST /shops/:id/badge/check     the same check for one shop
     POST /shops/:id/badge/remove    { reason } admins · at once, and not given back by itself · /badge/allow { reason } lifts that */
import { z } from 'zod';
import { limitsOf } from '../../src/badge.js';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { allowBadge, badgeOf, badgeSettings, checkNow, removeBadge, wouldFail } from '../lib/shop-badge.js';

const ReasonIn = z.object({ reason: z.string().trim().min(5, 'reason').max(300) });
const PreviewIn = z.object({ changes: z.record(z.string().regex(/^badge\.[a-z_]{2,40}$/), z.union([z.number().finite(), z.enum(['launch', 'later']), z.boolean()])) });

export function mountShopBadges(r, { db, as, adminRisky, onQueued = () => {} }) {
  const shopId = async (tx, c) => (await tx`select id from shop.shops where id = ${parse(uuid, c.req.param('id'))} and archived_at is null`)[0]?.id || fail(404, 'not_found');

  r.get('/badges', (c) => as(db, c, async (tx) => {
    const st = await badgeSettings(tx);
    const shops = await tx`
      select s.id, s.slug, s.name_th, ci.name_th as city, s.status, s.is_recommended as has, b.given_at, b.warned_at, b.ends_on::text, b.failing, b.removed_at, b.removed_reason
      from shop.shops s join catalog.cities ci on ci.id = s.city_id left join shop.shop_badges b on b.shop_id = s.id
      where s.archived_at is null and s.status <> 'closed' and (s.is_recommended or b.removed_at is not null)
      order by b.warned_at is null, b.ends_on, b.removed_at is not null, s.name_th limit 1000`;
    return c.json({ on: !!st['badge.on'], limits: limitsOf(st), sets: { launch: limitsOf({ ...st, 'badge.stage': 'launch' }), later: limitsOf({ ...st, 'badge.stage': 'later' }) },
      counts: { has: shops.filter((s) => s.has).length, warned: shops.filter((s) => s.warnedAt).length, removed: shops.filter((s) => s.removedAt).length }, shops });
  }));
  r.post('/badges/preview', async (c) => {
    const { changes } = parse(PreviewIn, await body(c));
    return as(db, c, async (tx) => c.json({ shops: await wouldFail(tx, changes) }));
  });
  r.post('/badges/check', async (c) => {
    const did = await as(db, c, (tx) => checkNow(tx, c.get('userId')));
    onQueued();
    return c.json(did);
  });

  r.get('/shops/:id/badge', (c) => as(db, c, async (tx) => c.json(await badgeOf(tx, await shopId(tx, c)))));
  r.post('/shops/:id/badge/check', async (c) => {
    const out = await as(db, c, async (tx) => { const id = await shopId(tx, c), did = await checkNow(tx, c.get('userId'), id); return { did, badge: await badgeOf(tx, id) }; });
    onQueued();
    return c.json(out);
  });
  r.post('/shops/:id/badge/:what{remove|allow}', async (c) => {
    adminRisky(c);
    const { reason } = parse(ReasonIn, await body(c));
    const out = await as(db, c, async (tx) => {
      const id = await shopId(tx, c);
      if (c.req.param('what') === 'remove') { if ((await removeBadge(tx, id, reason, c.get('userId'))).already) fail(409, 'badge_already_removed'); }
      else if (!(await allowBadge(tx, id, reason, c.get('userId')))) fail(409, 'badge_not_removed');
      return badgeOf(tx, id);
    });
    onQueued();
    return c.json(out);
  });
}
