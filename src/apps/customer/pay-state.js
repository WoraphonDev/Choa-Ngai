/* Paying the booking fee on the payment provider's page, and what the pages say afterwards (docs/API.md, server/routes/pay-link.js): the same for a
   booking, the difference for new dates, and days added to a rental.
   Only the server says whether money came in. Coming back, or anything in the address, says nothing: the page asks, for a while says
   that it is asking, and then what it knows. */
import { api } from '../../remote.js';
import { LANG, T } from '../../i18n.js';
import { bahtExact, icon } from '../../ui.js';
import { HAND_REFUND_TIME, PART_REFUND_TIME, REFUND_TIME } from '../../data/refund-time.js';
import { lost } from '../../lost.js';

const nap = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
export const TRY_FOR = 40_000, SOON = 4000, SLOW = 20_000;
/** an address to pay at: the provider's (https), or a page of this site's own (the pretend one). Nothing else is opened */
export const payable = (url) => typeof url === 'string' && (/^https:\/\/[^\s/]+\//.test(url) || /^\/(?![/\\])/.test(url));

/** to where it is paid. There may be no address yet: it asks again by itself, as often as it takes up to TRY_FOR, and never makes a second one.
    → 'gone' (the page is on its way) · 'slow' (not yet: they may press again) · 'lost' (the server
    cannot be reached: twice in a row no answer) · 'left' (still() says the page was left). What the server refuses is thrown */
export async function goPay({ id, change, still = () => true, open = (url) => location.assign(url), wait = nap, now = () => performance.now() }) {
  let silent = 0;
  for (const end = now() + TRY_FOR; now() < end; await wait(2000)) {
    let r;
    try { r = await api(`/bookings/${encodeURIComponent(id)}/pay`, { method: 'POST', body: change ? { change } : {} }); } catch (e) { if (!lost(e) || e.code === 'fee_payments_off' || e.code === 'payment_unavailable') throw e; if (!still()) return 'left'; if (++silent === 2) return 'lost'; continue; }   // no answer: asked again, it is the same link
    silent = 0;
    if (!still()) return 'left';
    if (r.state === 'open' && payable(r.url)) { open(r.url); return 'gone'; }
  }
  return 'slow';
}

/** what is known of the money (server facts), asking the provider too when `ask`. null: no answer */
export const factsOf = (id, { change, dates = false, ask = false } = {}) => (ask ? api(`/bookings/${encodeURIComponent(id)}/pay/check`, { method: 'POST', body: change ? { change } : {} })
  : api(`/bookings/${encodeURIComponent(id)}/pay${dates ? '?dates=1' : ''}`)).catch(() => null);

/** what to say while the time to pay still runs, `ms` after the page was opened: 'review' (a person looks at the money) · 'checking' · 'unpaid' (the provider
    answered since, and there was none) · 'slow' (no answer) */
export const phaseOf = (facts, ms) => (facts?.review ? 'review' : ms >= SOON && facts?.answered != null && facts.answered * 1000 < ms ? 'unpaid' : ms >= SLOW ? 'slow' : 'checking');
/** until the next look: quick at first, then seldom. It ends: null after ten minutes (the page looks again when it is looked at) */
export const nextLook = (ms) => (ms < SLOW ? 2000 : ms < 120_000 ? 5000 : ms < 600_000 ? 20_000 : null);

const box = (kind, ic, title, text) => `<div class="cn-warnbox ${kind}" role="status" data-paysay>${icon(ic)}<span><b>${title}</b> ${text}</span></div>`;
export const SAYS = {
  checking: () => box('', 'refresh', T('กำลังตรวจว่าเงินเข้าแล้ว'), T('ใช้เวลาไม่กี่วินาที ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ')),
  unpaid: (until) => box('', 'info', T('ยังไม่มีเงินเข้า'), T('ถ้ายังไม่ได้จ่ายหรือจ่ายไม่ผ่าน กดจ่ายอีกครั้งได้ถึง {time} น. ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ หน้านี้จะเปลี่ยนเองเมื่อเงินเข้า', { time: until })),
  slow: () => box('', 'clock', T('ยังตรวจไม่เสร็จ'), T('ปิดหน้านี้ได้ เราตรวจต่อให้และจะส่งอีเมลบอกผล ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ')),
  slowDates: () => box('', 'clock', T('ยังตรวจไม่เสร็จ'), T('ปิดหน้านี้ได้ เราตรวจต่อให้และจะแจ้งผลที่กระดิ่ง ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ')),   // new dates that run out are told of by the bell alone
  review: () => box('', 'info', T('ได้รับเงินแล้ว ทีมงานกำลังตรวจสอบ'), T('ยังไม่ต้องจ่ายอีก ปิดหน้านี้ได้ แล้วกลับมาดูผลที่หน้านี้')),
  over: () => box('', 'refresh', T('หมดเวลาจ่ายแล้ว'), T('กำลังตรวจว่ามีเงินเข้าหรือไม่ ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำหรือจองใหม่ หน้านี้จะเปลี่ยนเองเมื่อรู้ผล ถ้าปิดหน้านี้ เราจะส่งอีเมลบอกเมื่อมีเงินเข้า')),
  confirmed: () => box('is-good', 'check', T('ยืนยันการจองแล้ว'), T('เราส่งรหัส PIN และใบยืนยันไปที่อีเมลของคุณแล้ว')),
  late: () => box('is-good', 'check', T('ยืนยันการจองแล้ว'), T('เงินของคุณเข้าหลังหมดเวลาจ่าย แต่รถยังว่างอยู่ เราจึงยืนยันให้ และส่งรหัส PIN ไปที่อีเมลของคุณแล้ว')),
  added: () => box('is-good', 'check', T('จองวันที่ต่อเพิ่มแล้ว'), T('ใช้รถคันเดิมต่อได้เลย ไม่มี PIN ใหม่ เราส่งวันคืนรถใหม่ไปที่อีเมลของคุณแล้ว')),
  datesOver: () => box('', 'info', T('ไม่ได้เปลี่ยนวัน'), T('การจองเดิมยังอยู่ครบ ถ้าคุณจ่ายส่วนต่างไปแล้ว ไม่ต้องจ่ายซ้ำ เราจะคืนเงินเต็มจำนวน')),
  dates: () => box('is-good', 'check', T('จ่ายส่วนต่างแล้ว'), T('วันใหม่มีผลแล้ว เราส่งรายละเอียดไปที่อีเมลของคุณ')),
};
/** the last change of dates, once nothing waits (facts: GET …/pay?dates=1): being looked at · over without being paid, said for a day · paid, said to whoever comes back, and beside a
    second payment that goes back: the first one counts. '' when there is nothing to say of it · money: b.feeMoney */
export const datesSay = (x, money, came = false) => (x.review ? SAYS.review() : x.used ? (came || money?.returning || money?.returned ? moneyBox(money) + SAYS.dates() : '')
  : x.linked && !money && (came || (x.ended != null && x.ended < 86_400)) ? SAYS.datesOver() : '');
/** money that came in and is not used for the booking (feeMoney, baht), or that may have: HTML, '' when there is nothing to say */
export const moneyBox = (m, { asked = true } = {}) => {
  if (!m) return '';
  /* "in full" only of all there is: with some of it elsewhere, each says its own amount, and what was sent says what is left */
  const held = m.held || 0, going = m.returning - held, hand = m.hand || 0, handed = m.handed || 0, all = [going, held, m.returned, hand, handed].filter((x) => x > 0).length < 2, rest = going + held + hand;
  const said = (amount, whole, part) => T(all ? whole : part, { amount: bahtExact(amount) }), left = rest > 0 ? ` · ${T('ยังเหลืออีก {amount}', { amount: bahtExact(rest) })}` : '';
  return [
  going > 0 ? box('', 'wallet', T('ได้รับเงินแล้ว กำลังคืนให้คุณ'), said(going, 'คืนเต็มจำนวน {amount} คุณไม่ต้องทำอะไร', 'กำลังคืน {amount} คุณไม่ต้องทำอะไร')) : '',
  held ? box('', 'wallet', T('ได้รับเงินแล้ว กำลังตรวจสอบการคืนเงิน'), T('ทีมงานกำลังตรวจสอบการคืน {amount} คุณไม่ต้องทำอะไร เราจะส่งอีเมลเมื่อส่งเงินคืนแล้ว', { amount: bahtExact(held) })) : '',
  m.returned ? box('is-good', 'wallet', T('ส่งเงินคืนเข้าช่องทางเดิมแล้ว'), said(m.returned, 'เต็มจำนวน {amount} ธนาคารกำลังดำเนินการ', 'ส่งแล้ว {amount} ธนาคารกำลังดำเนินการ') + left) : '',
  hand ? box('', 'wallet', T('ได้รับเงินแล้ว ทีมงานจะโอนคืนให้'), said(hand, 'คืนเต็มจำนวน {amount} เข้าบัญชีธนาคารที่คุณใส่', 'โอนคืน {amount} เข้าบัญชีธนาคารที่คุณใส่')) : '',
  handed ? box('is-good', 'wallet', T('โอนเงินคืนให้คุณแล้ว'), said(handed, 'เต็มจำนวน {amount} เข้าบัญชีที่คุณใส่', 'โอนแล้ว {amount} เข้าบัญชีที่คุณใส่') + left) : '',
  m.checking && asked ? box('', 'refresh', T('กำลังตรวจว่ามีเงินเข้าหรือไม่'), T('ถ้าคุณจ่ายไปแล้ว ไม่ต้องจ่ายซ้ำ ถ้าเราใช้กับการจองนี้ไม่ได้ เราจะคืนเงินเต็มจำนวน และส่งอีเมลบอก ปิดหน้านี้ได้')) : ''].join('');
};
/** when they have money back, in the words of the cancellation's question and email (data/refund-time.js) */
export const refundWords = () => `${T('ถ้าได้ค่าจองคืน:')} ${REFUND_TIME[LANG] ?? REFUND_TIME.en}`;
export const refundTime = ({ hidden = false } = {}) => `<p class="cn-muted cn-small" data-refundtime${hidden ? ' hidden' : ''}>${refundWords()}</p>`;
/** the same of what the team transfers to a bank account (0148) */
export const handTime = () => `<p class="cn-muted cn-small" data-handtime>${HAND_REFUND_TIME[LANG] ?? HAND_REFUND_TIME.en}</p>`;
/** before they press: how much of it the team transfers, as it was paid too long ago to go back the same way. all: every baht of it */
export const handSays = (hand, all) => (hand > 0 ? (all ? T('ทีมงานจะโอนเข้าบัญชีธนาคารที่คุณใส่') : T('{amount} ทีมงานจะโอนเข้าบัญชีธนาคารที่คุณใส่', { amount: bahtExact(hand) })) : '');
/** the same of the difference that new dates send back to their card */
export const partRefundTime = () => `<p class="cn-muted cn-small" data-partrefundtime>${PART_REFUND_TIME[LANG] ?? PART_REFUND_TIME.en}</p>`;
/** the booking fee of a booking that was cancelled: where it is by now, in a line. No reason of ours, and never that they have it. r: { amount, sent, going, held }, no sent when it was only pretended */
export const refundLine = (r) => [
  r.sent ? T('ส่งเงินคืน {amount} เข้าช่องทางเดิมแล้ว ธนาคารกำลังดำเนินการ', { amount: bahtExact(r.sent) }) : '', r.going ? T('กำลังคืนเงิน {amount}', { amount: bahtExact(r.going) }) : '',
  r.held ? T('กำลังตรวจสอบการคืนเงิน {amount}', { amount: bahtExact(r.held) }) : '',
  r.hand ? T('ทีมงานจะโอนคืน {amount} เข้าบัญชีที่คุณใส่', { amount: bahtExact(r.hand) }) : '', r.handed ? T('โอนเงินคืน {amount} เข้าบัญชีของคุณแล้ว', { amount: bahtExact(r.handed) }) : '',
  r.pretend ? T('คืนค่าจอง {amount} (จำลอง ไม่มีเงินจริง)', { amount: bahtExact(r.pretend) }) : '',
].filter(Boolean).join(' · ');
/** the team gave some of it back though the rules did not ask for it (0153): how much, and where it is. g: { amount, sent, going, held, hand, handed } */
export const givenSays = (g) => `${T('ตามเงื่อนไขค่าจองนี้ไม่คืน แต่ทีมงานคืนให้ {amount}', { amount: `<b>${bahtExact(g.amount)}</b>` })} · ${refundLine(g)}`;
/** before they press: where it is paid and with what */
export const howLine = () => `<p class="cn-muted" data-how><span>${T('จ่ายด้วยบัตรหรือพร้อมเพย์ บนหน้าของผู้ให้บริการชำระเงิน')}</span> <span>${T('เสร็จแล้วกลับมาที่เว็บนี้')}</span></p>`;
export const offLine = (linked) => `<div class="cn-warnbox" role="status" data-payoff>${icon('info')}<span>${T('ตอนนี้รับชำระค่าจองไม่ได้ชั่วคราว ลองใหม่ภายหลัง')}${linked ? `${LANG === 'en' ? '.' : ''} ${T('ถ้าคุณจ่ายไปแล้วไม่ต้องจ่ายซ้ำ เราจะตรวจให้')}` : ''}</span></div>`;
/** it took long, or could not be opened. They may have paid before this press, here or in another tab, which this page need not know: said either way */
export const slowWords = () => T('เตรียมหน้าจ่ายเงินนานกว่าปกติ ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ ถ้ายังไม่ได้จ่าย กดจ่ายอีกครั้งได้');
export const notOpened = (words, linked) => `${words || T('เปิดหน้าจ่ายเงินไม่ได้ ลองอีกครั้ง')}${linked ? ` · ${T('ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ')}` : ''}`;
/** signed out on the way back (a bank's app may open another browser): said before they sign in, with nothing of the booking. dates: what comes of new
    dates is not always in an email */
export const backNote = (route, { dates = false } = {}) => (route?.query?.get('back') ? `<p class="cn-muted cn-backnote" data-backnote>${dates ? T('ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ เข้าสู่ระบบด้วยบัญชีที่ใช้จองเพื่อดูผล') : T('ถ้าจ่ายแล้วไม่ต้องจ่ายซ้ำ เข้าสู่ระบบด้วยบัญชีที่ใช้จองเพื่อดูผล ผลจะส่งไปที่อีเมลของคุณด้วย')}</p>` : '');
/** the button while it is on its way, and as it was. Pressed again it does nothing */
/** → back(): it may be pressed again · back(false): as it was, and off until it is known what became of it */
export const waiting = (btn) => { const was = btn.innerHTML; btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.textContent = T('กำลังเตรียมหน้าจ่ายเงิน…'); return (on = true) => { btn.innerHTML = was; btn.disabled = !on; btn.removeAttribute('aria-busy'); }; };
