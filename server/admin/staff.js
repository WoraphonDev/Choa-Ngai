/* The back office's own team (core.platform_staff, 0013; the page is src/apps/admin/pages/staff.js):
     GET    /staff                                          everyone on the team reads it: who, role, passkeys, last sign-in,
                                                            who added them, and the team's changes (sys.audit_log)
     POST   /staff          { email, role, note?, reason }  add an account that already exists (or bring a removed one back)
     PUT    /staff/:userId  { role, note, reason, rowVersion }
     POST   /staff/:userId/setup-code { reason, clear }     a setup code (0130, server/lib/staff-setup.js) for someone who has no way in
                                                            yet, on the answer once and nowhere else. clear: true: their passkeys and app are
                                                            removed and they are signed out everywhere first, for someone who lost them all
     DELETE /staff/:userId  { reason, rowVersion }          removed = archived_at, kept for the history; session.js reads it
                                                            on every request, so the person is out of the back office at once
   Only admins change it, and never their own role, membership or setup code; the last admin can't be demoted or removed. Every
   change goes into sys.audit_log with the reason, in the same transaction. The person hears about it by email when
   their access changes (added, role changed, removed; server/messages.js email.staff_*), reason included, so an access
   given or taken away without them knowing is noticed. Mounted by server/admin/app.js. */
import { z } from 'zod';
import { fail } from '../lib/errors.js';
import { body, parse, uuid } from '../lib/http.js';

const reason = z.string().trim().min(5, 'reason').max(300);
const role = z.enum(['support', 'admin']);
const note = z.string().trim().max(200).optional().nullable().transform((x) => x || null);
const version = z.number().int().min(1);
const ENTITY = 'core.platform_staff';

/* the row as the audit log keeps it */
const snap = (s) => ({ role: s.role, note: s.note ?? null, removed: !!s.archivedAt });

