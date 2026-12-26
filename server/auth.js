/* Who is asking. Better Auth (server/better-auth.js) answers from its session cookie or a Bearer token; the user's id
   is a core.users id, which every query then hands to the database (withCtx) for Row Level Security.
   Signing in and out are Better Auth's own endpoints under /api/auth/* (see docs/API.md). */
import { Hono } from 'hono';
import { PAYMENTS } from './lib/offers.js';
import { z } from 'zod';
import { PHONE } from './better-auth.js';
import { withCtx } from './db.js';
import { fail } from './lib/errors.js';
import { parse } from './lib/http.js';
import { payoutsOpen, plansOpen, pmsOpen } from './lib/switches.js';
import { opens, siteOf } from './lib/partner-site.js';
import { ensureProfile } from './lib/profile.js';
import { teamBell } from './lib/shop-bell.js';
import { render } from './messages.js';

/** Middleware: sets c.get('userId') to the signed-in user, or null. authOf(c): the Better Auth of the site the request came
    to. A session made on the other site, or a route the shop site does not serve, counts as not signed in (lib/partner-site.js).
   When the sign-in cannot be checked (the database is away), nobody is told they are signed out: 503 unavailable, and the cookie
   stays. What answers alike for everyone goes on. worker: gives an account that has no profile one (lib/profile.js) */
const FOR_ANYONE = new Set(['/api/health', '/api/config', '/api/sign-in-methods']);
const CARRIES = /chounngang\.session_token=/;   // a visitor who never signed in needs no looking up
const refused = (e) => { const status = e?.statusCode ?? (typeof e?.status === 'number' ? e.status : 500); return status >= 400 && status < 500; };
const KNOWN = 10_000;
export const session = (authOf, partner = null, { worker = null, log = console } = {}) => { const known = new Set(); return async (c, next) => {
  let got = null;
  try {
    if (CARRIES.test(c.req.header('cookie') || '') || c.req.header('authorization')) got = await authOf(c).api.getSession({ headers: c.req.raw.headers });
    const id = got?.user?.id;
    if (id && worker && !known.has(id)) {
      if (await ensureProfile(worker, id, c.req.raw.headers)) log.warn?.('auth: an account had no profile, made one');
      if (known.size >= KNOWN) known.clear();
      known.add(id);
    }
  } catch (e) {
    if (!refused(e) && !FOR_ANYONE.has(c.req.path)) { c.header('retry-after', '5'); return c.json({ error: 'unavailable' }, 503); }
    got = null;
  }
  const s = got && opens(siteOf(c, partner), got.session.signInApp, c.req.path) ? got : null;
  c.set('userId', s?.user?.id ?? null);
  c.set('sessionId', s?.session?.id ?? null);
  c.set('authAt', s?.session?.createdAt ?? null);
  c.set('signInMethod', s?.session?.signInMethod ?? null);   // the shop site takes strong ones only (lib/shop-sign-in.js)
  c.set('userEmail', s?.user?.email?.toLowerCase() ?? null);   // the account's own address: mail to another is limited (QA L16)   // when this sign-in happened: risky work wants a recent one (lib/reauth.js)
  await next();
}; };

