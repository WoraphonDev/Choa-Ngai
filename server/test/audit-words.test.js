/* หลังบ้าน › ประวัติการแก้ไข in Thai: every status, role and kind the database lets a row of the history's tables have, and the settings by their
   names. Skipped without the three database addresses. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { valueName } from '../../src/apps/admin/audit-words.js';
import { SKIP, world } from './hold-world.js';

let w;
before(async () => { if (!SKIP) w = await world(); });
after(() => w?.close());

test('every state the database knows has its word', { skip: SKIP }, async () => {
  const rows = await w.owner`select c.conrelid::regclass::text as t, a.attname as col, pg_get_constraintdef(c.oid) as def from pg_constraint c
    join lateral unnest(c.conkey) k on true join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k
    join pg_class r on r.oid = c.conrelid join pg_namespace n on n.oid = r.relnamespace
    where c.contype = 'c' and cardinality(c.conkey) = 1 and n.nspname in ('shop', 'booking', 'tour', 'content', 'core', 'ads', 'pay', 'pms')
      and a.attname in ('status', 'role', 'tier', 'outcome', 'entity_type', 'payout_method', 'fuel_policy', 'pms_status', 'cancelled_by', 'raised_by', 'cancel_policy', 'shows_when')`;
  const none = new Set(); let n = 0;
  for (const { t, col, def } of rows) for (const [, v] of def.matchAll(/'([a-z][a-z0-9_]*)'::text/g)) { n++; if (valueName(v, col) === null) none.add(`${t}.${col} ${v}`); }
  assert.ok(n > 60, `${n}`); assert.deepEqual([...none].sort(), []);
});

test('a changed setting is told by its name', { skip: SKIP }, async () => {
  const old = await w.set('company.phone', `+6653${Date.now() % 1e6}`.padEnd(12, '0'));
  const r = await w.adm('/audit?limit=5&q=company.phone'); assert.equal(r.status, 200, r.text);
  assert.equal(r.json.entries[0].about, 'เบอร์โทรทีมงาน');
  assert.ok((await w.adm(`/audit?limit=5&q=${encodeURIComponent('เบอร์โทรทีมงาน')}`)).json.total > 0);
  await w.set('company.phone', old);
});

test('whose account a row about the team is of, by name, and the owner too; a setting kept in satang says that it is money', { skip: SKIP }, async () => {
  const one = await w.newUser('said', { name: `ทดสอบเจ้าของเดิม ${Date.now()}` }), two = await w.newUser('said', { name: `ทดสอบเจ้าของใหม่ ${Date.now()}` }), why = `ทดสอบชื่อในประวัติ ${Date.now()}`, name = async (u) => (await w.owner`select display_name from core.users where id = ${u.id}`)[0].displayName;
  for (const [action, before, after] of [['staff.owner_set', { owner: one.id }, { owner: two.id }], ['staff.remove', { role: 'support' }, { role: 'support' }]]) await w.owner`insert into sys.audit_log (action, entity_type, entity_id, risk, before, after, reason, program_name) values (${action}, 'core.platform_staff', ${two.id}, 'risky', ${w.owner.json(before)}, ${w.owner.json(after)}, ${why}, 'api:admin')`;
  const r = await w.adm(`/audit?limit=5&q=${encodeURIComponent(why)}`); assert.equal(r.status, 200, r.text); const [a, b] = ['staff.owner_set', 'staff.remove'].map((x) => r.json.entries.find((e) => e.action === x));
  assert.deepEqual([a.about, a.before.owner, a.after.owner, b.about, b.after.role, a.programName, !!a.createdAt], [await name(two), await name(one), await name(two), await name(two), 'support', 'api:admin', true]);
  await w.owner`insert into sys.audit_log (action, entity_type, entity_id, risk, before, after, reason, program_name) values ('setting.change', 'sys.settings', 'money.refund_day_cap', 'risky', ${w.owner.json({ value: 0 })}, ${w.owner.json({ value: 100000 })}, ${`${why} เงิน`}, 'api:admin')`;
  const [m] = (await w.adm(`/audit?limit=5&q=${encodeURIComponent(`${why} เงิน`)}`)).json.entries; assert.deepEqual([m.money, typeof m.after.value], [true, 'number']);
});
