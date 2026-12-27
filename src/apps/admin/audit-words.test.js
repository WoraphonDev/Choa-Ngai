/* Everything the code can write into the history (sys.audit_log) has its word in Thai (audit-words.js). Each place in server/ and deploy/
   that writes there is read here: the actions, the fields and the fixed values it names. A name made from a variable is listed in MADE below
   with what it can be; a new one that is not listed fails, so that whoever writes it says so. What only shows when it runs is looked at by
   the API tests (server/test/hold-world.js). */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ACTION, actionName, camel, FIELD, fieldName, isTyped, SOURCE, valueName, valueText } from './audit-words.js';

const espree = createRequire(import.meta.url)('espree'), ROOT = new URL('../../../', import.meta.url);
/* a part of an action's name that is a variable, as it is written → what it can be */
const MADE = {
  'input.status': { 'application.': ['new', 'contacted', 'approved', 'rejected'], 'area_content.': ['draft', 'reviewed', 'published'] },
  "input.decision === 'approved' ? 'approve' : 'reject'": { 'shop.change_': ['approve', 'reject'] },
  part: { 'business.': ['identity', 'vat', 'payout'] }, verb: { 'business.': ['approve', 'reject'], '.': ['approve', 'reject', 'save', 'recheck', 'end'] },
  "c.req.param('kind')": { 'sponsor.': ['logo', 'image'] },
  status: { 'package.': ['pending', 'published', 'paused', 'withdrawn'], 'tour.': ['pending', 'published', 'paused', 'withdrawn'], 'tour_booking.': ['attended', 'no_show'] },
  'step.kind': { 'booking.': ['picked_up', 'returned', 'no_show'] }, 'now.status': { 'booking.extension_': ['accepted', 'declined', 'sold_out'] },
  name: { 'walk_in.': ['dates', 'out', 'extend', 'return', 'cancel'] },
  act: { 'shop.badge_': ['given', 'warned', 'cleared', 'ended'] },
};
/* a whole action in a variable */
const NAMED = { ACTION: ['shop.contact_text_told'], 'ACTION[step]': ['shop.signal_talk', 'shop.signal_warn'], action: ['question.answer', 'question.answer_removed', 'question.hide'] };
const NEVER = new Set(['business.payout.approve', 'business.payout.reject', 'business.payout.end', 'business.identity.recheck', 'business.identity.end']);   // no such step