export function meRoutes(sql, worker, auth, { devLogin = false, siteUrl = 'http://localhost:5192', partnerUrl } = {}) {
  const r = new Hono();

  /* who is signed in: { user: null } when nobody is (not an error: every page load asks) */
  r.get('/me', (c) => (!c.get('userId') ? c.json({ user: null, shops: [] }) : withCtx(sql, { userId: c.get('userId') }, async (tx) => {
    const [me] = await tx`select id, email, phone, display_name, first_name, last_name, country_code, language, currency, licence_type from core.users where id = ${c.get('userId')}`;
    /* on the shop site: how this account signs in there. Signed in with a code alone, it hears only that it has a shop */
    const signIn = c.get('shopSignIn'), setUpFirst = signIn && !signIn.strong;
    const shops = setUpFirst ? [] : await tx`select * from app.my_shops()`;
    const invites = setUpFirst && (signIn.hasShop || signIn.set) ? [] : await tx`select * from app.my_invites()`;   // shops that invited this email to their team (0030)
    return c.json({ user: me ?? null, shops, invites, ...(signIn && { signIn }) });
  })));

  /* an invitation to a shop's team, sent to the signed-in user's email: join it, or say no (0030 app.answer_invite) */
  r.post('/me/invites/:id/:answer{accept|decline}', (c) => {
    if (!c.get('userId')) fail(401, 'not_signed_in');
    const id = parse(z.string().uuid(), c.req.param('id')), accept = c.req.param('answer') === 'accept';
    return withCtx(sql, { userId: c.get('userId') }, async (tx) => {
      const [{ shopId }] = await tx`select app.answer_invite(${id}, ${accept}) as shop_id`;
      await tx`insert into sys.audit_log (shop_id, actor_user_id, action, entity_type, entity_id, risk, program_name)
               values (${shopId}, ${c.get('userId')}, ${accept ? 'shop.team_join' : 'shop.team_decline'}, 'shop.shop_invites', ${id}, 'normal', 'api:me')`;
      const shops = await tx`select * from app.my_shops()`;
      if (accept) {   // the owner and managers hear who joined (the shop's bell, 0037)
        const [u] = await tx`select display_name from core.users where id = ${c.get('userId')}`, role = shops.find((s) => s.shopId === shopId)?.role;
        await teamBell(tx, shopId, 'system', `${u?.displayName || 'สมาชิกใหม่'} เข้าร่วมทีมแล้ว`, role === 'manager' ? 'บทบาท ผู้จัดการ' : 'บทบาท พนักงาน', '/partner/#/team', { managers: true });
      }
      return c.json({ shops, invites: await tx`select * from app.my_invites()` });
    });
  });

  /* the ways to sign in this server offers (Google and LINE only when their keys are set) */
  r.get('/sign-in-methods', (c) => c.json(auth.methods));
  /* what the web app should offer: paying online when booking (off until a payment provider is connected) · partnerUrl: the shop
     site has its own address and sign-in, and siteUrl is the way back (src/apps/shell.js) · pms, plans: only when open
     (lib/switches.js), so a page that is told nothing hides them */
  r.get('/config', (c) => c.json({ payments: PAYMENTS, ...(pmsOpen() && { pms: true }), ...(payoutsOpen() && { payouts: true }), ...(plansOpen().length > 1 && { plans: plansOpen() }), ...(partnerUrl && { partnerUrl, siteUrl: siteUrl.replace(/\/+$/, '') }) }));

  /* dev only: the last sign-in code for an email (?email=) or a phone (?phone=+66...), since nothing is sent yet */
  r.get('/dev/last-code', async (c) => {
    if (!devLogin) fail(404, 'not_found');
    const phone = c.req.query('phone');
    const to = phone ? parse(z.string().regex(PHONE), phone) : parse(z.string().email(), c.req.query('email'));
    const [row] = await worker`select payload->>'code' as code, created_at from sys.outbox
                               where event_type = ${phone ? 'sms.sign_in_code' : 'email.sign_in_code'} and payload->>'to' = ${to} order by id desc limit 1`;
    return row ? c.json(row) : fail(404, 'no_code');
  });

  /* dev only: the emails waiting in or sent from the outbox, as the reader would see them (nothing is sent) */
  r.get('/dev/emails', async (c) => {
    if (!devLogin) fail(404, 'not_found');
    const rows = await worker`select id, event_type, payload->>'to' as to, created_at, published_at, attempts, last_error
                              from sys.outbox where event_type like 'email.%' order by id desc limit 30`;
    return c.html(`<!doctype html><meta charset="utf-8"><title>อีเมลในเครื่องทดลอง</title><body style="font-family:sans-serif;padding:20px">
      <h1>อีเมลล่าสุด (เครื่องทดลอง)</h1><table cellpadding="6">${rows.map((x) => `<tr><td><a href="/api/dev/emails/${x.id}">#${x.id}</a></td><td>${x.eventType}</td><td>${String(x.to).replace(/</g, '&lt;')}</td>
      <td>${x.publishedAt ? 'ส่งแล้ว' : x.lastError ? `พลาด: ${x.lastError.replace(/</g, '&lt;')}` : 'รอส่ง'}</td><td>${x.createdAt.toISOString()}</td></tr>`).join('')}</table>`);
  });
  r.get('/dev/emails/:id', async (c) => {
    if (!devLogin) fail(404, 'not_found');
    const [row] = await worker`select event_type, payload from sys.outbox where id = ${parse(z.coerce.number().int(), c.req.param('id'))} and event_type like 'email.%'`;
    if (!row) fail(404, 'not_found');
    const m = render(row.eventType, row.payload, { siteUrl, partnerUrl });
    return c.req.query('text') ? c.text(`${m.subject}\n\n${m.text}`) : c.html(m.html);
  });

  return r;
}
