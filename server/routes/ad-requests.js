/* POST /api/ad-requests { brand, name, email, phone?, message? }: someone asks for the ad rate card (หน้าสิทธิพิเศษ). Anyone may,
   signed in or not. The request is kept (ads.rate_card_requests, 0119) and emailed to the team in one transaction: the address in
   ค่าตั้งค่ากลาง › อีเมลติดต่อทีมงาน, else every admin. With nobody to send it to it is refused, so the page never says "sent" for nothing.
   Asked again from the same address within the hour, it is the same request: { already: true }, and no second email.
   At most PER_NETWORK an hour from one network (lib/client-ip.js networkOf), so nobody uses up everybody's AN_HOUR. Counted in the
   database, the same for every copy of the API, under a keyed hash: no address is kept, and the count is gone within a day (0136). */
import { Hono } from 'hono';
import { z } from 'zod';
import { visitorHash } from '../lib/ad-token.js';
import { clientIp, networkOf } from '../lib/client-ip.js';
import { fail } from '../lib/errors.js';
import { body, note, parse, phone, plainName } from '../lib/http.js';

const RequestIn = z.object({ brand: plainName(1, 120), name: plainName(1, 100), email: z.string().trim().toLowerCase().email().max(254),
  phone: phone.optional().or(z.literal('')), message: note(1000).optional() });
const HOUR = 3600, PER_NETWORK = 5, AGAIN = 20;   // AGAIN: the same request pressed again
const AN_HOUR = 60;   // from everybody together: more is a script, and the team's inbox is not its to fill

export function adRequestRoutes(worker, { env = process.env, onQueued = () => {} } = {}) {
  const r = new Hono();
  r.post('/ad-requests', async (c) => {
    const input = parse(RequestIn, await body(c)), from = visitorHash(env.BETTER_AUTH_SECRET, 'rate-card', networkOf(clientIp(c, env))).slice(0, 32);
    const already = await worker.begin(async (tx) => {
      const count = async (kind, max) => {
        const key = `rate-card:${kind}:${from}`, [{ ok }] = await tx`select sys.rate_ok(${key}, ${HOUR}, ${max}) as ok`;
        if (!ok) fail(429, 'too_many_requests');
        await tx`select sys.rate_hit(${key}, ${HOUR})`;
      };
      await tx`select pg_advisory_xact_lock(hashtextextended('rate-card', 0))`;   // one at a time: pressed twice at once is one request
      const [n] = await tx`select count(*)::int as all, count(*) filter (where email = ${input.email})::int as mine from ads.rate_card_requests where created_at > now() - interval '1 hour'`;
      if (n.mine) { await count('again', AGAIN); return true; }
      await count('new', PER_NETWORK);
      if (n.all >= AN_HOUR) fail(429, 'too_many_requests');
      const [team] = await tx`select value #>> '{}' as email from sys.settings where key = 'company.email' and archived_at is null`;
      const to = team?.email?.trim() ? [team.email.trim()] : (await tx`select u.email from core.platform_staff p join core.users u on u.id = p.user_id
        where p.role = 'admin' and p.archived_at is null and u.archived_at is null and u.email is not null and u.email !~* '\\.invalid$'`).map((x) => x.email);
      if (!to.length) fail(503, 'team_unreachable');
      const [row] = await tx`insert into ads.rate_card_requests (user_id, brand, contact_name, email, phone, message)
        values (${c.get('userId') ?? null}, ${input.brand}, ${input.name}, ${input.email}, ${input.phone || null}, ${input.message || null}) returning id, created_at`;
      for (const address of to) await tx`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.rate_card_request', 'ads.rate_card_requests', ${row.id},
        ${tx.json({ to: address, brand: input.brand, contact: input.name, email: input.email, phone: input.phone || null, message: input.message || null, at: row.createdAt })})`;
      return false;
    });
    if (!already) onQueued();
    return c.json({ ok: true, ...(already && { already: true }) }, already ? 200 : 201);
  });
  return r;
}