export function mountStaff(r, { db, as, audit, adminOnly, tell, adminLink = null }) {
  /* the email to the person whose access changed, in their language, with who did it */
  const mail = async (tx, c, userId, event, extra) => {
    const [[u], [by]] = await Promise.all([tx`select language from core.users where id = ${userId}`, tx`select display_name from core.users where id = ${c.get('userId')}`]);
    await tell(tx, userId, event, { lang: u?.language === 'en' ? 'en' : 'th', by: by?.displayName || 'ทีมงาน', adminUrl: adminLink, ...extra });
  };

  /* whoever becomes an admin may, a week later, be one of the two who let money out (0122): every admin hears of it, those who were and the one who did it */
  const tellAdmins = async (tx, c, userId, how) => {
    const [who] = await tx`select display_name, email from core.users where id = ${userId}`;
    for (const { userId: to } of await tx`select user_id from core.platform_staff where role = 'admin' and archived_at is null and user_id <> ${userId} order by user_id`) await mail(tx, c, to, 'email.staff_new_admin', { who: who.displayName || who.email, whoEmail: who.email, how });
  };

  r.get('/staff', (c) => as(db, c, async (tx) => {
    const staff = await tx`
      select p.user_id, u.email, u.phone, u.display_name, p.role, p.note, p.archived_at, p.created_at, p.updated_at, p.row_version,
             cb.display_name as added_by, core.is_platform_owner(p.user_id) as owner,
             (select count(*) from auth.passkey k where k."userId" = p.user_id::text)::int as passkeys,
             coalesce((select a."twoFactorEnabled" from auth."user" a where a.id = p.user_id::text), false) as two_factor,
             p.sign_in_ready_at is not null as ready,
             (select k.expires_at from core.staff_setup_codes k where k.user_id = p.user_id and k.archived_at is null and k.used_at is null and k.expires_at > now() and k.tries < 5) as code_until,
             (select max(s."createdAt") from auth.session s where s."userId" = p.user_id::text) as last_sign_in
      from core.platform_staff p join core.users u on u.id = p.user_id left join core.users cb on cb.id = p.created_by
      order by p.archived_at is not null, p.archived_at desc, p.role = 'support', u.display_name`;
    const history = await tx`
      select a.id, a.action, a.entity_id as user_id, a.before, a.after, a.reason, a.created_at, u.display_name as actor, t.display_name as target
      from sys.audit_log a left join core.users u on u.id = a.actor_user_id left join core.users t on t.id::text = a.entity_id
      where a.entity_type = ${ENTITY} order by a.created_at desc, a.id desc limit 200`;
    return c.json({ staff, history, me: c.get('userId') });
  }));

  r.post('/staff', async (c) => {
    adminOnly(c);
    const input = parse(z.object({ email: z.string().trim().toLowerCase().email().max(254), role, note, reason }), await body(c));
    return as(db, c, async (tx) => {
      const [u] = await tx`select id, archived_at from core.users where lower(email) = ${input.email}`;
      if (!u || u.archivedAt) fail(404, 'no_account');   // the person signs up on the site first
      const [had] = await tx`select role, note, archived_at, row_version from core.platform_staff where user_id = ${u.id} for update`;
      if (had && !had.archivedAt) fail(409, 'already_staff');
      const [row] = had
        ? await tx`update core.platform_staff set role = ${input.role}, note = ${input.note}, archived_at = null where user_id = ${u.id} returning user_id, role, note, archived_at, row_version`
        : await tx`insert into core.platform_staff (user_id, role, note) values (${u.id}, ${input.role}, ${input.note}) returning user_id, role, note, archived_at, row_version`;
      await audit(tx, c, { action: 'staff.add', entityType: ENTITY, entityId: u.id, before: had ? snap(had) : null, after: snap(row), why: input.reason, risky: true });
      await mail(tx, c, u.id, 'email.staff_added', { role: row.role, note: input.reason });
      if (row.role === 'admin') await tellAdmins(tx, c, u.id, 'added');
      return c.json({ member: row }, 201);
    });
  });

  /* the one being changed, locked; not yourself; the admins, locked too, so two admins can't demote each other at once */
  const target = async (tx, c, rowVersion) => {
    const id = parse(uuid, c.req.param('userId'));
    if (id === c.get('userId')) fail(409, 'self');
    await tx`select user_id from core.platform_staff where role = 'admin' and archived_at is null order by user_id for update`;
    const [s] = await tx`select user_id, role, note, archived_at, row_version from core.platform_staff where user_id = ${id} for update`;
    if (!s || s.archivedAt) fail(404, 'not_found');
    if (s.rowVersion !== rowVersion) fail(409, 'changed', { rowVersion: s.rowVersion });   // someone else saved first
    return s;
  };
  const lastAdmin = async (tx, s) => {
    if (s.role !== 'admin') return;
    const [{ n }] = await tx`select count(*)::int as n from core.platform_staff where role = 'admin' and archived_at is null and user_id <> ${s.userId}`;
    if (!n) fail(409, 'last_admin');
  };

  r.put('/staff/:userId', async (c) => {
    adminOnly(c);
    const input = parse(z.object({ role, note, reason, rowVersion: version }), await body(c));
    return as(db, c, async (tx) => {
      const s = await target(tx, c, input.rowVersion);
      if (s.role === input.role && (s.note ?? null) === input.note) fail(422, 'unchanged');
      if (input.role !== 'admin') await lastAdmin(tx, s);
      const [row] = await tx`update core.platform_staff set role = ${input.role}, note = ${input.note} where user_id = ${s.userId}
                             returning user_id, role, note, archived_at, row_version`;
      await audit(tx, c, { action: 'staff.change', entityType: ENTITY, entityId: s.userId, before: snap(s), after: snap(row), why: input.reason, risky: s.role !== row.role });
      if (s.role !== row.role) await mail(tx, c, s.userId, 'email.staff_role_changed', { role: row.role, fromRole: s.role, note: input.reason });
      if (s.role !== 'admin' && row.role === 'admin') await tellAdmins(tx, c, s.userId, 'promoted');
      return c.json({ member: row });
    });
  });

  /* the database makes the code, keeps its SHA-256 and writes the history and the emails, which do not have it */
  r.post('/staff/:userId/setup-code', async (c) => {
    adminOnly(c);
    const id = parse(uuid, c.req.param('userId')), input = parse(z.object({ reason, clear: z.boolean().default(false) }), await body(c));
    return as(db, c, async (tx) => {
      const [made] = await tx`select * from core.new_staff_code(${id}, ${input.clear}, ${input.reason}, ${adminLink})`;
      c.header('Cache-Control', 'no-store');
      return c.json({ code: made.code, expiresAt: made.expiresAt }, 201);
    });
  });

  r.delete('/staff/:userId', async (c) => {
    adminOnly(c);
    const input = parse(z.object({ reason, rowVersion: version }), await body(c));
    return as(db, c, async (tx) => {
      const s = await target(tx, c, input.rowVersion);
      await lastAdmin(tx, s);
      const [row] = await tx`update core.platform_staff set archived_at = now() where user_id = ${s.userId} returning user_id, role, note, archived_at, row_version`;
      await audit(tx, c, { action: 'staff.remove', entityType: ENTITY, entityId: s.userId, before: snap(s), after: snap(row), why: input.reason, risky: true });
      await mail(tx, c, s.userId, 'email.staff_removed', { note: input.reason });
      return c.json({ member: row });
    });
  });
}
