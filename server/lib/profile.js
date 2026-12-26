/* Every account that can sign in has its row in core.users, the one the rest of the site goes by. It is written when the account is
   made (server/better-auth.js); this writes it where it is missing, at a sign-in of any kind and at the first request of a session.
   Doing it again changes nothing, and a row that is there, a closed account's too, is left as it is. An email or number that is
   already another person's is not taken, nor an email nobody confirmed (FIX-12): the row is made without it. */
import { langFrom } from './visitor-lang.js';

export const ensureProfile = async (worker, userId, headers) => (await worker`
  insert into core.users (id, email, phone, display_name, language)
  select a.id::uuid, e.email, p.phone, coalesce(nullif(btrim(a.name), ''), split_part(e.email, '@', 1), 'ผู้ใช้ ' || right(p.phone, 4), 'ผู้ใช้ใหม่'), ${langFrom(headers)}
    from auth."user" a
    left join lateral (select a.email::text as email where a."emailVerified" and a.email !~* '\\.invalid$' and not exists (select 1 from core.users u where u.email = a.email::citext)) e on true
    left join lateral (select a."phoneNumber" as phone where a."phoneNumber" is not null and not exists (select 1 from core.users u where u.phone = a."phoneNumber")) p on true
   where a.id = ${String(userId)} and not exists (select 1 from core.users u where u.id = a.id::uuid)
  on conflict do nothing returning id`).length > 0;
