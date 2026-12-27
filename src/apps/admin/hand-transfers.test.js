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
  const { answeredBy, answeredHTML, apartHTML, askedSay, asking, numberHTML, saysHowMuch, startOut, groupHTML, openedAs, stoppedHTML, sureHTML, saidHTML, sendAsked, together, waitHTML, waiting } = await vite.ssrLoadModule('/src/apps/admin/hand-transfers.js');
  const T = '2026-12-01T03:05:00Z', acc = (id = 'a1', o = {}) => ({ id, name: 'สมชาย ใจดี', bank: 'กสิกรไทย', last4: '1234', nameMatch: true, readyAt: T, opened: null, ...o }), by = (name, o = {}) => ({ by: name, at: T, mine: false, ...o });
  const x = (send, o = {}) => ({ send, state: 'transfer', amount: 3000, ref: '1234.567.890', shop: 'ร้าน', since: T, askedSteps: [], bookedName: 'สมชาย ใจดี', account: acc(), before: null, by: [], mine: false, failed: [], ...o }), d = { owner: { set: true, me: false }, from: null };
  const row = (send, o = {}) => ({ send, ref: '1234.567.890', shop: 'ร้าน', amount: 3000, account: acc(), opened: by('นภา'), outcome: null, endedBy: null, endedAt: null, reason: null, state: 'transfer', ...o }), one = (o) => together([x('s1', o)]).map((g) => groupHTML(g, d)).join('');
  /* a server that wants both: who is asked for, as it knows them now, and what has changed */
  const both = async ({ opened = [], why = [], seen = null, ask = (l) => l, sure = (w) => w, later = null } = {}) => { const log = []; let now = opened; const r = await sendAsked(async (x) => { log.push({ sent: { others: x.others?.map((o) => o.by) ?? null, confirmed: x.confirmed } }); if (later && x.others) now = later; if (now.some((o) => !x.others?.some((y) => y.by === o.by))) throw { code: 'answer_for', body: { opened: now } }; if (why.some((w) => !x.confirmed?.includes(w))) throw { code: 'confirm_needed', body: { why } }; return 'ok'; },
    { seen, ask: async (l) => { log.push({ asked: l.map((o) => o.by) }); return ask(l); }, sure: async (w) => { log.push({ why: w }); return sure(w); } }); return { r, log }; };
  /* asked for, with the answers of a server that takes its time: play(ask, answer) does what a person does meanwhile */
  const held = new Set(), number = { number: '1', name: 'x', items: [{ send: 's1', amount: 6000, ref: 'r' }], total: 6000, apart: [] }, err = (code, status, body = {}) => ({ code, status, body: { error: code, ...body } });
  const asked = async (answers, play, { still = () => true, again } = {}) => { const log = [], wait = []; const a = asking({ id: 'a', held, again, still, reload: () => log.push('list'), show: (as) => log.push(as), done: (o) => log.push(o.x ? 'number' : o.error ? 'told outside' : 'over'), send: (sure) => { log.push(sure ? 'sent again' : 'sent'); return new Promise((ok, no) => { const x = answers.shift(); wait.push(() => (x.number || x.odd ? ok(x) : no(x))); }); } });
    const answer = async () => { wait.shift()?.(); await new Promise((ok) => setTimeout(ok, 0)); }; await play(a, answer); return log; };
  const noAnswer = err('provider_no_answer', 503), stopped = (...why) => err('refund_stopped', 409, { items: why.map((w, i) => ({ send: 's' + i, amount: 1000 * (i + 1), why: w })) }), gone = Object.assign(new TypeError('fetch'), {});
  const plays = { once: await asked([number], async (a, answer) => { a.press(); a.press(); a.press(); await answer(); }), closed: await asked([number], async (a, answer) => { a.press(); a.leave(); await answer(); }), left: await asked([number], async (a, answer) => { a.press(); await answer(); }, { still: () => false }),
    twice: await (async () => { let b; const l2 = []; const l1 = await asked([number], async (a, answer) => { a.press(); a.leave(); b = asking({ id: 'a', held, still: () => true, reload() {}, show: (as) => l2.push(as), done: () => l2.push('number'), send: async () => { l2.push('sent'); return number; } }); await b.press(); await answer(); }); return [l1, l2]; })(),
    retry: await asked([noAnswer, number], async (a, answer) => { a.press(); await answer(); a.press(); await answer(); }), busy: await asked([err('being_transferred', 409), noAnswer, number], async (a, answer) => { for (let i = 0; i < 3; i++) { a.press(); await answer(); } }), stopped: await asked([stopped('disputed')], async (a, answer) => { a.press(); await answer(); }),
    unsure: await asked([gone], async (a, answer) => { a.press(); await answer(); }), odd: await Promise.all([{ items: undefined }, { items: [] }, { total: 18000 }, { total: undefined }, { items: [{ send: 's1', amount: 0 }], total: 0 }, { items: [{ amount: 6000 }] }].map((o) => { const h = new Set(), log = []; return asking({ id: 'a', held: h, still: () => true, reload: () => log.push('list'), show: (as) => log.push(as), done: (x) => log.push(x.x ? 'number' : 'over'), send: async () => ({ ...number, ...o }) }).press().then(() => log); })), empty: await asked([{ odd: true }], async (a, answer) => { a.press(); await answer(); }), other: await asked([err('open_after_yes', 409)], async (a, answer) => { a.press(); await answer(); }), quiet: await asked([err('reauth_cancelled', 403), number], async (a, answer) => { a.press(); await answer(); a.press(); await answer(); }) };
  const two = [by('นภา'), by('ชัย')], out = {
    box: { one: numberHTML(number), apart: numberHTML({ ...number, apart: [{ send: 's2', amount: 12000, ref: '1.1', state: 'held', why: 'disputed' }, { send: 's3', amount: 3000, ref: '1.2', state: 'refunded', why: null }, { send: 's4', amount: 1000, ref: '1.3', state: 'brand_new', why: 'brand_new' }] }), unknown: numberHTML({ ...number, apart: undefined }), two: numberHTML({ ...number, items: [{ send: 'a', amount: 6000 }, { send: 'b', amount: 3050 }], total: 9050 }) },
    says: [number, { ...number, total: '6000' }].map(saysHowMuch), start: [startOut([{ send: 'a', state: 'transfer' }, { send: 'b', state: 'held' }, { send: 'c', state: 'refunded' }]), startOut([{ send: 'b', state: 'refunded' }]), startOut([{ send: 'a' }, { send: 'b' }])],
    of: (() => { const l = [row('s1'), row('s2', { opened: by('ฉัน', { mine: true }), state: 'held', amount: 12000 }), row('s3', { opened: by('ฉัน', { mine: true }) }), row('s4', { account: acc('a9'), opened: by('ฉัน', { mine: true }) }), row('s5', { outcome: 'sent', opened: by('ฉัน', { mine: true }) })]; const mine = answeredBy(l, 'a1'), all = answeredBy([row('s1'), row('s1', { opened: by('ชัย') }), row('s2')], 'a1'); return [mine.map((x) => x.send), all.map((x) => x.send), answeredHTML(mine), answeredHTML(all.slice(0, 1))]; })(),
    sure: Object.fromEntries([['twice', ['refunded']], ['own', ['not_received']], ['both', ['transferred', 'not_received', 'account_changed']], ['plain', ['account_changed']], ['new', ['brand_new']]].map(([k, w]) => [k, sureHTML(w)])),
    plays, as: [err('http_502', 502), err('http_504', 504), err('busy', 503), {}].map(openedAs), why: Object.fromEntries(['disputed', 'mismatch', 'not_received', 'brand_new_code'].map((w) => [w, stoppedHTML(stopped(w), false)])), many: stoppedHTML(stopped('disputed', 'brand_new_code'), true),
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
test('while the provider is asked: pressed again, it is asked once; the box closed or the page left, the number is dropped and the list read again, and it is not asked for a second time meanwhile', () => {
  assert.deepEqual(at.plays.once, ['asking', 'sent', 'number']); assert.deepEqual(at.plays.closed, ['asking', 'sent', 'list']); assert.deepEqual(at.plays.left, ['asking', 'sent', 'over', 'list']); assert.deepEqual(at.plays.twice, [['asking', 'sent', 'list'], []]);
});
test('no answer from the provider: said in the box, and it may be asked for again there, also once another was said to have it open', () => { assert.deepEqual(at.plays.retry, ['asking', 'sent', 'again', 'asking', 'sent', 'number']); assert.deepEqual(at.plays.busy, ['asking', 'sent', 'busy', 'asking', 'sent again', 'again', 'asking', 'sent again', 'number']); assert.deepEqual(at.plays.quiet, ['asking', 'sent', 'quiet', 'asking', 'sent', 'number']); });
test('not known whether it was opened: never sent again by itself, and the list is read again', () => { for (const k of ['unsure', 'empty']) assert.deepEqual(at.plays[k], ['asking', 'sent', 'list', 'unsure'], k); assert.deepEqual(at.as, ['unsure', 'unsure', 'refused', 'unsure']); assert.deepEqual(at.plays.other, ['asking', 'sent', 'told outside']); });
test('stopped by what the provider said: the list is read again; why, for each when there is more than one, and never a code', () => {
  assert.deepEqual(at.plays.stopped, ['asking', 'sent', 'list', 'stopped']); const words = Object.values(at.why).map(text); assert.equal(new Set(words).size, 4); for (const w of [...words, text(at.many)]) { assert.ok(w.length > 10); assert.doesNotMatch(w, /[a-z]+_[a-z]+|undefined|null/); }
  assert.equal((at.many.match(/<li>/g) ?? []).length, 2); assert.match(text(at.many), /฿10 .*฿20 /);
});
const red = (html) => [...html.matchAll(/<div class="cn-warnbox is-bad">([\s\S]*?)<\/div>/g)].map((m) => text(m[1]));
test('what has changed: that they may have it twice is in red, and so is what the provider has no money of, in words of its own; both when both are so', () => {
  assert.equal(red(at.sure.twice).length, 1); assert.match(red(at.sure.twice)[0], /สองครั้ง/); assert.equal(red(at.sure.own).length, 1); assert.doesNotMatch(text(at.sure.own), /สองครั้ง/); assert.match(red(at.sure.own)[0], /ผู้ให้บริการไม่มีเงินก้อนนี้/); assert.doesNotMatch(at.sure.own, /<ul/);
  assert.equal(red(at.sure.both).length, 2); assert.equal((at.sure.both.match(/<li /g) ?? []).length, 2); assert.deepEqual(red(at.sure.plain), []); assert.deepEqual(red(at.sure.new), []); assert.doesNotMatch(text(at.sure.new), /brand_new/);
});
test('stopped for a person to check, and somebody has its number open: not to be transferred yet, in both lists; with nobody at it, nothing is said of that', () => {
  const YET = /^ ?อย่าเพิ่งโอน รายการนี้หยุดรอคนตรวจ ถ้าโอนไปแล้ว ให้บันทึกว่าโอนแล้ว/; for (const h of [at.heldOpen, at.states.held]) { assert.equal(red(h).length, 1); assert.match(red(h)[0], YET); } for (const h of [at.held, at.theirs, at.ready]) assert.doesNotMatch(text(h), /อย่าเพิ่งโอน/); for (const k of ['refunded', 'refunding']) assert.doesNotMatch(text(at.states[k]), /อย่าเพิ่งโอน/);
});
test('what may be done about it is in one row, with one that stands out at the most; the answers for an account from before are apart from it', () => {
  const rows = (h) => [...h.matchAll(/<div class="cn-prev__acts"[^>]*>([\s\S]*?)<\/div>/g)].map((m) => presses(m[1])); assert.deepEqual(rows(at.ready), [['open']]); assert.deepEqual(rows(at.approve), [['approve']]); assert.deepEqual(rows(at.off), [['open', 'withdraw']]);
  assert.deepEqual(rows(at.old), [ANSWERS]); assert.deepEqual(rows(at.held), []); for (const h of [at.ready, at.approve, at.off]) assert.equal((h.match(/gk-btn--primary/g) ?? []).length, 1);
});
test('the box uses the amount and the refunds that the server gives with the number; what is not to be transferred is in red, each with why', () => {
  const pay = (h) => text(h.match(/<b data-pay>.*?<\/b>/)[0]); assert.equal(pay(at.box.one), '฿60'); assert.deepEqual(red(at.box.one), []); assert.equal(pay(at.box.apart), '฿60'); assert.equal(red(at.box.apart).length, 1); const r = red(at.box.apart)[0]; assert.match(r, /อย่าโอนรายการนี้.*฿120.*โต้แย้ง.*฿30.*คืนผ่านผู้ให้บริการแล้ว.*฿10 .*ต้องบอกผล/); assert.doesNotMatch(r, /brand_new|null|undefined/);
  assert.equal(pay(at.box.two), '฿90.50'); assert.match(text(at.box.two), /รวม 2 รายการ: ฿60 \+ ฿30\.50/); assert.equal(pay(at.box.unknown), '฿60'); assert.match(text(at.box.unknown), /โหลดรายการที่คุณเปิดค้างไว้ไม่สำเร็จ/);
});
test('a number is shown with its amount and its refunds, and they add up; else it is not shown, and the list is read again', () => { assert.equal(at.plays.odd.length, 6); for (const l of at.plays.odd) assert.deepEqual(l, ['asking', 'list', 'odd']); assert.deepEqual(at.says, [true, false]); });
test('failed, and not done: of all that they have the account open for, or of everybody’s when they have none; each is named with its amount before it is sent', () => {
  assert.deepEqual(at.of[0], ['s2', 's3']); assert.deepEqual(at.of[1], ['s1', 's2']); assert.match(text(at.of[2]), /นับทั้ง 2 รายการ.*฿120.*หยุดไว้ ต้องตรวจก่อน.*฿30/); assert.equal(at.of[3], '');
});
test('written down as transferred: of several, what is stopped is put in by hand', () => assert.deepEqual(at.start, [['b', 'c'], [], []]));