const found = { actions: new Map(), fields: new Map(), values: new Map(), sources: new Map() };
const put = (map, name, at) => map.has(name) || map.set(name, at);
const read = (file) => {
  const text = readFileSync(new URL(file, ROOT), 'utf8'); if (!/audit/.test(text)) return;
  const src = (n) => text.slice(...n.range), at = (n) => `${file}:${n.loc.start.line}`;
  const actionsOf = (n) => {
    if (n.type === 'Literal') return [n.value];
    if (n.type === 'ConditionalExpression') return [n.consequent, n.alternate].flatMap((x) => actionsOf(x) ?? []).filter((x) => typeof x === 'string');
    if (n.type === 'TemplateLiteral') return n.quasis.reduce((all, q, i) => {
      const e = n.expressions[i - 1]; if (!i) return [q.value.cooked];
      const before = n.quasis[i - 1].value.cooked, can = MADE[src(e)]?.[before] ?? (e.type === 'ConditionalExpression' ? actionsOf(e) : null);
      assert.ok(can, `${at(n)}: say in MADE what \${${src(e)}} after "${before}" can be`);
      return all.flatMap((a) => can.map((x) => `${a}${x}${q.value.cooked}`));
    }, []);
    if (NAMED[src(n)]) return NAMED[src(n)];
    return null;   // the parameter of a function that passes it on: what is given to that one is read where it is called
  };
  const fieldsOf = (n, key = '') => {
    if (!n) return;
    if (n.type === 'ObjectExpression') { for (const p of n.properties) {
      if (p.type === 'SpreadElement') { fieldsOf(p.argument); continue; }
      const k = p.computed ? null : p.key.name ?? p.key.value; if (k) put(found.fields, k, at(p)); fieldsOf(p.value, k ?? '');
    } return; }
    if (n.type === 'Literal' && typeof n.value === 'string' && key && !isTyped(key)) put(found.values, `${key}=${n.value}`, at(n));
    if (n.type === 'ConditionalExpression') { fieldsOf(n.consequent, key); fieldsOf(n.alternate, key); }
    if (n.type === 'LogicalExpression') { fieldsOf(n.left, key); fieldsOf(n.right, key); }
    if (n.type === 'ArrayExpression') n.elements.forEach((x) => fieldsOf(x, key));
    if (n.type === 'CallExpression' && /\.json$/.test(src(n.callee))) fieldsOf(n.arguments[0]);
  };
  const walk = (n) => {
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && (n.callee.name === 'audit' || (n.callee.name === 'note' && /shop-badge|booking-money/.test(file))) && src(n.arguments[0] ?? n) === 'tx') {
      const rest = n.arguments.slice(2), box = rest.at(-1)?.type === 'ObjectExpression' && rest[0]?.type === 'ObjectExpression' ? rest[0] : null;
      const of = (k) => box?.properties.find((p) => p.key?.name === k)?.value;
      const isAction = (x) => (x.type === 'Literal' && /^[a-z_]+\.[a-z_.]+$/.test(x.value ?? '')) || (x.type === 'TemplateLiteral' && /^[a-z_]+\.$|^[a-z_]+\.[a-z_]*$/.test(x.quasis[0].value.cooked)) || (x.type === 'ConditionalExpression' && isAction(x.consequent));
      const action = box ? of('action') : (rest[0]?.name === 'action' ? rest[0] : rest.find(isAction)) ?? rest[0], names = action && actionsOf(action);
      for (const a of names ?? []) if (/\./.test(a) && !NEVER.has(a)) put(found.actions, a, at(n));
      if (box) { fieldsOf(of('before')); fieldsOf(of('after')); } else rest.slice(rest.indexOf(action) + 1).forEach((x) => { fieldsOf(x.type === 'ObjectExpression' && x.properties.some((p) => p.key?.name === 'actor') ? x.properties.flatMap((p) => (p.type === 'SpreadElement' ? [p.argument.right] : [p])).flatMap((x) => x.properties ?? [x]).find((p) => p.key?.name === 'after')?.value : x); });
    }
    if (n.type === 'TaggedTemplateExpression' && /insert into sys\.audit_log/i.test(src(n.quasi))) {
      for (const [, a] of src(n.quasi).matchAll(/'([a-z_]+\.[a-z_.]+)'/g)) if (!/^(shop|core|booking|tour|content|pay|catalog|ads|sys|msg)\.([a-z_]+s|platform_staff)$/.test(a)) put(found.actions, a, at(n));
      for (const [, s] of src(n.quasi).matchAll(/'((?:api|worker):[a-z-]+)'/g)) put(found.sources, s, at(n));
      n.quasi.expressions.forEach((e) => { fieldsOf(e); for (const a of (e.type === 'ConditionalExpression' && [e.consequent, e.alternate].every((x) => x.type === 'Literal') && actionsOf(e)) || []) { if (/^(api|worker):/.test(a)) put(found.sources, a, at(n)); else if (/^[a-z_]+\.[a-z_]+$/.test(a)) put(found.actions, a, at(n)); } });
    }
    for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); }
  };
  walk(espree.parse(text, { ecmaVersion: 'latest', sourceType: 'module', loc: true, range: true }));
};
for (const f of readdirSync(new URL('server/', ROOT), { recursive: true })) if (f.endsWith('.js') && !f.startsWith('test')) read(`server/${f}`);
for (const f of readdirSync(new URL('deploy/', ROOT))) if (f.endsWith('.sql')) {
  const text = readFileSync(new URL(`deploy/${f}`, ROOT), 'utf8');
  for (const [, a] of text.matchAll(/'((?:shop|pms|booking)\.[a-z_]*(?:launch|rollback)[a-z_]*)'/g)) put(found.actions, a, f);
}
/* the money's own (server/pay) goes through a function of its own, and the database writes some itself: their names as they stand in the text */
for (const [dir, re] of [['server/pay/', /'(payment\.[a-z_]+)'/g], ['db/migrations/', /'((?:payment|staff)\.[a-z_]+)'(?! \|\|)/g]]) for (const f of readdirSync(new URL(dir, ROOT))) for (const [, a] of readFileSync(new URL(`${dir}${f}`, ROOT), 'utf8').matchAll(re)) put(found.actions, a, f);
for (const what of ['made', 'reset', 'used', 'failed']) put(found.actions, `staff.setup_${what}`, '0130_staff_setup_code.sql');
const without = (map, has) => [...map].filter(([k]) => !has(k)).map(([k, at]) => `${k} (${at})`);

