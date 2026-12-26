/* What is tried at Beam's trial system, one case after another (run.mjs). `auto` runs by itself; the others need a person at Beam's page, who is told each step.
   What Beam did is written down with t.found(name, value), in words and numbers of ours; what it means is in findings.mjs. A case that stops half-way goes on from t.kept.
     t.beam      our own connector (server/pay/beam.js): the one the site uses       t.raw   a request as it is, for what the connector would never send
     t.place()   our own server and database (place.mjs)                             t.pay   the person pays: opens the page and is told what to do there */
import { randomUUID } from 'node:crypto';
import { PATH } from '../../server/pay/webhook.js';

const MIN = 60_000, THB = 100;
const link = (reference, netAmount, more = {}) => ({ order: { currency: 'THB', netAmount, referenceId: reference, description: 'KickRent trial' }, linkSettings: { card: { isEnabled: true }, qrPromptPay: { isEnabled: true } }, collectPhoneNumber: false, collectDeliveryAddress: false, feeType: 'TRANSACTION_FEE', ...more });
/** a new link through the connector, kept under `name` until the case is over → { linkId, url, reference } */
const made = (t, name, baht, minutes = 60) => { if (t.kept[name] && new Date(t.kept[name].until) < t.now() && !['charge', 'scanned', 'wrong'].some((k) => t.kept[k])) delete t.kept[name];   // run out before anybody paid: another
  return t.once(name, async () => {
  const reference = randomUUID(), until = new Date(t.now() + minutes * MIN), l = await t.beam.createLink({ reference, key: randomUUID(), amount: baht * THB, expiresAt: until, description: 'KickRent trial', returnUrl: t.back });
  return { linkId: l.linkId, url: l.url, reference, until: until.toISOString() };
}); };
const statusOf = async (t, linkId) => (await t.beam.readLink(linkId)).status;
/** the payments by this link once `done` says so → the last list */
const charges = (t, linkId, done, how) => t.until(async () => { const { charges: all } = await t.beam.chargesOf({ linkId }); return done(all) ? all : null; }, how);
const paid = (all) => all.find((c) => c.status === 'SUCCEEDED');
/** a refund asked for with the connector → { id } or { kind, code, status }: what our server would have made of it */
const refund = async (t, chargeId, amount, key = randomUUID(), refundId = randomUUID()) => { try { return { id: (await t.beam.refund({ chargeId, amount, refundId, key })).providerRefundId }; } catch (e) { return t.wrong(e); } };
const ended = (t, id, how) => t.until(async () => { const r = await t.beam.readRefund(id); return r.status === 'PENDING' ? null : r; }, how);
const word = (r) => (r.id ? 'taken' : `${r.status ?? ''} ${r.code}`.trim());
const readable = (r) => (r.id ? true : r.kind !== 'unknown');   // a refusal our connector knows. One it does not is held for a person

export const CARDS = {
  good: ['4111 1111 1111 1111', 'ใบที่จ่ายผ่าน'], declined: ['4111 1111 1100 0025', 'ใบที่ธนาคารไม่ให้ผ่าน'], no_refund: ['4000 0076 4000 0003', 'ใบที่จ่ายผ่านแต่คืนเงินไม่ได้'],
  refund_fails: ['4000 0000 0000 5126', 'ใบที่จ่ายผ่านแต่คืนเงินไม่สำเร็จ'], otp: ['4953 2617 3050 9988', 'ใบที่ถามรหัส OTP'],
};

