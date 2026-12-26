/* หลังบ้าน › ก่อนเปิดใช้จริง (docs/SYSTEM-CHECK.md "ก่อนเปิดใช้จริง", แบบ B in output/design/go-live/): what is still
   missing before the site opens to everyone, every item read from data the system already has, nothing ticked by hand.
     GET /go-live   the company's six settings (sys.settings company.*), whether a lawyer checked the legal pages
                    (legal.reviewed), the email queue's last 7 days (sys.outbox, 0069: no payload), test accounts
                    (addresses on example.com / .test), the FAQs, destination guides, trips without photos, and
                    how many shops have text to fix (lib/shop-text.js, the list of GET /shop-text).
   The page decides the tone of each item (src/apps/admin/pages/go-live.js); the edits go through PUT /settings. */
import { MAX_ATTEMPTS } from '../outbox.js';
import { scanShops } from '../lib/shop-text.js';

export const COMPANY_KEYS = ['company.name', 'company.reg_no', 'company.address', 'company.email', 'company.phone', 'company.dpo_email'];
/* addresses no real person has (RFC 2606 / 6761): the sample accounts of the seed and the test machines */
const TEST_MAIL = String.raw`@(example\.(com|org|net)|[^@]+\.(test|invalid|localhost))$`;
const STUCK_MINUTES = 30;   // an email still waiting after this long is stuck (the worker tries within a minute)

export function mountGoLive(r, { db, as }) {
  r.get('/go-live', (c) => as(db, c, async (tx) => {
    const settings = await tx`select key, name_th, value, value_type, row_version from sys.settings
      where (key = any(${COMPANY_KEYS}) or key in ('legal.reviewed', 'legal.updated_on')) and archived_at is null`;
    const byKey = Object.fromEntries(settings.map((s) => [s.key, s]));
    const company = COMPANY_KEYS.filter((k) => byKey[k]).map((k) => byKey[k]);

    const [mail] = await tx`select
        count(*) filter (where published_at is not null)::int as sent,
        count(*) filter (where published_at is null and attempts >= ${MAX_ATTEMPTS})::int as failed,
        count(*) filter (where published_at is null and attempts < ${MAX_ATTEMPTS} and created_at < now() - make_interval(mins => ${STUCK_MINUTES}))::int as stuck,
        count(*) filter (where published_at is null and attempts < ${MAX_ATTEMPTS} and created_at >= now() - make_interval(mins => ${STUCK_MINUTES}))::int as queued
      from sys.outbox where event_type like 'email.%' and created_at >= now() - interval '7 days'`;
    const [ever] = await tx`select max(published_at) as last_sent_at from sys.outbox where event_type like 'email.%'`;
    const errors = await tx`select left(last_error, 160) as error, count(*)::int as n from sys.outbox
      where event_type like 'email.%' and created_at >= now() - interval '7 days' and published_at is null and last_error is not null
      group by 1 order by 2 desc limit 5`;

    const accounts = await tx`select display_name, email::text as email, created_at from core.users
      where archived_at is null and email::text ~* ${TEST_MAIL} order by created_at limit 100`;
    const [{ n: accountCount }] = await tx`select count(*)::int as n from core.users where archived_at is null and email::text ~* ${TEST_MAIL}`;

    const [faq] = await tx`select count(*) filter (where status = 'published')::int as published,
        count(*) filter (where status = 'published' and (coalesce(question_en, '') = '' or coalesce(answer_en, '') = '' or coalesce(question_zh, '') = '' or coalesce(answer_zh, '') = ''))::int as missing_lang,
        count(*) filter (where status <> 'published')::int as drafts
      from content.faqs where archived_at is null`;

    const cities = await tx`select c.name_th, count(a.id) filter (where a.status = 'published')::int as published
      from catalog.cities c left join content.area_contents a on a.city_id = c.id and a.archived_at is null
      where c.archived_at is null group by c.id, c.name_th, c.sort_order order by c.sort_order, c.name_th`;

    const trips = await tx`select t.title_th, t.category, s.name_th as shop from tour.trips t join shop.shops s on s.id = t.shop_id
      where t.archived_at is null and t.status = 'published' and jsonb_array_length(coalesce(t.photos, '[]'::jsonb)) = 0
      order by s.name_th, t.title_th limit 100`;
    const [{ n: tripCount }] = await tx`select count(*)::int as n from tour.trips where archived_at is null and status = 'published'`;

    const shopText = (await scanShops(tx)).size;

    return c.json({
      company,
      legal: { reviewed: byKey['legal.reviewed'] ?? null, updatedOn: byKey['legal.updated_on'] ?? null },
      mail: { days: 7, ...mail, lastSentAt: ever.lastSentAt, errors, stuckMinutes: STUCK_MINUTES },
      accounts: { count: accountCount, rows: accounts },
      faq, shopText: { shops: shopText },
      guides: { cities },
      trips: { published: tripCount, withoutPhotos: trips.length, rows: trips },
    });
  }));
}
