/* What every admin hears of (KickRent spec 3.13 no. 2, 5, 6; 0140), by email and in the bell: a refund the provider says nothing of for over a day, once a day for all of
   them until it is known; the day's cap reached, with what went back today and how many wait; somebody added to the team or given another role, whichever role. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { render } from '../messages.js';
import { tellAdmins } from '../pay/alerts.js';
import { SKIP } from './hold-world.js';
import { refundWorld } from './refund-world.js';

let R, w, mock;
before(async () => { if (SKIP) return; R = await refundWorld(); ({ w, mock } = R); });
after(async () => { if (SKIP) return; await R.close(); });
const quiet = () => R.past(async (tx) => { await tx`update pay.team_alerts set sent_at = clock_timestamp() - interval '2 hours', created_at = created_at - interval '25 hours'`; await tx`update pay.undecided set told_at = coalesce(told_at, created_at), over_at = coalesce(over_at, created_at)`; });
/* refunds other tests left without an answer are not this one's */
const T = (name, fn) => test(name, { skip: SKIP }, async () => { await R.clear(); await R.past((tx) => tx`update pay.fee_refund_sends set first_sent_at = clock_timestamp() where status in ('sending', 'sent', 'unknown')`); mock.always(null); mock.take(); await quiet(); await fn(); });
const mark = async () => (await w.owner`select clock_timestamp() as t`)[0].t, SITE = { siteUrl: 'https://example.test' };
const admins = () => w.owner`select u.id, u.email, u.language from core.platform_staff p join core.users u on u.id = p.user_id where p.role = 'admin' and p.archived_at is null and u.archived_at is null order by u.id`;
/** what every admin was sent of this kind since: { payload, bell } of each, the same for all of them */
const told = async (from, kind) => {
  await tellAdmins(w.worker); const all = await admins(), m = await w.owner`select aggregate_id, payload from sys.outbox where event_type = 'email.staff_money_alert' and payload->>'kind' = ${kind} and created_at >= ${from} order by id`, b = await w.owner`select user_id, title, body from core.notifications where event = ${`money_${kind}`} and created_at >= ${from} order by id`;
  for (const a of all) assert.deepEqual([m.filter((x) => x.aggregateId === a.id).length, b.filter((x) => x.userId === a.id).length], [m.length / all.length, m.length / all.length], 'every admin, both ways');
  const [one] = all; return m.filter((x) => x.aggregateId === one.id).map((x, i) => ({ payload: x.payload, bell: b.filter((y) => y.userId === one.id)[i] }));
};
const both = (type, payload) => ['th', 'en'].map((lang) => { const m = render(type, { ...payload, lang }, SITE), t = `${m.subject}\n${m.text}`; assert.doesNotMatch(t, /undefined|null|\b[a-z]+_[a-z]+\b/); return t; });
const later = (hours) => R.past((tx) => tx`update pay.team_alerts set created_at = created_at - make_interval(hours => ${hours}), sent_at = sent_at - make_interval(hours => ${hours}) where kind = 'no_result'`);
const sentAgo = (b, secs) => R.past((tx) => tx`update pay.fee_refund_sends set first_sent_at = clock_timestamp() - make_interval(secs => ${secs}) where booking_id = ${b.id}`);