export const CASES = [
  /* ---------- by itself ---------- */
  { id: 'links', auto: true, title: 'สร้าง ถาม และปิดลิงก์', minutes: 1, async run(t) {
    const reference = randomUUID(), until = new Date(t.now() + 60 * MIN), body = (url) => link(reference, 3000, { expiresAt: until.toISOString(), redirectUrl: url, cancelUrl: url });
    const local = await t.raw('POST', 'payment-links', { key: randomUUID(), body: body(t.back) }); t.found('return_to_this_computer', local.status === 201); if (local.status !== 201) t.useBack('https://example.com/');
    const l = await made(t, 'link', 30), r = await t.beam.readLink(l.linkId); t.found('link_read', r.status === 'ACTIVE' && r.amount === 3000 && r.reference === l.reference); t.found('link_time_kept', Math.abs(r.expiresAt - new Date(l.until)));
    const none = await t.beam.chargesOf({ linkId: l.linkId }); t.found('unpaid_link_is_empty', none.paid === 'no' && !none.charges.length); t.found('list_by_reference', (await t.beam.chargesOf({ reference: l.reference })).paid === 'no');
    const from = Date.now(); await t.beam.disableLink(l.linkId, { key: randomUUID() }); const first = await statusOf(t, l.linkId); t.found('closed_at_once', first === 'DISABLED');
    await t.until(async () => (await statusOf(t, l.linkId)) === 'DISABLED', { every: 1000, for: MIN, then: 'close_never' }); t.found('close_took', first === 'DISABLED' ? 0 : Date.now() - from);
    t.found('close_again', word(await t.did(() => t.beam.disableLink(l.linkId, { key: randomUUID() }))));
  } },
  { id: 'keys', auto: true, title: 'กุญแจกันส่งซ้ำ', minutes: 1, async run(t) {
    const key = randomUUID(), one = link(randomUUID(), 3000), a = await t.raw('POST', 'payment-links', { key, body: one }), b = await t.raw('POST', 'payment-links', { key, body: one });
    t.found('same_key_same_link', a.status === 201 && b.status === 201 && a.json.id === b.json.id); t.found('same_key_other_body', t.said(await t.raw('POST', 'payment-links', { key, body: link(randomUUID(), 4000) })));
    const bad = randomUUID(), no = await t.raw('POST', 'payment-links', { key: bad, body: link(randomUUID(), 99) }); t.found('refused_key_again', no.status === 201 ? null : t.said(await t.raw('POST', 'payment-links', { key: bad, body: one })));
    t.keep('old_key', { key, body: one, id: a.json?.id, at: Date.now() });
  } },
  { id: 'amounts', auto: true, title: 'ยอดขั้นต่ำและยอดผิดรูปแบบ', minutes: 1, async run(t) {
    const say = {}, ask = async (name, body) => { say[name] = t.said(await t.raw('POST', 'payment-links', { key: randomUUID(), body })); }, L = (amount, more) => link(randomUUID(), amount, more);
    await ask('100', L(100)); await ask('99', L(99)); await ask('0', L(0)); await ask('-100', L(-100)); await ask('100.5', L(100.5)); await ask('"3000"', L('3000')); await ask('ไม่ใส่ยอด', L(undefined));
    const usd = L(3000); usd.order.currency = 'USD'; await ask('USD', usd); await ask('หมดเวลาไปแล้ว', L(3000, { expiresAt: new Date(t.now() - MIN).toISOString() })); t.found('amounts', say);
  } },
  { id: 'expiry', auto: true, title: 'ลิงก์หมดอายุ', minutes: 2, async run(t) {
    const l = await made(t, 'link', 30, 1.25); await t.pass(new Date(l.until) - t.now() + 1000); const at = Date.now(), first = await statusOf(t, l.linkId);
    if (first !== 'EXPIRED') await t.until(async () => (await statusOf(t, l.linkId)) === 'EXPIRED', { every: 3000, for: 3 * MIN, then: 'expired_never' });
    t.found('expired_after', first === 'EXPIRED' ? 0 : Date.now() - at); t.found('close_expired', word(await t.did(() => t.beam.disableLink(l.linkId, { key: randomUUID() })))); t.found('expired_stays', await statusOf(t, l.linkId));
  } },
  { id: 'lists', auto: true, title: 'รายการบัญชี และเลขที่ไม่มีอยู่', minutes: 1, async run(t) {
    const all = await t.beam.transactions({ limit: 100 }); t.found('list_read', all.unread === 0); t.found('list_unknown_reference', (await t.beam.transactions({ reference: randomUUID() })).total === 0);
    t.found('list_101', t.said(await t.raw('GET', 'transactions?limit=101'))); t.found('list_past_the_end', t.said(await t.raw('GET', `transactions?limit=10&offset=${all.total + 1000}`)));
    const no = { ลิงก์: 'payment-links/nothing00here', เงินที่เข้า: 'charges/ch_nothing00here', การคืน: 'refunds/re_nothing00here' }, said = {}; for (const [k, path] of Object.entries(no)) said[k] = t.said(await t.raw('GET', path)); t.found('not_there', said);
    t.found('refund_of_nothing', word(await refund(t, 'ch_nothing00here', 3000))); t.found('wrong_key', t.said(await t.raw('GET', 'transactions?limit=1', { wrongKey: true })));
  } },
  { id: 'old_key', auto: true, title: 'กุญแจกันส่งซ้ำหลังผ่านไป 12 ชั่วโมง', minutes: 1, later(t) { const k = t.had('keys', 'old_key'); return !k || Date.now() - k.at < 12.2 * 60 * MIN; }, async run(t) {
    const k = t.had('keys', 'old_key'), r = await t.raw('POST', 'payment-links', { key: k.key, body: k.body }); t.found('key_after_12_hours', r.status === 201 ? (r.json.id === k.id ? 'same' : 'new') : t.said(r));
  } },

  /* ---------- with a person ---------- */
  { id: 'card', title: 'จ่ายด้วยบัตรผ่าน แล้วยกเลิก คืนเต็มจำนวนในวันเดียวกัน', minutes: 4, async run(t) {
    const p = await t.place(), b = await t.booked(p, 3);
    if (!t.kept.paid) { await t.pay(b.link, { card: 'good' }); await t.confirmed(p, b); t.keep('paid', true); }
    const c = await p.charge(b), x = await t.beam.readCharge(c.chargeId); t.found('card_paid', { status: x.status, method: x.method }); t.found('link_after_paid', await statusOf(t, b.link.linkId));
    if (!t.kept.closed) { t.found('close_paid', word(await t.did(() => t.beam.disableLink(b.link.linkId, { key: randomUUID() })))); t.keep('closed', true); }
    const rows = await t.until(async () => { const r = await t.beam.transactions({ reference: x.reference }); return r.rows.length || r.unread ? r : null; }, { for: 2 * MIN, then: 'payment_not_in_list' }), pay = rows?.rows.find((r) => r.type === 'PAYMENT');
    if (pay) t.found('card_fee', { gross: pay.gross, fee: pay.fee, vat: pay.vat, net: pay.net });
    if (!t.kept.cancelled) { t.say('', 'ระบบของเรายืนยันการจองแล้ว กำลังยกเลิกและคืนเงินเต็มจำนวนให้ดู…'); await p.cancel(b); t.keep('cancelled', Date.now()); }
    const s = await t.given(p, b, 1); t.found('full_refund', s.map((r) => [r.status, r.amount])); if (s[0].finishedAt && s[0].firstSentAt) t.found('refund_took', s[0].finishedAt - s[0].firstSentAt);
    const back = await t.until(async () => (await t.beam.transactions({ reference: x.reference })).rows.find((r) => ['REFUND', 'VOID'].includes(r.type)) ?? null, { for: 2 * MIN, then: 'refund_not_in_list' });
    if (back) t.found('same_day_refund_is', { type: back.type, gross: back.gross, fee: back.fee, vat: back.vat, net: back.net }); t.found('link_after_refund', await statusOf(t, b.link.linkId));
  } },
  { id: 'declined', title: 'จ่ายไม่ผ่าน จ่ายใหม่ในลิงก์เดิม แล้วคืนบางส่วน 2 ครั้ง', minutes: 6, async run(t) {
    const p = await t.place(), b = await t.booked(p, 5), id = b.link.linkId;
    if (!t.kept.declined) { await t.pay(b.link, { card: 'declined' }); const all = await charges(t, id, (l) => l.some((c) => c.status === 'FAILED'), { waiting: 'รอ Beam บอกว่าไม่ผ่าน' }); t.found('declined', all.find((c) => c.status === 'FAILED').failureCode ?? 'ไม่มีรหัสที่อ่านได้');
      t.found('link_after_declined', await statusOf(t, id)); t.found('booking_after_declined', (await p.read(b)).status); t.keep('declined', true); }
    if (!t.kept.paid) { await t.pay(b.link, { card: 'good' }, { again: true }); await t.confirmed(p, b); t.keep('paid', true); }
    const { chargeId } = await p.charge(b);
    for (const [i, days] of [[1, 4], [2, 3]]) if (!t.kept[`part${i}`]) { t.say('', `เปลี่ยนวันให้สั้นลง ค่าจองลด 30 บาท ระบบของเรากำลังคืนส่วนต่างครั้งที่ ${i}…`); await p.shorter(b, days); await t.given(p, b, i); t.keep(`part${i}`, true); }
    const s = await p.sends(b); t.found('two_parts', s.map((r) => [r.status, r.amount])); t.found('charge_after_parts', (await t.beam.readCharge(chargeId)).status); t.found('link_after_parts', await statusOf(t, id));
  } },
  { id: 'refund_rules', title: 'กติกาการคืนเงินของ Beam', minutes: 3, async run(t) {
    const l = await made(t, 'link', 100); if (!t.kept.charge) { await t.pay(l, { card: 'good' }); t.keep('charge', paid(await charges(t, l.linkId, paid)).chargeId); } const c = t.kept.charge;
    if (!t.kept.one) { const key = randomUUID(), ours = randomUUID(), one = await refund(t, c, 1000, key, ours), again = await refund(t, c, 1000, key, ours); t.found('part_refund', word(one)); if (!one.id) return;
      t.found('same_key_same_refund', again.id ? again.id === one.id : word(again)); const { rows, unread } = await t.beam.movesOf({ chargeId: c }), still = (await t.beam.readRefund(one.id)).status === 'PENDING'; if (still) t.found('waiting_refund_in_list', !!unread || rows.some((r) => r.transactionId === one.id));   // while it waits: is it there to be seen by who looks before sending another?
      const at_once = await refund(t, c, 1000), waits = (await t.beam.readRefund(one.id)).status === 'PENDING'; t.found('one_waited_at_once', waits); t.found('refund_while_one_waits', word(at_once)); t.found('refund_while_one_waits_known', readable(at_once)); t.keep('one', { id: one.id, more: at_once.id ?? null }); }
    const first = await ended(t, t.kept.one.id); t.found('part_refund_ends', first.status); if (t.kept.one.more) await ended(t, t.kept.one.more);
    const gone = t.kept.one.more ? 2000 : 1000;
    if (!t.kept.small) { const small = await refund(t, c, 50); t.found('refund_of_half_a_baht', word(small)); t.keep('small', { id: small.id ?? null }); } if (t.kept.small.id) await ended(t, t.kept.small.id);
    if (!t.kept.over) { const over = await refund(t, c, 10_000 - gone + 1000); t.found('more_than_left', word(over)); t.found('more_than_left_known', readable(over)); t.keep('over', { id: over.id ?? null }); } if (t.kept.over.id) await ended(t, t.kept.over.id);
    const left = 10_000 - gone - (t.kept.small.id ? 50 : 0);
    if (!t.kept.over.id && !t.kept.rest) { const rest = await refund(t, c, left); t.found('the_rest', word(rest)); t.keep('rest', { id: rest.id ?? null }); if (rest.id) await ended(t, rest.id); }
    if (t.kept.rest && !t.kept.rest.id) return;   // still something left: perhaps more than what is in the account at Beam
    const none = await refund(t, c, 1000); t.found('nothing_left', word(none)); t.found('nothing_left_known', readable(none));
  } },
  { id: 'no_refund', title: 'จ่ายผ่าน แต่ Beam ไม่ให้คืน', minutes: 2, async run(t) {
    const l = await made(t, 'link', 30); if (!t.kept.charge) { await t.pay(l, { card: 'no_refund' }); t.keep('charge', paid(await charges(t, l.linkId, paid)).chargeId); }
    const r = await refund(t, t.kept.charge, 3000); t.found('not_allowed', word(r)); t.found('not_allowed_known', readable(r)); if (r.id) { const e = await ended(t, r.id); t.found('not_allowed_ends', `${e.status} ${e.failureCode ?? ''}`.trim()); }
  } },
  { id: 'refund_fails', title: 'คืนเงินไม่สำเร็จ แล้วระบบของเราวางรายการใหม่', minutes: 3, async run(t) {
    const p = await t.place(), b = await t.booked(p, 3); if (!t.kept.paid) { await t.pay(b.link, { card: 'refund_fails' }); await t.confirmed(p, b); t.keep('paid', true); }
    if (!t.kept.cancelled) { t.say('', 'กำลังยกเลิกและส่งคืน ครั้งนี้ต้องคืนไม่สำเร็จ…'); await p.cancel(b); t.keep('cancelled', true); }
    const s = await t.until(async () => { const all = await p.sends(b); return all.some((x) => x.status === 'failed' || x.stopReason || x.status === 'succeeded') ? all : null; }, { for: 5 * MIN, waiting: 'รอผลการคืน' });
    const f = s.find((x) => x.status === 'failed'), r = f?.providerRefundId && await t.beam.readRefund(f.providerRefundId); t.found('refund_fails', r ? `${r.status} ${r.failureCode ?? ''}`.trim() : f ? `ไม่รับตั้งแต่แรก (${f.failReason})` : s[0].status); t.found('refund_fails_ours', s.map((x) => x.status));
  } },
  { id: 'promptpay', title: 'จ่ายด้วยพร้อมเพย์ แล้วคืนเต็มจำนวน', minutes: 4, async run(t) {
    const p = await t.place(), b = await t.booked(p, 3); if (!t.kept.paid) { await t.pay(b.link, { promptpay: true }); await t.confirmed(p, b); t.keep('paid', true); } const c = await p.charge(b); t.found('promptpay_paid', c.method);
    if (!t.kept.part) { const part = await refund(t, c.chargeId, 1000); t.found('promptpay_part', word(part)); t.found('promptpay_part_known', readable(part)); t.keep('part', { id: part.id ?? null }); if (part.id) return; }
    if (!t.kept.cancelled) { await p.cancel(b); t.keep('cancelled', true); } const s = await t.given(p, b, 1); t.found('promptpay_refund', s.map((r) => [r.status, r.amount])); if (s[0].finishedAt && s[0].firstSentAt) t.found('promptpay_refund_took', s[0].finishedAt - s[0].firstSentAt);
  } },
  { id: 'left', title: 'เปิดพร้อมเพย์แล้วทิ้งไว้ ปิดลิงก์ แล้วเงินเพิ่งเข้า', minutes: 4, async run(t) {
    const l = await made(t, 'link', 30); if (!t.kept.scanned) { await t.pay(l, { scan: true }); t.keep('scanned', true); }
    const all = await charges(t, l.linkId, (x) => x.length > 0, { for: MIN, then: 'left_not_seen' }), c = all?.[0]; t.found('left', c?.status ?? 'ไม่มีรายการ'); if (c?.status === 'PENDING') t.found('refund_of_pending', word(await refund(t, c.chargeId, 3000)));
    if (!t.kept.shut) { await t.did(() => t.beam.disableLink(l.linkId, { key: randomUUID() })); const s = await t.until(async () => { const x = await statusOf(t, l.linkId); return x === 'ACTIVE' ? null : x; }, { every: 2000, for: MIN, then: 'close_with_one_waiting_never' }); t.found('close_with_one_waiting', s ?? 'ACTIVE'); t.keep('shut', true); }
    t.found('paid_after_closing', await t.late(l, 'ลิงก์นี้ปิดแล้ว')); t.found('link_paid_after_closing', await statusOf(t, l.linkId));
  } },
  { id: 'left_expired', title: 'เปิดพร้อมเพย์แล้วทิ้งไว้จนลิงก์หมดอายุ แล้วเงินเพิ่งเข้า', minutes: 5, async run(t) {
    const l = await made(t, 'link', 30, 4); if (!t.kept.scanned) { await t.pay(l, { scan: true }); t.keep('scanned', true); }
    t.say('', 'รอให้ลิงก์หมดอายุก่อน (ไม่เกิน 4 นาที) อย่าเพิ่งปิดหน้า Beam'); await t.pass(new Date(l.until) - t.now() + 3000); t.found('left_when_expired', await statusOf(t, l.linkId)); t.found('paid_after_expiry', await t.late(l, 'ลิงก์นี้หมดอายุแล้ว'));
  } },
  { id: 'twice', title: 'ลิงก์เดียว จ่ายสองครั้ง', minutes: 3, async run(t) {
    const l = await made(t, 'link', 30); if (!t.kept.scanned) { await t.pay(l, { scan: 2 }); t.keep('scanned', true); }
    if (!t.kept.pressed) { await t.press(l, 2); t.keep('pressed', true); } await charges(t, l.linkId, paid); await t.pass(10_000); const { charges: all } = await t.beam.chargesOf({ linkId: l.linkId }); t.found('paid_twice', all.filter((c) => c.status === 'SUCCEEDED').length);
  } },
  { id: 'otp', title: 'บัตรที่ถามรหัส OTP: ใส่ผิด แล้วใส่ถูก', minutes: 3, async run(t) {
    const l = await made(t, 'link', 30); if (!t.kept.wrong) { await t.pay(l, { card: 'otp', otp: 'wrong' }); const all = await charges(t, l.linkId, (x) => x.some((c) => c.status === 'FAILED')); t.found('otp_wrong', all.find((c) => c.status === 'FAILED').failureCode ?? 'ไม่มีรหัสที่อ่านได้'); t.keep('wrong', true); }
    await t.pay(l, { card: 'otp', otp: 'right' }, { again: true }); t.found('otp_right', paid(await charges(t, l.linkId, paid)).status);
  } },

  /* ---------- Beam's messages, if wanted ---------- */
  { id: 'messages', extra: true, title: 'รับการแจ้งจริงจาก Beam ผ่านอุโมงค์ชั่วคราว', minutes: 12, async run(t) {
    const p = await t.place(), g = await t.gate(PATH); try {
      const b = await t.booked(p, 3); if (!t.kept.paid) await t.pay(b.link, { card: 'good' });
      const got = await t.until(async () => { const e = await p.events(new Date(g.since)); return e.some((x) => x.event === 'charge.succeeded') && e.some((x) => x.event === 'payment_link.paid') ? e : null; }, { for: 12 * MIN, waiting: 'รอการแจ้งจาก Beam', then: 'messages_never' });
      await t.confirmed(p, b, { ask: false }); t.keep('paid', true); if (!t.kept.cancelled) { await p.cancel(b); t.keep('cancelled', true); await t.given(p, b, 1); } await t.pass(8000);
      t.found('messages', [...new Set((await p.events(new Date(g.since))).map((x) => x.event))].sort()); t.found('messages_read', got ? !g.heard.some((h) => h.status === 401) : false);
      t.found('messages_times', g.gaps()); t.found('messages_from', [...new Set(g.heard.map((h) => h.from).filter(Boolean))]); t.found('messages_wait', g.heard.length ? Math.max(...g.heard.map((h) => h.delay ?? 0)) : null);
    } finally { await g.close(); }
  } },
];
