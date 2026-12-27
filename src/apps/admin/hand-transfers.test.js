/* The team's own transfers, as the back office shows them: every state has its words, the answers say whose they are, and what must not be transferred again says so. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PAGE = `
  import { createServer } from 'vite';
  globalThis.localStorage = globalThis.sessionStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  const vite = await createServer({ root: process.cwd(), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false, optimizeDeps: { noDiscovery: true } });
  globalThis.location = new URL('http://localhost/?data=local');
  const { askedSay, groupHTML, saidHTML, sendAsked, together, waitHTML, waiting } = await vite.ssrLoadModule('/src/apps/admin/hand-transfers.js');
  const T = '2026-12-01T03:05:00Z', acc = (id = 'a1', o = {}) => ({ id, name: 'สมชาย ใจดี', bank: 'กสิกรไทย', last4: '1234', nameMatch: true, readyAt: T, opened: null, ...o }), by = (name, o = {}) => ({ by: name, at: T, mine: false, ...o });
  const x = (send, o = {}) => ({ send, state: 'transfer', amount: 3000, ref: '1234.567.890', shop: 'ร้าน', since: T, askedSteps: [], bookedName: 'สมชาย ใจดี', account: acc(), before: null, by: [], mine: false, failed: [], ...o }), d = { owner: { set: true, me: false }, from: null };
  const row = (send, o = {}) => ({ send, ref: '1234.567.890', shop: 'ร้าน', amount: 3000, account: acc(), opened: by('นภา'), outcome: null, endedBy: null, endedAt: null, reason: null, state: 'transfer', ...o }), one = (o) => together([x('s1', o)]).map((g) => groupHTML(g, d)).join('');
  /* a server that wants both: who is asked for, as it knows them now, and what has changed */
  const both = async ({ opened = [], why = [], seen = null, ask = (l) => l, sure = (w) => w, later = null } = {}) => { const log = []; let now = opened; const r = await sendAsked(async (x) => { log.push({ sent: { others: x.others?.map((o) => o.by) ?? null, confirmed: x.confirmed } }); if (later && x.others) now = later; if (now.some((o) => !x.others?.some((y) => y.by === o.by))) throw { code: 'answer_for', body: { opened: now } }; if (why.some((w) => !x.confirmed?.includes(w))) throw { code: 'confirm_needed', body: { why } }; return 'ok'; },
    { seen, ask: async (l) => { log.push({ asked: l.map((o) => o.by) }); return ask(l); }, sure: async (w) => { log.push({ why: w }); return sure(w); } }); return { r, log }; };
  const two = [by('นภา'), by('ชัย')], out = {
    both: await both({ opened: two, why: ['refunded'] }), known: await both({ opened: two, seen: [two[1], { ...two[0], mine: false, others: [] }] }), more: await both({ opened: two, seen: [by('นภา')] }), again: await both({ opened: two, seen: two.map((o) => ({ ...o, at: '2026-12-01T03:06:00Z' })) }), later: await both({ opened: [by('นภา')], why: ['refunded'], later: two }), no: await both({ opened: two, ask: () => null }), unsure: await both({ opened: two, why: ['refunded'], sure: () => null }),
    other: await sendAsked(async () => { throw { code: 'items_changed' }; }, { ask: () => 1, sure: () => 1 }).catch((e) => e.code),
    ready: one(), mine: one({ account: acc('a1', { opened: { ...by('ฉัน', { mine: true }), others: [by('นภา')] } }) }), theirs: one({ account: acc('a1', { opened: { ...by('นภา'), others: [] } }) }), old: one({ account: acc('a2'), before: { ...acc('a1', { last4: '9999' }), opened: { ...by('นภา'), others: [] } } }),
    heldOpen: one({ state: 'held', account: acc('a1', { opened: { ...by('นภา'), others: [] } }) }), held: one({ state: 'held' }),
    oldWait: one({ state: 'wait', account: acc('a2'), before: { ...acc('a1'), opened: { ...by('นภา'), others: [] } } }), oldMine: one({ account: acc('a2'), before: { ...acc('a1'), opened: { ...by('ฉัน', { mine: true }), others: [] } } }),
    entered: one({ state: 'approve', account: acc('a1', { mayApprove: false, enteredBy: 'ฉัน', enteredReason: 'โทรคุยแล้ว' }) }), approve: one({ state: 'approve' }), off: one({ canWithdraw: true }), offOpen: one({ canWithdraw: true, account: acc('a1', { opened: { ...by('นภา'), others: [] } }) }),
    said1: ['done', 'failed', 'not-sent'].map((k) => [askedSay(k, [by('นภา')]), askedSay(k, two)]), since: [one(), one({ since: null })], back: saidHTML({ ...row('s1', { outcome: 'sent', endedBy: 'นภา', endedAt: T, reason: 'โอนแล้ว', state: 'account', bounced: { at: T, reason: 'ธนาคารคืนเงิน' } }), key: 'k' }),
    reasons: together([x('s1', { because: 'cancelled' }), x('s2', { because: 'dates_lower' }), x('s3', { because: 'cancelled' })]).map((g) => groupHTML(g, d)).join(''),
    two: together([x('s1'), x('s2', { amount: 2000 }), x('s3', { account: acc('a9') }), x('s4', { state: 'approve' })]).map((g) => g.items.map((i) => i.send)),
    waits: waiting([row('s1'), row('s2', { amount: 2000 }), row('s1', { opened: by('ฉัน', { mine: true }) }), row('s3', { account: acc('a9') }), row('s4', { outcome: 'sent' })]).map((g) => ({ sends: g.items.map((i) => i.send), who: g.by.map((o) => o.by), html: waitHTML(g) })),
    states: Object.fromEntries(['account', 'wait', 'approve', 'transfer', 'held', 'no_booking', 'done', 'refunded', 'refunding', 'closed', 'cancelled'].map((state) => [state, waiting([row('s1', { state })]).map(waitHTML).join('')])),
    said: Object.fromEntries(['sent', 'failed', 'not_sent'].map((outcome) => [outcome, saidHTML({ ...row('s1', { outcome, endedBy: 'นภา', endedAt: T, reason: 'ธนาคารไม่รับ', state: 'refunded' }), key: 'k' })])) };
  await vite.close(); process.stdout.write('\\n' + JSON.stringify(out), () => process.exit(0));`;
let at = {};
before(async () => { const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', PAGE], { cwd: fileURLToPath(new URL('../../..', import.meta.url)), maxBuffer: 1 << 24 }); at = JSON.parse(stdout.trim().split('\n').at(-1)); });
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), presses = (html) => [...html.matchAll(/data-hand="([a-z-]+)"/g)].map((m) => m[1]);
const ANSWERS = ['done', 'failed', 'not-sent'];

test('one transfer is of one account, at one step', () => { assert.deepEqual(at.two, [['s1', 's2'], ['s3'], ['s4']]); assert.match(text(at.reasons), /ยกเลิกการจอง · คืนส่วนต่างเพราะเปลี่ยนวัน ย้ายมา/, 'what each is given back for, once'); });
test('approved in full: its number may be opened; opened, the three answers are there, and who has it open is said', () => {
  assert.deepEqual(presses(at.ready), ['open']); assert.deepEqual(presses(at.theirs), [...ANSWERS, 'open']); assert.match(text(at.theirs), /นภาเปิดเลขไปโอนเมื่อ .* ยังไม่ได้บอกผล.*นับแทนทุกคนที่เปิดไว้/);
  assert.match(text(at.mine), /คุณเปิดเลขไปโอน.*นภาเปิดเลขไปโอน.*อย่าโอนซ้ำ.*นับเฉพาะของคุณ/);
});
test('an account from before with no word yet: its own three answers, and the new one is not opened', () => { assert.deepEqual(presses(at.old), ANSWERS); assert.match(at.old, /data-of="before"/); assert.match(text(at.old), /ตอบเรื่องบัญชีเดิมก่อน.*9999.*บัญชีเดิม.*บัญชีใหม่: .*1234/); });
test('who gave the account for the traveller does not approve it: said, with no button', () => { assert.deepEqual(presses(at.entered), []); assert.match(text(at.entered), /ต้องให้ admin คนอื่นอนุมัติ/); assert.deepEqual(presses(at.approve), ['approve']); });
test('outside the rules: may be called off, but not while its number is open', () => { assert.deepEqual(presses(at.off), ['open', 'withdraw']); assert.ok(!presses(at.offOpen).includes('withdraw')); });
test('those with no word yet: one card for an account, each refund and each person once', () => {
  assert.deepEqual(at.waits.map((g) => [g.sends, g.who]), [[['s1', 's2'], ['ฉัน', 'นภา']], [['s3'], ['นภา']]]); assert.match(text(at.waits[0].html), /฿50 2 รายการ/); for (const g of at.waits) assert.deepEqual(presses(g.html), ANSWERS);
});
test('somebody has its number open: said as that, whatever its own step, and never as waiting to be transferred; what the provider gives back, what is stopped or over keeps its own words', () => {
  const words = Object.fromEntries(Object.entries(at.states).map(([k, h]) => [k, text(h).match(/^฿30 (.+?) 1234\.567\.890/)[1]])), OPEN = 'มีคนเปิดเลขไปโอน รอบอกผล', way = ['account', 'wait', 'approve', 'transfer'], rest = Object.entries(words).filter(([k]) => !way.includes(k)).map(([, w]) => w);
  for (const k of way) assert.equal(words[k], OPEN, k); assert.equal(new Set(rest).size, rest.length); assert.ok(![OPEN, 'ต้องให้คนตรวจ'].some((w) => rest.includes(w)));
  for (const h of [at.theirs, at.mine, at.old, at.oldWait]) { assert.match(h, new RegExp(`gk-tag--warn[^>]*><i></i>${OPEN}`)); assert.doesNotMatch(text(h), /รอโอน/); } assert.match(text(at.ready), /อนุมัติครบแล้ว รอโอน/);
  for (const [k, h] of Object.entries(at.states)) assert.equal(/อย่าโอนอีก/.test(h), ['refunded', 'refunding'].includes(k), k);
});
test('for a transfer of another none of the three answers stands out; for one’s own, that it was transferred does', () => {
  const orange = (h) => [...h.matchAll(/<button[^>]*gk-btn--primary[^>]*data-hand="([a-z-]+)"/g)].map((m) => m[1]); for (const h of [at.theirs, at.old, at.waits[1].html]) assert.deepEqual(orange(h), []); assert.deepEqual(orange(at.mine), ['done']); assert.deepEqual(orange(at.waits[0].html), ['done']); assert.deepEqual(orange(at.oldMine), ['done']);
});
test('answered: what was said, by whom, and it may still be written down as transferred', () => { for (const [k, w] of [['sent', 'โอนแล้ว'], ['failed', 'โอนไม่สำเร็จ'], ['not_sent', 'ยังไม่ได้โอน']]) { assert.ok(text(at.said[k]).startsWith(`฿30 ${w}`), k); assert.match(text(at.said[k]), /นภา บอกผล: ธนาคารไม่รับ/); assert.deepEqual(presses(at.said[k]), k === 'sent' ? [] : ['done']); } });
test('answering for others: asked for whom, and what has changed asked too; what was said yes to is sent with the rest', () => {
  assert.deepEqual(at.both, { r: 'ok', log: [{ sent: { others: null, confirmed: null } }, { asked: ['นภา', 'ชัย'] }, { sent: { others: ['นภา', 'ชัย'], confirmed: null } }, { why: ['refunded'] }, { sent: { others: ['นภา', 'ชัย'], confirmed: ['refunded'] } }] });
  assert.deepEqual(at.known, { r: 'ok', log: [{ sent: { others: null, confirmed: null } }, { sent: { others: ['นภา', 'ชัย'], confirmed: null } }] }, 'the same as was shown and asked about: not twice');
});
test('somebody else has it open by then: asked again for all of them, before it is sent again; the rest that was said yes to stays', () => {
  assert.deepEqual(at.more.log.map((l) => Object.keys(l)[0]), ['sent', 'asked', 'sent']); assert.deepEqual(at.more.log[1].asked, ['นภา', 'ชัย']); assert.deepEqual(at.again.log[1].asked, ['นภา', 'ชัย'], 'opened anew since');
  assert.deepEqual(at.later.log.filter((l) => l.asked).map((l) => l.asked), [['นภา'], ['นภา', 'ชัย']]); assert.equal(at.later.r, 'ok'); assert.deepEqual(at.later.log.at(-1).sent, { others: ['นภา', 'ชัย'], confirmed: ['refunded'] });
});
test('closed without a yes: nothing more is sent; any other refusal is passed on', () => { assert.deepEqual([at.no.r, at.no.log.filter((l) => l.sent).length], [null, 1]); assert.deepEqual([at.unsure.r, at.unsure.log.filter((l) => l.sent).length], [null, 2]); assert.equal(at.other, 'items_changed'); });
test('transferred, and its money came back: not shown as transferred alone, with when and why', () => { const t = text(at.back); assert.match(t, /^฿30 โอนแล้ว เงินเด้งกลับ .*เงินเด้งกลับเมื่อ .*: ธนาคารคืนเงิน/); assert.doesNotMatch(at.back, /gk-tag--good/); assert.match(at.said.sent, /gk-tag--good/); assert.doesNotMatch(text(at.said.sent), /เด้งกลับ/); });
test('what is ticked is of one, or of all who have it open', () => assert.deepEqual(at.said1, [['ถามแล้ว เขาโอนรายการนี้ไปแล้ว', 'ถามครบทุกคนแล้ว มีคนโอนรายการนี้ไปแล้ว'], ['ถามแล้ว เขาโอนไม่สำเร็จ', 'ถามครบทุกคนแล้วว่าโอนไม่สำเร็จ'], ['ถามแล้ว เขายังไม่ได้โอน', 'ถามครบทุกคนแล้วว่ายังไม่ได้โอน']]));
test('when it was moved here is said only when it is known', () => { assert.match(text(at.since[0]), /ย้ายมาเมื่อ/); assert.doesNotMatch(text(at.since[1]), /ย้ายมาเมื่อ|—/); });
test('stopped while somebody has its number open: who has it is said, with the three answers, and it is not opened again', () => { assert.deepEqual(presses(at.heldOpen), ANSWERS); assert.match(text(at.heldOpen), /หยุดไว้ ต้องตรวจก่อน.*นภาเปิดเลขไปโอน.*ยังไม่ได้บอกผล/); assert.deepEqual(presses(at.held), []); });