T('no result of a refund for over a day: one email a day for all of them, until it is known', async () => {
  const from = await mark(), [a, b, c] = await R.owedMany(3); for (const x of [a, b, c]) await R.run(x); assert.deepEqual((await Promise.all([a, b, c].map(R.states))).flat(), ['sent', 'sent', 'sent']); mock.take();
  await sentAgo(a, 86_390); await sentAgo(b, 3600); assert.deepEqual(await told(from, 'no_result'), [], 'not a day yet');
  await sentAgo(a, 86_400); await sentAgo(b, 90_000); const one = await told(from, 'no_result'); assert.equal(one.length, 1); assert.deepEqual([one[0].payload.count, one[0].payload.items.map((i) => i.ref).sort()], [2, [a.ref, b.ref].sort()]); for (const t of both('email.staff_money_alert', one[0].payload)) assert.ok(t.includes(a.ref) && t.includes(b.ref) && t.includes('฿30'));
  /* not again that day, whoever looks and however often; one more that is late waits for the next */
  await sentAgo(c, 100_000); await Promise.all(Array.from({ length: 6 }, () => tellAdmins(w.worker))); await later(23); assert.equal((await told(from, 'no_result')).length, 1);
  await later(1); await Promise.all(Array.from({ length: 6 }, () => tellAdmins(w.worker))); const two = await told(from, 'no_result'); assert.equal(two.length, 2); assert.equal(two[1].payload.count, 3);
  /* known, one way or the other: no more of it */
  await R.end(a); await R.end(b); await R.hear(); await R.runner.runOnce(); assert.deepEqual([await R.states(a), await R.states(b)], [['succeeded'], ['succeeded']]); await sentAgo(c, 100_000); await later(24); const three = await told(from, 'no_result'); assert.deepEqual([three.length, three[2].payload.items.map((i) => i.ref)], [3, [c.ref]]);
  await R.end(c); await R.hear(); await R.runner.runOnce(); await later(24); assert.equal((await told(from, 'no_result')).length, 3);
});
T('one that nobody knows went or not is in it too; one stopped for a person, or not sent yet, is not', async () => {
  const from = await mark(), b = await R.owed(); mock.trouble('before', { on: 'refunds' }); await R.run(b); await R.hoursLater(b, 13); await R.run(b); await R.run(b); assert.deepEqual(await R.states(b), ['unknown']); await sentAgo(b, 90_000); const waits = await R.owed(); assert.deepEqual(await R.states(waits), []); assert.deepEqual((await told(from, 'no_result')).map((x) => x.payload.items.map((i) => i.ref)), [[b.ref]]); assert.notEqual(waits.ref, b.ref);
  await R.past((tx) => tx`update pay.fee_refund_sends set stop_reason = 'mismatch' where booking_id = ${b.id}`); await later(24); assert.equal((await told(from, 'no_result')).length, 1); await R.run(waits); assert.deepEqual(await R.states(waits), ['sent']);
});
T('the cap of the day is reached: told at once what went back today, and how many wait', async () => {
  const today = async () => Number((await R.one(w.owner`select coalesce(sum(auto_amount), 0) as n from pay.refund_days where mode = 'mock' and day = pay.today()`)).n), waiting = async () => (await R.one(w.owner`select count(*)::int as n from pay.fee_refund_sends where mode = 'mock' and status = 'needs_approval' and needs_people is null and stop_reason is null`)).n;
  const from = await mark(), cap = await w.set('money.refund_day_cap', (await today()) + 3000), was = await waiting(); try {
    const [a, b, c] = await R.owedMany(3); for (const x of [a, b, c]) await R.run(x); assert.deepEqual((await Promise.all([a, b, c].map(R.states))).flat().sort(), ['needs_approval', 'needs_approval', 'sent']); const n = await today(), all = await told(from, 'approval'), last = all.at(-1);
    assert.equal(Number(all[0].payload.today), n); assert.ok(all[0].payload.waiting > was, 'at the first one, at once'); await R.past((tx) => tx`update pay.team_alerts set sent_at = sent_at - interval '10 minutes' where kind = 'approval'`); const next = (await told(from, 'approval')).at(-1); assert.deepEqual([Number(next.payload.today), next.payload.waiting, all.length], [n, was + 2, 1], last.bell.body);
    const said = `฿${(n / 100).toLocaleString('en-US')}`; for (const t of both('email.staff_money_alert', next.payload)) { assert.ok(t.includes(said), t); assert.match(t, new RegExp(`(รออนุมัติ|cap:) ${was + 2}\\b`)); } assert.match(next.bell.body, /฿[\d,]+\.\d\d/); assert.ok(next.bell.body.includes(String(was + 2)));
    /* another reason to wait for approval says nothing of the cap */
    await quiet(); const two = await mark(); await w.set('money.refund_day_cap', 10_000_000); await w.owner`select pay.alert('approval', 'off_rule', ${`${(await R.sends(b))[0].id}|off_rule`}, 3000, ${b.ref})`; const [o] = await told(two, 'approval'); assert.equal(o.payload.today, undefined); both('email.staff_money_alert', o.payload); assert.match(o.bell.body, /1/);
  } finally { await w.set('money.refund_day_cap', cap); }
});
T('somebody added to the team, or given another role: every admin hears who did it, to whom and which role, whichever role it is', async () => {
  const who = await w.newUser('team'), boss = await R.one(w.owner`select u.id, u.display_name from core.users u where u.email = 'admin@example.com'`);
  const heard = async (from) => { const all = await admins(), m = await w.owner`select event_type, aggregate_id, payload from sys.outbox where event_type in ('email.staff_team_change', 'email.staff_new_admin') and payload->>'whoEmail' = ${who.email} and created_at >= ${from} order by id`, b = await w.owner`select user_id, title, body from core.notifications where event = 'team_change' and body like ${`%${who.email}%`} and created_at >= ${from}`;
    assert.deepEqual(b.map((x) => x.userId).sort(), all.map((x) => x.id).sort(), 'the bell of every admin, once'); assert.deepEqual(m.map((x) => x.aggregateId).sort(), all.map((x) => x.id).filter((id) => id !== who.id).sort(), 'and an email each; whose role it is has one of their own'); assert.equal(new Set(m.map((x) => x.eventType)).size, 1);
    const own = await w.owner`select event_type from sys.outbox where aggregate_id = ${who.id} and event_type in ('email.staff_added', 'email.staff_role_changed') and created_at >= ${from}`; assert.equal(own.length, 1); for (const t of both(m[0].eventType, m[0].payload)) assert.ok(t.includes(who.email) && t.includes(boss.displayName), t); return { type: m[0].eventType, title: b[0].title, body: b[0].body, payload: m[0].payload }; };
  const put = async (role, note = null) => { const v = (await w.adm('/staff')).json.staff.find((x) => x.userId === who.id).rowVersion, r = await w.adm(`/staff/${who.id}`, { method: 'PUT', body: { role, note, reason: 'ปรับหน้าที่', rowVersion: v } }); assert.equal(r.status, 200, r.text); };
  let from = await mark(); const r = await w.adm('/staff', { method: 'POST', body: { email: who.email, role: 'support', reason: 'เข้าทีมใหม่' } }); assert.equal(r.status, 201, r.text); let h = await heard(from); assert.equal(h.type, 'email.staff_team_change'); assert.match(h.title, /support/); assert.ok(h.body.includes(boss.displayName)); assert.equal(h.payload.role, 'support');
  try {
    from = await mark(); await put('admin'); h = await heard(from); assert.equal(h.type, 'email.staff_new_admin'); assert.match(h.title, /support.*admin/);
    from = await mark(); await put('support'); h = await heard(from); assert.deepEqual([h.type, h.payload.fromRole, h.payload.role], ['email.staff_team_change', 'admin', 'support']); assert.match(h.title, /admin.*support/);
    /* a note alone is no change of role */
    from = await mark(); await put('support', 'กะเช้า'); assert.equal((await w.owner`select 1 from core.notifications where event = 'team_change' and created_at >= ${from}`).length, 0);
  } finally { await w.owner`update core.platform_staff set archived_at = now() where user_id = ${who.id}`; }
  /* from the server: nobody is signed in */
  const s = await w.newUser('server'), at = await mark(); await w.owner`select * from core.make_admin_on_server(${s.email}, false, null)`; const bells = await w.owner`select body from core.notifications where event = 'team_change' and body like ${`%${s.email}%`} and created_at >= ${at}`; assert.equal(bells.length, (await admins()).length); assert.match(bells[0].body, /คำสั่งบนเครื่องเซิร์ฟเวอร์|a command on the server/); await w.owner`update core.platform_staff set archived_at = now() where user_id = ${s.id}`;
});