test('the places that write the history are found', () => assert.ok(found.actions.size > 150 && found.fields.size > 90 && found.values.size > 20 && found.sources.size > 8, JSON.stringify(Object.fromEntries(Object.entries(found).map(([k, m]) => [k, m.size])))));
test('every action has its word', () => assert.deepEqual(without(found.actions, (a) => Object.hasOwn(ACTION, a)), []));
test('every field has its word', () => assert.deepEqual(without(found.fields, (k) => Object.hasOwn(FIELD, camel(k))), []));
test('every fixed value has its word', () => assert.deepEqual(without(found.values, (kv) => { const [k, ...v] = kv.split('='); return valueName(v.join('='), k) !== null || /[\u0e00-\u0e7f]/.test(v); }), []));
test('every place it is done from has its word', () => assert.deepEqual(without(found.sources, (s) => Object.hasOwn(SOURCE, s)), []));
test('the words are Thai, but for names that are the same in Thai', () => {
  const same = /^(PMS|VAT|LINE|Facebook|Instagram|TikTok|Google|Stripe|passkey)$/;
  for (const words of [ACTION, FIELD]) for (const [k, w] of Object.entries(words)) assert.ok(/[\u0e00-\u0e7f]/.test(w) || same.test(w), `${k}: ${w}`);
});
test('a value inside another is said field by field, and what a person typed stays as typed', () => {
  assert.equal(valueText({ status: 'in_review', discounts: [{ min_days: 7, discountPct: 10 }] }), 'สถานะ: กำลังตรวจ · ส่วนลด: จำนวนวันขั้นต่ำ: 7 · ส่วนลด (%): 10');
  assert.deepEqual([valueText({ amount: 9000 }), valueText(3050, 'amount'), valueText(0, 'refunded'), valueText('re_123', 'refund'), valueText(12000, 'refund'), valueText(5000, 'late_fee_per_hour'), valueText(4, 'quantity'), valueText(true, 'paid')], ['ยอดเงิน: ฿90', '฿30.50', '฿0', 're_123', '฿120', '฿50', '4', 'ใช่'], 'money is kept in satang and shown in baht'); for (const [k, v] of Object.entries(FIELD)) assert.doesNotMatch(v, /สตางค์/, k);
  assert.deepEqual([valueText('draft', 'status'), valueText('draft', 'answerTh'), valueText(null), valueText(true), valueText([], 'reasons')], ['ร่าง', 'draft', '—', 'ใช่', '—']);
  assert.deepEqual([actionName('faq.create'), fieldName('answerTh'), fieldName('insurance_expires_on')], ['เพิ่มคำถามที่พบบ่อย', 'คำตอบไทย', 'พ.ร.บ. หมดอายุ']);
});
