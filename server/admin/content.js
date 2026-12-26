/* The back office's content and ad pages (0063, mockup B in output/design/new-admin-pages: a table, edited in a drawer):
     คำถามที่พบบ่อย   GET /faqs · POST /faqs · PUT /faqs/order · PUT /faqs/:id · PUT /faqs/:id/archived          (content.faqs)
     คู่มือจุดหมาย    GET /area-contents · PUT /area-contents   one text per destination × topic × language     (content.area_contents)
     ผู้สนับสนุน      GET /sponsors?days= · POST /sponsors · PUT /sponsors/:id · PUT /sponsors/:id/paused|archived (ads.sponsors)
     โฆษณาของร้าน    GET /shop-ads?period=7|30|month   read only: the shops set their bids and budgets             (ads.*)
   Anyone on the team edits the help and guide texts (the content work); sponsors are contracts, so only admins change
   them. Every change carries a reason into sys.audit_log, in the same transaction. Mounted by server/admin/app.js. */
import { randomUUID } from 'node:crypto';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';
import { choicesOf, mustChoose } from '../lib/choices.js';
import { settingsOf } from '../lib/settings.js';
import { cleanLogo, cleanPhoto } from '../lib/images.js';
import { mediaUrl } from '../lib/storage.js';
import { TIP_SECTIONS } from '../../src/data/guides.js';

const reason = z.string().trim().min(5, 'reason').max(300);
const version = z.number().int().min(1);
const text = (min, max) => z.string().trim().min(min).max(max);
const maybe = (min, max) => z.union([text(min, max), z.literal('').transform(() => null), z.null()]).optional().transform((v) => v ?? null);

/* links in an answer: [words](target), the target on this site or https (src/data/faq-text.js draws them) */
const LINK = /\[([^\]\n]{1,80})\]\(([^)\s]{1,300})\)/g;
const TARGET = /^(https:\/\/\S+|(partner|customer):[A-Za-z0-9/_?=&#.-]*|#\/[A-Za-z0-9/_?=&.-]*)$/;
const linksOk = (s) => !s || [...s.matchAll(LINK)].every((m) => TARGET.test(m[2]));

/* ---------- คำถามที่พบบ่อย ---------- */
const FaqText = {
  groupCode: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/),
  questionTh: text(3, 200), questionEn: maybe(3, 200), questionZh: maybe(1, 200),
  answerTh: text(3, 2000), answerEn: maybe(3, 2000), answerZh: maybe(1, 2000),
  showsWhen: z.enum(['payments_on', 'payments_off']).nullable().optional().transform((v) => v ?? null),
  publish: z.boolean(),
};
const faqCheck = (v, ctx) => {
  for (const l of ['En', 'Zh']) if (!v[`question${l}`] !== !v[`answer${l}`]) ctx.addIssue({ code: 'custom', path: [v[`question${l}`] ? `answer${l}` : `question${l}`], message: 'pair' });
  for (const k of ['answerTh', 'answerEn', 'answerZh']) if (!linksOk(v[k])) ctx.addIssue({ code: 'custom', path: [k], message: 'link' });
};
const FAQ_COLS = ['groupCode', 'questionTh', 'questionEn', 'questionZh', 'answerTh', 'answerEn', 'answerZh', 'showsWhen'];

/* ---------- ผู้สนับสนุน ---------- */
const day = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
const SponsorText = {
  name: text(1, 60), tier: z.enum(['main', 'gold', 'partner']), categoryCode: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/),
  icon: z.string().regex(/^[a-z0-9-]{1,40}$/), color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  taglineTh: text(1, 80), taglineEn: maybe(1, 80), offerTh: text(3, 200), offerEn: maybe(3, 200),
  promoCode: z.union([z.string().regex(/^[A-Za-z0-9_-]{2,30}$/), z.literal('').transform(() => null), z.null()]).optional().transform((v) => v ?? null),
  ctaTh: text(1, 40), ctaEn: maybe(1, 40),
  url: z.union([z.string().trim().max(500).regex(/^https:\/\/\S+$/, 'https'), z.literal('').transform(() => null), z.null()]).optional().transform((v) => v ?? null),
  adTitleTh: maybe(3, 80), adTitleEn: maybe(3, 80), adTextTh: maybe(3, 160), adTextEn: maybe(3, 160),
  placements: z.array(z.enum(['feed', 'detail', 'saved'])).max(3).transform((a) => [...new Set(a)]),
  cityId: uuid.nullable(), startsOn: day, endsOn: day.nullable(),
};
const sponsorCheck = (v, ctx) => {
  if (!v.adTitleTh !== !v.adTextTh) ctx.addIssue({ code: 'custom', path: [v.adTitleTh ? 'adTextTh' : 'adTitleTh'], message: 'pair' });
  if (v.placements.length && !v.adTitleTh) ctx.addIssue({ code: 'custom', path: ['adTitleTh'], message: 'ad_needed' });
  if (v.endsOn && v.endsOn < v.startsOn) ctx.addIssue({ code: 'custom', path: ['endsOn'], message: 'period' });
};
const SPONSOR_COLS = Object.keys(SponsorText);
/* where a sponsor stands today (Bangkok's date) */
const stateSql = (tx) => tx`case when s.archived_at is not null then 'archived' when s.paused_at is not null then 'paused'
  when s.starts_on > (now() at time zone 'Asia/Bangkok')::date then 'scheduled'
  when s.ends_on < (now() at time zone 'Asia/Bangkok')::date then 'ended' else 'live' end`;

/* ---------- คู่มือจุดหมาย ---------- */
const AreaIn = z.object({
  cityId: uuid, sectionCode: z.enum(TIP_SECTIONS), language: z.enum(['th', 'en', 'zh']),
  title: text(3, 200), body: text(20, 5000), status: z.enum(['draft', 'reviewed', 'published']),
  remark: maybe(1, 1000), reason, rowVersion: version.nullable().optional(),
});

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k] ?? null]));

export function mountContent(r, { db, as, audit, adminOnly, storage = null }) {
  /* ================= คำถามที่พบบ่อย ================= */
  r.get('/faqs', (c) => as(db, c, async (tx) => {
    const [faqs, all] = await Promise.all([tx`
      select f.id, f.code, f.group_code, f.question_th, f.question_en, f.question_zh, f.answer_th, f.answer_en, f.answer_zh, f.shows_when,
             f.status, f.published_at, f.sort_order, f.archived_at, coalesce(f.updated_at, f.created_at) as updated_at,
             coalesce(u.display_name, cu.display_name) as updated_by, f.row_version
      from content.faqs f left join core.users u on u.id = f.updated_by left join core.users cu on cu.id = f.created_by
      order by f.sort_order, f.created_at`, choicesOf(tx)]);
    return c.json({ faqs, groups: all.faq_group.map(({ code, nameTh, archived }) => ({ code, name: nameTh, archived })) });
  }));

  r.post('/faqs', async (c) => {
    const input = parse(z.object({ code: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'code'), ...FaqText, reason }).superRefine(faqCheck), await body(c));
    const out = await as(db, c, async (tx) => {
      await mustChoose(tx, 'faq_group', input.groupCode);
      if ((await tx`select 1 from content.faqs where code = ${input.code}`).length) fail(409, 'code_taken');
      const [{ next }] = await tx`select coalesce(max(sort_order), 0) + 1 as next from content.faqs where group_code = ${input.groupCode} and archived_at is null`;
      const row = { code: input.code, ...pick(input, FAQ_COLS), status: input.publish ? 'published' : 'draft', sortOrder: Math.min(next, 9999) };
      /* with its time in the same statement: a published row without one is refused (faqs_published_at_check, bug รล-15) */
      const [made] = await tx`insert into content.faqs ${tx({ ...row, publishedAt: input.publish ? new Date() : null })} returning id, row_version`;
      await audit(tx, c, { action: 'faq.create', entityType: 'content.faqs', entityId: made.id, after: row, why: input.reason });
      return made;
    });
    return c.json({ faq: out }, 201);
  });

  /* the order inside one group: every live question of it, in the new order */
  r.put('/faqs/order', async (c) => {
    const input = parse(z.object({ group: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/), ids: z.array(uuid).min(1).max(200) }), await body(c));
    await as(db, c, async (tx) => {
      const have = await tx`select id from content.faqs where group_code = ${input.group} and archived_at is null`;
      if (have.length !== input.ids.length || have.some((h) => !input.ids.includes(h.id))) fail(409, 'changed');
      for (const [i, id] of input.ids.entries()) await tx`update content.faqs set sort_order = ${i + 1} where id = ${id} and sort_order <> ${i + 1}`;
      await audit(tx, c, { action: 'faq.order', entityType: 'content.faqs', entityId: input.group, after: { ids: input.ids }, why: 'เรียงลำดับใหม่' });
    });
    return c.json({ ok: true });
  });

  r.put('/faqs/:id', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ ...FaqText, reason, rowVersion: version }).superRefine(faqCheck), await body(c));
    const out = await as(db, c, async (tx) => {
      const [before] = await tx`select * from content.faqs where id = ${id} and archived_at is null for update`;
      if (!before) fail(404, 'not_found');
      if (before.rowVersion !== input.rowVersion) fail(409, 'changed', { rowVersion: before.rowVersion });
      if (input.groupCode !== before.groupCode) await mustChoose(tx, 'faq_group', input.groupCode);
      const status = input.publish ? 'published' : 'draft';
      const was = { ...pick(before, FAQ_COLS), status: before.status }, now = { ...pick(input, FAQ_COLS), status };
      if (same(was, now)) fail(422, 'unchanged');
      const moved = input.groupCode !== before.groupCode
        ? (await tx`select coalesce(max(sort_order), 0) + 1 as n from content.faqs where group_code = ${input.groupCode} and archived_at is null`)[0].n : null;
      const [after] = await tx`update content.faqs set ${tx({ ...pick(input, FAQ_COLS), status, ...(moved ? { sortOrder: Math.min(moved, 9999) } : {}) })},
        published_at = case when ${status} = 'published' and status <> 'published' then now() else published_at end
        where id = ${id} returning id, status, row_version`;
      await audit(tx, c, { action: status !== before.status ? (input.publish ? 'faq.publish' : 'faq.unpublish') : 'faq.update',
        entityType: 'content.faqs', entityId: id, before: was, after: now, why: input.reason });
      return after;
    });
    return c.json({ faq: out });
  });

  r.put('/faqs/:id/archived', async (c) => {
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ archived: z.boolean(), reason }), await body(c));
    const out = await as(db, c, async (tx) => {
      const [f] = await tx`select archived_at, group_code from content.faqs where id = ${id} for update`;
      if (!f) fail(404, 'not_found');
      if ((f.archivedAt != null) === input.archived) fail(422, 'unchanged');
      const [row] = input.archived
        ? await tx`update content.faqs set archived_at = now(), status = 'draft' where id = ${id} returning id, archived_at, row_version`
        : await tx`update content.faqs set archived_at = null, sort_order = (select coalesce(max(sort_order), 0) + 1 from content.faqs
            where group_code = ${f.groupCode} and archived_at is null) where id = ${id} returning id, archived_at, row_version`;
      await audit(tx, c, { action: input.archived ? 'faq.archive' : 'faq.restore', entityType: 'content.faqs', entityId: id,
        before: { archived: !input.archived }, after: { archived: input.archived }, why: input.reason });
      return row;
    });
    return c.json({ faq: out });
  });

  /* ================= คู่มือจุดหมาย ================= */
  r.get('/area-contents', (c) => as(db, c, async (tx) => {
    const [cities, rows] = await Promise.all([
      tx`select id, code, slug, name_th, name_en from catalog.cities where archived_at is null order by sort_order, name_th`,
      tx`select a.id, a.city_id, a.language, a.section_code, a.title, a.body, a.status, a.remark, a.published_at,
                coalesce(a.updated_at, a.created_at) as updated_at, coalesce(u.display_name, cu.display_name) as updated_by,
                a.verified_at, v.display_name as verified_by, a.row_version
         from content.area_contents a left join core.users u on u.id = a.updated_by left join core.users cu on cu.id = a.created_by
           left join core.users v on v.id = a.verified_by
         where a.archived_at is null`]);
    return c.json({ cities, rows, sections: TIP_SECTIONS });
  }));

  /* write one topic of one destination in one language: new, or a change to the one there (rowVersion) */
  r.put('/area-contents', async (c) => {
    const input = parse(AreaIn, await body(c));
    const out = await as(db, c, async (tx) => {
      const [city] = await tx`select id from catalog.cities where id = ${input.cityId} and archived_at is null`;
      if (!city) fail(404, 'unknown_city');
      const [before] = await tx`select * from content.area_contents where city_id = ${input.cityId} and language = ${input.language}
                                and section_code = ${input.sectionCode} for update`;
      const checked = input.status !== 'draft';
      const row = { title: input.title, body: input.body, status: input.status, remark: input.remark };
      if (before) {
        if (input.rowVersion !== before.rowVersion) fail(409, 'changed', { rowVersion: before.rowVersion });
        const was = { title: before.title, body: before.body, status: before.status, remark: before.remark };
        if (same(was, row) && before.archivedAt == null) fail(422, 'unchanged');
        const [after] = await tx`update content.area_contents set ${tx(row)}, archived_at = null,
            verified_by = ${checked ? c.get('userId') : null}, verified_at = ${checked ? tx`now()` : null},
            published_at = case when ${input.status} = 'published' then coalesce(case when status = 'published' then published_at end, now()) end
          where id = ${before.id} returning id, status, row_version`;
        await audit(tx, c, { action: input.status !== before.status ? `area_content.${input.status}` : 'area_content.update',
          entityType: 'content.area_contents', entityId: before.id, before: was, after: row, why: input.reason });
        return after;
      }
      const [made] = await tx`insert into content.area_contents ${tx({ cityId: input.cityId, language: input.language, sectionCode: input.sectionCode, ...row,
        verifiedBy: checked ? c.get('userId') : null })} returning id`;
      const [after] = await tx`update content.area_contents set verified_at = ${checked ? tx`now()` : null},
          published_at = ${input.status === 'published' ? tx`now()` : null} where id = ${made.id} returning id, status, row_version`;
      await audit(tx, c, { action: 'area_content.create', entityType: 'content.area_contents', entityId: made.id,
        after: { city: input.cityId, section: input.sectionCode, language: input.language, ...row }, why: input.reason });
      return after;
    });
    return c.json({ content: out });
  });

  /* ================= ผู้สนับสนุน ================= */
  r.get('/sponsors', (c) => as(db, c, async (tx) => {
    const q = parse(z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }), c.req.query());
    const [sponsors, all, settings, cities] = await Promise.all([tx`
      select s.id, s.code, s.name, s.tier, s.category_code, s.icon, s.color, s.tagline_th, s.tagline_en, s.offer_th, s.offer_en, s.promo_code,
             s.cta_th, s.cta_en, s.url, s.ad_title_th, s.ad_title_en, s.ad_text_th, s.ad_text_en, s.placements, s.city_id, ci.name_th as city,
             to_char(s.starts_on, 'YYYY-MM-DD') as starts_on, to_char(s.ends_on, 'YYYY-MM-DD') as ends_on, s.paused_at, s.archived_at, s.sort_order,
             coalesce(s.updated_at, s.created_at) as updated_at, s.row_version, ${stateSql(tx)} as state,
             coalesce(e.views, 0)::int as views, coalesce(e.clicks, 0)::int as clicks, s.logo_key, s.image_key
      from ads.sponsors s left join catalog.cities ci on ci.id = s.city_id
      left join (select sponsor_id, count(*) filter (where kind = 'view') as views, count(*) filter (where kind = 'click') as clicks
                 from ads.sponsor_events where created_at > now() - make_interval(days => ${q.days}) group by sponsor_id) e on e.sponsor_id = s.id
      order by s.archived_at nulls first, s.sort_order, s.name`, choicesOf(tx), settingsOf(tx),
      tx`select id, name_th from catalog.cities where archived_at is null order by sort_order, name_th`]);
    return c.json({ sponsors: sponsors.map(({ logoKey, imageKey, ...s }) => ({ ...s, logo: logoKey ? mediaUrl(storage, logoKey) : null, image: imageKey ? mediaUrl(storage, imageKey) : null })),
      days: q.days, switchOn: settings['site.sponsors'] !== false,
      categories: all.sponsor_category.map(({ code, nameTh, archived }) => ({ code, name: nameTh, archived })), cities });
  }));

  r.post('/sponsors', async (c) => {
    adminOnly(c);
    const input = parse(z.object({ code: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/, 'code'), ...SponsorText, reason }).superRefine(sponsorCheck), await body(c));
    const out = await as(db, c, async (tx) => {
      await mustChoose(tx, 'sponsor_category', input.categoryCode);
      if ((await tx`select 1 from ads.sponsors where code = ${input.code}`).length) fail(409, 'code_taken');
      const [{ next }] = await tx`select coalesce(max(sort_order), 0) + 1 as next from ads.sponsors where archived_at is null`;
      const row = { code: input.code, ...pick(input, SPONSOR_COLS), sortOrder: Math.min(next, 9999) };
      const [made] = await tx`insert into ads.sponsors ${tx(row)} returning id, row_version`;
      await audit(tx, c, { action: 'sponsor.create', entityType: 'ads.sponsors', entityId: made.id, after: row, why: input.reason });
      return made;
    });
    return c.json({ sponsor: out }, 201);
  });

  r.put('/sponsors/:id', async (c) => {
    adminOnly(c);
    const id = parse(uuid, c.req.param('id'));
    const input = parse(z.object({ ...SponsorText, reason, rowVersion: version }).superRefine(sponsorCheck), await body(c));
    const out = await as(db, c, async (tx) => {
      const [before] = await tx`select *, to_char(starts_on, 'YYYY-MM-DD') as starts_day, to_char(ends_on, 'YYYY-MM-DD') as ends_day
                                from ads.sponsors where id = ${id} and archived_at is null for update`;
      if (!before) fail(404, 'not_found');
      if (before.rowVersion !== input.rowVersion) fail(409, 'changed', { rowVersion: before.rowVersion });
      if (input.categoryCode !== before.categoryCode) await mustChoose(tx, 'sponsor_category', input.categoryCode);
      const was = { ...pick(before, SPONSOR_COLS), startsOn: before.startsDay, endsOn: before.endsDay }, now = pick(input, SPONSOR_COLS);
      if (same(was, now)) fail(422, 'unchanged');
      const [after] = await tx`update ads.sponsors set ${tx(now)} where id = ${id} returning id, row_version`;
      await audit(tx, c, { action: 'sponsor.update', entityType: 'ads.sponsors', entityId: id, before: was, after: now, why: input.reason });
      return after;
    });
    return c.json({ sponsor: out });
  });

  /* the logo and the ad picture (0068, แบบ B in output/design/sponsor-images): a file goes up on its own, before the
     drawer's บันทึก, and takes the place of the one before (removed from the storage once the row no longer names it).
     logo: PNG JPG WebP, made a 512 px transparent square (WebP) · image: a photo, at least 800 × 600 px, made a JPEG of
     at most 1600 px with nothing of the original file kept. A reason may come with it; without one the log says what changed. */
  const PICS = { logo: { col: 'logo_key', ext: 'webp', max: 2 * 1024 * 1024, clean: (b) => cleanLogo(b) },
    image: { col: 'image_key', ext: 'jpg', max: 5 * 1024 * 1024, clean: async (b) => {
      const img = await cleanPhoto(b, { max: 1600, min: 600 });
      if (img.width < 800 || img.width < img.height) throw Object.assign(new Error('image_too_small'), { code: img.width < img.height ? 'not_landscape' : 'image_too_small' });
      return img;
    } } };
  const picWhy = (form, words) => (typeof form?.reason === 'string' && form.reason.trim().length >= 5 ? form.reason.trim().slice(0, 300) : words);
  r.post('/sponsors/:id/pictures/:kind{logo|image}', bodyLimit({ maxSize: 5 * 1024 * 1024 + 64 * 1024, onError: (c) => c.json({ error: 'file_too_large' }, 413) }), async (c) => {
    adminOnly(c);
    if (!storage) fail(503, 'no_storage');
    const id = parse(uuid, c.req.param('id')), pic = PICS[c.req.param('kind')];
    const form = await c.req.parseBody().catch(() => fail(400, 'bad_form'));
    if (!form.file || typeof form.file === 'string') fail(422, 'no_file');
    if (form.file.size > pic.max) fail(413, 'file_too_large');
    const img = await pic.clean(Buffer.from(await form.file.arrayBuffer())).catch((e) => fail(422, e.code || 'not_an_image'));
    const key = `uploads/sponsors/${id}/${randomUUID()}.${pic.ext}`;
    await storage.put(key, img.bytes);
    let old = null;
    try {
      const out = await as(db, c, async (tx) => {
        const [s] = await tx`select ${tx(pic.col)} as key from ads.sponsors where id = ${id} and archived_at is null for update`;
        if (!s) fail(404, 'not_found');
        old = s.key;
        const [row] = await tx`update ads.sponsors set ${tx(pic.col)} = ${key} where id = ${id} returning id, row_version`;
        await audit(tx, c, { action: `sponsor.${c.req.param('kind')}`, entityType: 'ads.sponsors', entityId: id, before: { [pic.col]: old }, after: { [pic.col]: key, width: img.width, height: img.height },
          why: picWhy(form, c.req.param('kind') === 'logo' ? 'อัปโหลดโลโก้' : 'อัปโหลดภาพโฆษณา') });
        return row;
      });
      if (old) await storage.remove(old).catch(() => {});
      return c.json({ sponsor: out, url: mediaUrl(storage, key), width: img.width, height: img.height }, 201);
    } catch (e) { await storage.remove(key).catch(() => {}); throw e; }
  });
  r.delete('/sponsors/:id/pictures/:kind{logo|image}', async (c) => {
    adminOnly(c);
    const id = parse(uuid, c.req.param('id')), pic = PICS[c.req.param('kind')];
    let old = null;
    const out = await as(db, c, async (tx) => {
      const [s] = await tx`select ${tx(pic.col)} as key from ads.sponsors where id = ${id} and archived_at is null for update`;
      if (!s) fail(404, 'not_found');
      if (!s.key) fail(422, 'unchanged');
      old = s.key;
      const [row] = await tx`update ads.sponsors set ${tx(pic.col)} = null where id = ${id} returning id, row_version`;
      await audit(tx, c, { action: `sponsor.${c.req.param('kind')}_remove`, entityType: 'ads.sponsors', entityId: id, before: { [pic.col]: old }, after: { [pic.col]: null },
        why: picWhy(c.req.query(), c.req.param('kind') === 'logo' ? 'ลบโลโก้' : 'ลบภาพโฆษณา') });
      return row;
    });
    if (old && storage) await storage.remove(old).catch(() => {});
    return c.json({ sponsor: out });
  });

  /* pause or show again (the contract stays), and archive or bring back */
  for (const [what, col] of [['paused', 'paused_at'], ['archived', 'archived_at']]) {
    r.put(`/sponsors/:id/${what}`, async (c) => {
      adminOnly(c);
      const id = parse(uuid, c.req.param('id'));
      const input = parse(z.object({ [what]: z.boolean(), reason }), await body(c));
      const on = input[what];
      const out = await as(db, c, async (tx) => {
        const [s] = await tx`select ${tx(col)} as at from ads.sponsors where id = ${id} for update`;
        if (!s) fail(404, 'not_found');
        if ((s.at != null) === on) fail(422, 'unchanged');
        const [row] = await tx`update ads.sponsors set ${tx(col)} = ${on ? tx`now()` : null} where id = ${id} returning id, row_version`;
        await audit(tx, c, { action: `sponsor.${on ? (what === 'paused' ? 'pause' : 'archive') : (what === 'paused' ? 'resume' : 'restore')}`,
          entityType: 'ads.sponsors', entityId: id, before: { [what]: !on }, after: { [what]: on }, why: input.reason });
        return row;
      });
      return c.json({ sponsor: out });
    });
  }

  /* ================= โฆษณาของร้าน (read only) ================= */
  r.get('/shop-ads', (c) => as(db, c, async (tx) => {
    const q = parse(z.object({ period: z.enum(['7', '30', 'month']).default('7') }), c.req.query());
    const since = q.period === 'month' ? tx`date_trunc('month', now() at time zone 'Asia/Bangkok') at time zone 'Asia/Bangkok'`
      : tx`now() - make_interval(days => ${Number(q.period)})`;
    const today = tx`date_trunc('day', now() at time zone 'Asia/Bangkok') at time zone 'Asia/Bangkok'`;
    const [shops, byCity, byPlacement, [{ total }]] = await Promise.all([tx`
      select s.id, s.slug, s.name_th as name, ci.name_th as city, p.ads_enabled, p.bid_per_click, p.daily_budget,
             coalesce(e.views, 0)::int as views, coalesce(e.clicks, 0)::int as clicks, coalesce(e.cost, 0)::bigint as cost,
             coalesce(t.spent, 0)::bigint as spent_today
      from ads.shop_promotions p join shop.shops s on s.id = p.shop_id join catalog.cities ci on ci.id = s.city_id
      left join (select shop_id, count(*) filter (where kind = 'view') as views, count(*) filter (where kind = 'click') as clicks, sum(cost) as cost
                 from ads.ad_events where created_at >= ${since} group by shop_id) e on e.shop_id = p.shop_id
      left join (select shop_id, sum(cost) as spent from ads.ad_events where created_at >= ${today} group by shop_id) t on t.shop_id = p.shop_id
      where p.archived_at is null and s.archived_at is null and (p.ads_enabled or e.views > 0 or e.clicks > 0)
      order by p.ads_enabled desc, coalesce(e.clicks, 0) desc, s.name_th`,
    tx`select ci.name_th as city, count(distinct e.shop_id)::int as shops, count(*) filter (where e.kind = 'view')::int as views,
              count(*) filter (where e.kind = 'click')::int as clicks, coalesce(sum(e.cost), 0)::bigint as cost
       from ads.ad_events e join shop.shops s on s.id = e.shop_id join catalog.cities ci on ci.id = coalesce(e.city_id, s.city_id)
       where e.created_at >= ${since} group by ci.name_th order by clicks desc, views desc`,
    tx`select placement, count(*) filter (where kind = 'view')::int as views, count(*) filter (where kind = 'click')::int as clicks
       from ads.ad_events where created_at >= ${since} group by placement order by placement desc`,
    tx`select count(*)::int as total from shop.shops where status = 'active' and archived_at is null`]);
    const sum = (k) => shops.reduce((n, s) => n + Number(s[k]), 0);
    return c.json({ period: q.period, shops: shops.map((s) => ({ ...s, cost: Number(s.cost), spentToday: Number(s.spentToday),
      state: !s.adsEnabled ? 'off' : s.dailyBudget != null && Number(s.spentToday) >= Number(s.dailyBudget) ? 'budget' : 'on' })),
      byCity: byCity.map((x) => ({ ...x, cost: Number(x.cost) })), byPlacement,
      kpis: { running: shops.filter((s) => s.adsEnabled).length, shops: total, views: sum('views'), clicks: sum('clicks'), cost: sum('cost') } });
  }));
}
