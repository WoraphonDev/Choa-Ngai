/* MOCKUP, not part of the product. The real booking page (step 3, "ยืนยันการจอง") with its payment section
   swapped for three sketches, A / B / C, built from the kit's own pieces (radioCards, accordion, alert, timeLeft,
   modal). No money moves and nothing is sent: the QR is a sample and the buttons inside the sketches do nothing.
   The bar on top (this file only) switches the sketch, how the price is shown (one price · a fee per way of paying,
   as in the reference · QR cheaper) and the state after booking. */
import * as C from '@gecko-ui-kit/components';
import { modal } from '@gecko-ui-kit/overlays';
import { renderSVG } from 'uqr';
import { store, price, newId } from '/src/store.js';
import { baht, icon } from '/src/ui.js';
import { MODELS } from '/src/data/catalog.js';
import { codeOff, mountExtras, mountMore } from './extras.js';
import { hasVat, onVat, fixWords, sayTotal } from './vat.js';
import { look, onLook, payLook } from './look.js';
import { splitVat } from './tax-doc.js';

const SHOP = 'nimman-wheels', ROUTE = `#/search/${SHOP}/book`;
const QR_OFF = 0.02;          // sample: 2% off when paying by QR (not decided)
/* every way of paying in the reference, with the gateway's own fee as the sample (Omise's price page, Dec 2026:
   r = a share of the amount, flat = baht per payment). Which ways we take and what we charge is not decided. */
const WAYS = [
  { value: 'qr', icon: 'qr', title: 'QR พร้อมเพย์', badge: 'แนะนำ', desc: 'สแกนด้วยแอปธนาคารใดก็ได้ · ไม่ต้องเตรียมเงินค่าเช่าตอนรับรถ', r: 0.0165 },
  { value: 'bank', icon: 'mobile', title: 'Mobile Banking', desc: 'จ่ายในแอปธนาคาร · K PLUS, SCB Easy, Krungthai NEXT, Bualuang, KMA', flat: 10 },
  { value: 'card', icon: 'card', title: 'บัตรเครดิต / เดบิต', desc: 'Visa · Mastercard · JCB · กรอกบัตรในหน้าของผู้ให้บริการชำระเงิน', r: 0.0365 },
  { value: 'wechat', icon: 'scan', title: 'WeChat Pay', desc: 'จ่ายด้วยกระเป๋า WeChat Pay', r: 0.0165 },
  { value: 'alipay', icon: 'scan', title: 'Alipay', desc: 'จ่ายด้วยบัญชี Alipay', r: 0.0365 },
  { value: 'truemoney', icon: 'wallet', title: 'TrueMoney', desc: 'จ่ายด้วยกระเป๋า TrueMoney', r: 0.0265 },
  { value: 'linepay', icon: 'wallet', title: 'LINE Pay', desc: 'จ่ายด้วยบัญชี LINE Pay', r: 0.0365 },
  { value: 'shop', icon: 'pin', title: 'จ่ายที่ร้านตอนรับรถ', badge: 'ยอดนิยม', desc: 'เงินสด โอน หรือพร้อมเพย์ให้ร้านโดยตรง' },
];
const MAIN = ['qr', 'card', 'shop'];
const HOLD_MIN = 60;          // the booking is held for 1 hour today (server/routes/customer.js)
const way = (k) => WAYS.find((w) => w.value === k);
/* the fee as a share of this rent: a flat fee has one too, but only for this amount */
const rateOf = (w, m) => pct(w.flat ? w.flat / m.total : w.r || 0);
const rateText = (w) => (w.flat ? `฿${w.flat} ต่อรายการ` : w.r ? pct(w.r) : 'ไม่มีค่าธรรมเนียม');

/* flow.html: the same sketch inside a booking the visitor makes step by step (flow.js) */
export const FLOW = !!window.MK_FLOW;
const q = new URLSearchParams(location.search);
const st = { v: q.get('v') || 'a', mode: q.get('disc') === '1' ? 'disc' : q.get('mode') || 'flat', ways: q.get('ways') === 'main' ? 'main' : 'all', stage: q.get('stage') === 'qr' ? 'qr' : 'pick', pay: q.get('pay') || 'qr', bar: q.get('bar') !== '0', ref: newId(), get vat() { return hasVat(); } };
if (FLOW) Object.assign(st, { v: 'a', mode: 'fee', ways: 'all', stage: 'pick', bar: false });

/* a cart to book: 1 × Honda PCX 160 at the sample shop, then the booking page */
/* the app has already read the address and the cart by now, so set both and load once more */
if (!FLOW && (store.cart()?.shopId !== SHOP || location.hash !== ROUTE)) {
  store.setCart({ shopId: SHOP, lines: [{ model: 'pcx160', plan: 'flex', qty: 1 }] });
  history.replaceState(null, '', location.pathname + location.search + ROUTE);
  location.reload();
}

/* baht with satang only when there are any (a fee is rarely a whole baht) */
const amt = (n) => `฿${n.toLocaleString('th-TH', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const pct = (r) => `${+(r * 100).toFixed(2)}%`;
const shown = () => WAYS.filter((w) => st.ways === 'all' || MAIN.includes(w.value));
const money = () => {
  const rent = price(store.shop(SHOP), store.search(), store.cart().lines), code = st.code ? codeOff(st.code, rent.total).off : 0;
  const m = { ...rent, total: rent.total - code };   // the fee is worked out on the rent after the code
  const off = st.mode === 'disc' ? Math.round(m.total * QR_OFF) : 0, fee = {}, due = {};
  WAYS.forEach((w) => {
    fee[w.value] = st.mode !== 'fee' ? 0 : w.flat || Math.round(m.total * (w.r || 0) * 100) / 100;
    due[w.value] = m.total + fee[w.value] - (w.value === 'qr' ? off : 0);   // due: what each way of paying comes to
  });
  const online = shown().filter((w) => w.value !== 'shop').map((w) => due[w.value]);
  return { bill: rent, rent: rent.total, code, total: m.total, deposit: m.deposit, off, fee, due, low: Math.min(...online), high: Math.max(...online) };
};
const until = () => new Date(Date.now() + HOLD_MIN * 60e3);
const hhmm = (d) => d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false });

/* ---------- the pieces the three sketches share ---------- */
const options = (m) => {
  const cheapest = st.mode === 'fee' && shown().filter((w) => w.value !== 'shop').sort((x, y) => m.fee[x.value] - m.fee[y.value])[0]?.value;
  return shown().map((w) => ({ value: w.value, icon: w.icon, title: w.title, desc: w.desc,
    badge: w.value === 'qr' && m.off ? `แนะนำ · ลด ${baht(m.off)}` : w.value === cheapest && w.value !== 'qr' ? 'ค่าธรรมเนียมต่ำสุด' : w.badge || '',
    price: w.value === 'shop' ? 'วันนี้ ฿0' : amt(m.due[w.value]) }));
};
/* "+ fee" under the price of each way (the kit's card has one line for the price: the second line is added here) */
const feeLines = (root, m) => {
  if (st.mode !== 'fee') return;
  root.querySelectorAll('.gk-rcard').forEach((card) => {
    const k = card.querySelector('input').value, price = card.querySelector('.gk-rcard__price');
    if (!(k in m.fee) || !price) return;
    price.classList.add('mk-price');
    price.insertAdjacentHTML('beforeend', m.fee[k] ? `<small class="mk-rent">ค่าเช่า ${amt(m.total)}</small><small>+ ${rateOf(way(k), m)} · ${amt(m.fee[k])}</small>` : '<small class="mk-good">ไม่มีค่าธรรมเนียม</small>');
  });
};
/* the documents for this booking: the shop's own for the rent (decided 23 Dec 2026), and ours for the payment fee, if there is one */
const dayOf = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' });
const taxDocs = (m, k, ref, tax) => {
  const s = store.search(), { days, lines, addons } = m.bill, base = { ref, no: '', at: 0, way: way(k).title, tax };
  const shop = { ...base, by: 'shop', off: m.code, code: st.code, total: m.total, deposit: m.deposit,
    items: [...lines.map((l) => ({ name: `ค่าเช่ารถจักรยานยนต์ ${MODELS[l.model].name}${l.qty > 1 ? ` × ${l.qty} คัน` : ''}`, sub: `${dayOf(s.from)} – ${dayOf(s.to)}`, qty: days * l.qty, unit: 'วัน', price: l.total / l.qty / days, total: l.total })),
      ...addons.filter((a) => a.total).map((a) => ({ name: a.label, sub: 'บริการเสริม', qty: 1, unit: 'รายการ', price: a.total, total: a.total }))] };
  const fee = m.fee[k];
  return fee ? [shop, { ...base, by: 'platform', off: 0, total: fee, deposit: 0, items: [{ name: 'ค่าธรรมเนียมการชำระเงิน', sub: `${way(k).title} ${rateOf(way(k), m)}`, qty: 1, unit: 'รายการ', price: fee, total: fee }] }] : [shop];
};
const rentWord = (m) => (m.code ? 'ค่าเช่าหลังส่วนลด' : 'ค่าเช่า');
const trust = (el) => C.alert(el, { tone: 'good', look: 'soft', icon: 'lock', title: 'ข้อมูลบัตรไม่ผ่านเซิร์ฟเวอร์ของเช่าง่าย',
  body: 'ชำระผ่านหน้าของผู้ให้บริการชำระเงินที่ได้มาตรฐาน เราได้รับแค่ผลว่าจ่ายสำเร็จหรือไม่' });
const HOLD = `กันรถไว้ให้ ${HOLD_MIN} นาที`;
const note = (m) => `<p class="cn-demo">${icon('info')}${{
  qr: `QR ขึ้นหลังกดจอง · ${HOLD}`,
  bank: `ยืนยันในแอปธนาคารหลังกดจอง · ${HOLD}${m.fee.bank ? ` · ค่าธรรมเนียมคงที่ ${amt(m.fee.bank)}` : ''}`,
  card: `กรอกบัตรในหน้าของผู้ให้บริการหลังกดจอง · ${HOLD}`,
  shop: `วันรับรถเตรียม ${baht(m.total + m.deposit)} (ค่าเช่า ${baht(m.total)} + มัดจำ ${baht(m.deposit)})`,
}[st.pay] || `ยืนยันในแอป ${way(st.pay).title} หลังกดจอง · ${HOLD}`}</p>`;

/* the QR itself: in the page for C, in the kit's modal (a bottom sheet on phones) for A and B */
const qrHTML = (m) => `<div class="mk-qr">
  <div class="mk-qr__code">${renderSVG('MOCKUP-EASY-RENT-NOT-A-REAL-QR-0000000000', { border: 1 })}<small>ตัวอย่าง ไม่ใช่ QR จริง</small></div>
  <div class="mk-qr__info">
    <div class="mk-qr__top">
      <span class="mk-qr__amt"><small>ยอดที่ต้องชำระ</small><b>${amt(m.due.qr)}</b>${m.off ? `<small class="mk-good">รวมส่วนลด QR ${baht(m.off)} แล้ว</small>` : ''}${m.fee.qr ? `<small>${rentWord(m)} ${amt(m.total)} + ค่าธรรมเนียม ${rateOf(way('qr'), m)} ${amt(m.fee.qr)}</small>` : ''}</span>
      <span data-left></span>
    </div>
    <dl class="cn-kv mk-qr__kv"><div><dt>ผู้รับเงิน</dt><dd>เช่าง่าย (Easy Rent)</dd></div><div><dt>เลขการจอง</dt><dd>${st.ref}</dd></div></dl>
    <ol class="mk-steps"><li>สแกนด้วยแอปธนาคาร แล้วตรวจยอด</li><li>จ่ายแล้วไปหน้าใบยืนยันเอง ไม่ต้องส่งสลิป</li></ol>
    <div class="mk-qr__act">${C.btn('บันทึกรูป QR', { icon: 'download', size: 'sm', attrs: 'data-fl="save"' })}${C.btn('จ่ายแล้ว ตรวจสถานะ', { icon: 'refresh', size: 'sm', attrs: 'data-fl="check"' })}${C.btn('เปลี่ยนวิธีชำระเงิน', { variant: 'ghost', size: 'sm', attrs: 'data-fl="change"' })}</div>
    <p class="mk-qr__hint">${icon('info')}มือถือเครื่องเดียว: บันทึกรูป QR แล้วเปิดในแอปธนาคาร</p>
  </div>
</div>`;
const mountQr = (root) => {
  const end = until();
  C.timeLeft(root.querySelector('[data-left]'), { start: new Date(end - HOLD_MIN * 60e3), end, size: 'sm', overtime: false,
    label: `กันรถไว้ถึง ${hhmm(end)} น.`, words: { left: 'เหลือ', ended: 'หมดเวลา', units: { d: 'ว', h: 'ชม', m: 'น', s: 'วิ' } } });
};
let sheet = null;
const closeSheet = () => { const s = sheet; sheet = null; s?.close?.(); };
const openSheet = () => {
  if (sheet) return;
  sheet = modal({ title: 'สแกนเพื่อชำระเงิน', sub: 'การจองจะยืนยันทันทีที่เงินเข้า', body: C.raw(qrHTML(money())), anchor: document.querySelector('#cn-done') || undefined,
    onMount: (el) => mountQr(el), onClose: () => { sheet = null; if (st.stage === 'qr') { st.stage = 'pick'; paintBar(); } } });
};

/* ---------- A: one list, the price of each way on the right (closest to the reference) ---------- */
/* two groups in one choice: pay now (three ways, the wallets folded, opens in place) and pay later (at the shop).
   Each row says what the fee is as a share of the rent and in baht, and what it comes to */
const FIRST = ['qr', 'bank', 'card'], SHORT = { shop: 'จ่ายที่ร้านตอนรับรถ', card: 'บัตรเครดิต/เดบิต' };
const feeText = (w, m) => (m.fee[w.value] ? `<span class="mk-word">ค่าธรรมเนียม </span><b>${rateOf(w, m)}</b> · ${amt(m.fee[w.value])}` : 'ค่าธรรมเนียม <b>0%</b>');
const sketchA = (box, m, pick) => {
  const all = options(m), wallets = all.filter((o) => !FIRST.includes(o.value) && o.value !== 'shop');
  const list = [...FIRST.map((k) => all.find((o) => o.value === k)).filter(Boolean), ...wallets, all.find((o) => o.value === 'shop')]
    .map((o) => ({ ...o, desc: '', title: SHORT[o.value] || o.title, badge: o.badge === 'ค่าธรรมเนียมต่ำสุด' ? 'ถูกสุด' : o.value === 'shop' ? '' : o.badge, price: amt(m.due[o.value]) }));
  box.innerHTML = `<div class="mk-list" data-rc></div><div data-note>${note(m)}</div><div class="mk-extra" data-more></div>`;
  const rc = box.querySelector('[data-rc]');
  C.radioCards(rc, { label: 'วิธีชำระเงิน', hideLabel: true, name: `mk-pay-${draws}`, value: st.pay, options: list, onChange: pick });
  const cards = Object.fromEntries([...rc.querySelectorAll('.gk-rcard')].map((c) => [c.querySelector('input').value, c]));
  Object.entries(cards).forEach(([k, c]) => {
    c.dataset.way = k;
    if (st.mode === 'fee') c.querySelector('.gk-rcard__price').insertAdjacentHTML('beforeend', `<small class="${m.fee[k] ? '' : 'mk-good'}">${feeText(way(k), m)}</small>`);
  });
  const group = (id, ic, title, sub, ways) => {
    const g = document.createElement('div');
    g.className = 'mk-group'; g.setAttribute('role', 'group'); g.setAttribute('aria-labelledby', `mk-g-${id}`);
    g.innerHTML = `<div class="mk-group__head">${icon(ic)}<b id="mk-g-${id}">${title}</b><small>${sub}</small></div><div class="mk-group__rows"></div>`;
    g.lastElementChild.append(...ways); return g;
  };
  const rest = wallets.map((o) => cards[o.value]), now = FIRST.map((k) => cards[k]).filter(Boolean);
  if (rest.length) {
    const open = () => st.more || wallets.some((o) => o.value === st.pay), btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'mk-others';
    btn.innerHTML = `<span class="mk-otile" aria-hidden="true">${icon('dots')}</span><span><b>ช่องทางอื่น</b> <small>${wallets.map((o) => o.title.replace(' Pay', '')).join(', ')}</small></span>${icon('down')}`;
    const show = () => { btn.setAttribute('aria-expanded', String(!!open())); rest.forEach((c) => { c.hidden = !open(); }); };
    btn.addEventListener('click', () => { if (wallets.some((o) => o.value === st.pay)) return; st.more = !st.more; hold(show); });   // stays open while one of them is picked
    now.push(btn, ...rest); show();
  }
  rc.querySelector('.gk-rcards__list').append(
    group('now', 'zap', 'ชำระทันที', st.mode === 'fee' ? `${rentWord(m)} ${baht(m.total)} + ค่าธรรมเนียม` : 'ยืนยันเมื่อเงินเข้า', now),
    group('later', 'calendar', 'ชำระภายหลัง', 'วันนี้ยังไม่ต้องจ่าย', [cards.shop]));
  mountExtras(box.querySelector('[data-more]'), st, m, paint, (tax) => taxDocs(m, st.pay, st.ref, tax));
};

/* opens something without the browser moving the page to keep what is below it in place: what was pressed stays put */
const hold = (f) => { const e = document.documentElement; e.style.overflowAnchor = 'none'; f(); requestAnimationFrame(() => requestAnimationFrame(() => { e.style.overflowAnchor = ''; })); };
/* ---------- 23 Dec 2026, two layouts of the list above: A short, B all of it on the page ----------
   A: a way is one line, name and fee; what happens next is said once, under the way picked. The amount is in the summary.
   B: a tile per way with its amount and fee, all eight in sight, and the steps of the one picked beside its sum. */
const cardsOf = (box, m, pick, list, more = {}) => {
  C.radioCards(box, { label: 'วิธีชำระเงิน', hideLabel: true, name: `mk-pay-${draws}`, value: st.pay, options: list, onChange: (k) => hold(() => pick(k)), ...more });
  const cards = Object.fromEntries([...box.querySelectorAll('.gk-rcard')].map((c) => [c.querySelector('input').value, c]));
  Object.entries(cards).forEach(([k, c]) => { c.dataset.way = k; }); return cards;
};
const groupOf = (id, title, sub, ways) => { const g = document.createElement('div'); g.className = 'mk-group'; g.setAttribute('role', 'group'); g.setAttribute('aria-labelledby', `mk-g-${id}`);
  g.innerHTML = `<div class="mk-group__head"><b id="mk-g-${id}">${title}</b><small>${sub}</small></div><div class="mk-group__rows"></div>`; g.lastElementChild.append(...ways); return g; };
const WALLETS = ['truemoney', 'linepay', 'wechat', 'alipay'], NOW = [...FIRST, ...WALLETS];
const NEXT = (m) => ({ qr: 'QR ขึ้นหลังกดจอง', bank: 'ยืนยันในแอปธนาคารหลังกดจอง', card: 'กรอกบัตรหลังกดจอง', shop: `วันรับรถเตรียม ${baht(m.total + m.deposit)} รวมมัดจำ` })[st.pay] || `ยืนยันในแอป ${way(st.pay).title}`;
const payShort = (box, m, pick) => {
  const list = [...NOW, 'shop'].map((k) => ({ value: k, icon: way(k).icon, title: SHORT[k] || way(k).title, badge: k === 'qr' ? 'แนะนำ' : '', price: m.fee[k] ? `+${amt(m.fee[k])}` : 'ฟรี' }));
  box.innerHTML = '<div class="mk-short" data-rc></div><div class="mk-more mk-more--rows"></div>';
  const rc = box.querySelector('[data-rc]'), cards = cardsOf(rc, m, (k) => { pick(k); next(); }, list);
  Object.entries(cards).forEach(([k, c]) => { if (m.fee[k]) c.querySelector('.gk-rcard__price').insertAdjacentHTML('beforeend', `<small>${rateOf(way(k), m)}</small>`); else c.querySelector('.gk-rcard__price').classList.add('mk-good'); });
  const btn = document.createElement('button'), rest = WALLETS.map((k) => cards[k]), open = () => st.more || WALLETS.includes(st.pay);
  btn.type = 'button'; btn.className = 'mk-others'; btn.innerHTML = `<span><b>กระเป๋าเงินอื่น</b> <small>TrueMoney, LINE Pay, WeChat, Alipay</small></span>${icon('down')}`;
  const show = () => { btn.setAttribute('aria-expanded', String(!!open())); rest.forEach((c) => { c.hidden = !open(); }); };
  btn.addEventListener('click', () => { if (WALLETS.includes(st.pay)) return; st.more = !st.more; hold(show); }); show();
  const hint = document.createElement('p'); hint.className = 'mk-next'; hint.setAttribute('aria-live', 'polite');
  const next = () => { hint.textContent = `${NEXT(money())}${st.pay === 'shop' ? '' : ` · กันรถไว้ ${HOLD_MIN} นาที`}`; cards[st.pay].after(hint); };
  rc.querySelector('.gk-rcards__list').append(groupOf('now', 'ชำระทันที', 'ค่าธรรมเนียม', [...FIRST.map((k) => cards[k]), btn, ...rest]), groupOf('later', 'ชำระภายหลัง', '', [cards.shop])); next();
  mountMore(box.querySelector('.mk-more'), st, m, paint, (tax) => taxDocs(m, st.pay, st.ref, tax), false);
};
const STEPS = (m) => (st.pay === 'shop' ? ['กดจอง วันนี้ยังไม่ต้องจ่าย', `วันรับรถจ่ายค่าเช่า ${baht(m.total)} เงินสด โอน หรือพร้อมเพย์`, `วางมัดจำ ${baht(m.deposit)} ได้คืนเมื่อคืนรถ`]
  : [`กดจอง ระบบกันรถไว้ ${HOLD_MIN} นาที`, { qr: 'สแกน QR ด้วยแอปธนาคารใดก็ได้', bank: 'เลือกธนาคาร แล้วยืนยันในแอป', card: 'กรอกบัตรในหน้าของผู้ให้บริการ' }[st.pay] || `ยืนยันในแอป ${way(st.pay).title}`, 'เงินเข้าแล้วได้ใบยืนยันทันที ไม่ต้องส่งสลิป']);
const payFull = (box, m, pick) => {
  const list = [...NOW, 'shop'].map((k) => ({ value: k, icon: way(k).icon, title: SHORT[k] || way(k).title, badge: k === 'qr' ? 'แนะนำ' : '', price: amt(m.due[k]) }));
  box.innerHTML = '<div class="mk-full" data-rc></div><div class="mk-pick" data-pick aria-live="polite"></div><div class="mk-more mk-more--cards"></div>';
  const rc = box.querySelector('[data-rc]'), cards = cardsOf(rc, m, (k) => { pick(k); sum(); }, list);
  Object.entries(cards).forEach(([k, c]) => c.querySelector('.gk-rcard__price').insertAdjacentHTML('beforeend', m.fee[k] ? `<small>+${amt(m.fee[k])} (${rateOf(way(k), m)})</small>` : '<small class="mk-good">ไม่มีค่าธรรมเนียม</small>'));
  rc.querySelector('.gk-rcards__list').append(groupOf('now', 'ชำระทันที', `${rentWord(m)} ${baht(m.total)} + ค่าธรรมเนียม`, NOW.map((k) => cards[k])), groupOf('later', 'ชำระภายหลัง', 'วันนี้ยังไม่ต้องจ่าย', [cards.shop]));
  const sum = () => { const x = money(), k = st.pay; box.querySelector('[data-pick]').innerHTML = `<div><b>${SHORT[k] || way(k).title}</b><ol class="mk-steps">${STEPS(x).map((t) => `<li>${t}</li>`).join('')}</ol></div>
    <dl class="sh-sum lk-sum"><div><dt>${rentWord(x)}</dt><dd>${amt(x.total)}</dd></div><div><dt>ค่าธรรมเนียม${x.fee[k] ? ' <small>ไม่คืนเมื่อยกเลิก</small>' : ''}</dt><dd>${amt(x.fee[k])}</dd></div><div class="is-total"><dt>${k === 'shop' ? 'จ่ายที่ร้าน' : 'จ่ายตอนนี้'}</dt><dd>${amt(x.due[k])}</dd></div></dl>`; };
  sum();
  const { base, vat } = splitVat(m.total);
  mountMore(box.querySelector('.mk-more'), st, m, paint, (tax) => taxDocs(m, st.pay, st.ref, tax), true, `ในค่าเช่า ${amt(m.total)} มี VAT <b>${amt(vat)}</b> (ก่อน VAT ${amt(base)})`);
};
/* A+B: as short as A (a way is one line, the wallets fold, the code and the invoice open over the page) with what B says
   (the amount and the fee of every way, the steps of the one picked, the VAT in the rent). The sum is in the summary beside it. */
const payMix = (box, m, pick) => {
  const list = [...NOW, 'shop'].map((k) => ({ value: k, icon: way(k).icon, title: SHORT[k] || way(k).title, badge: k === 'qr' ? 'แนะนำ' : '', price: amt(m.due[k]) }));
  box.innerHTML = '<div class="mk-full mk-mix" data-rc></div><div class="mk-pick" data-pick aria-live="polite"></div><div class="mk-more mk-more--rows mk-more--mix"></div>';
  const rc = box.querySelector('[data-rc]'), cards = cardsOf(rc, m, (k) => { pick(k); steps(); }, list), btn = document.createElement('button'), rest = WALLETS.map((k) => cards[k]);
  Object.entries(cards).forEach(([k, c]) => c.querySelector('.gk-rcard__price').insertAdjacentHTML('beforeend', m.fee[k] ? `<small>+${amt(m.fee[k])} (${rateOf(way(k), m)})</small>` : '<small class="mk-good">ไม่มีค่าธรรมเนียม</small>'));
  btn.type = 'button'; btn.className = 'mk-others'; btn.innerHTML = `<span><b>กระเป๋าเงินอื่น</b> <small>TrueMoney, LINE Pay, WeChat, Alipay</small></span>${icon('down')}`;
  /* folded, the wallet that is picked still shows, and stays until the next fold: hiding it on a pick would move what was pressed */
  const show = () => { btn.setAttribute('aria-expanded', String(!!st.more)); rest.forEach((c) => { const on = c.dataset.way === st.pay; c.hidden = !st.more && !on; c.classList.toggle('is-alone', !st.more && on); }); };
  btn.addEventListener('click', () => { st.more = !st.more; hold(show); }); show();
  const steps = () => { box.querySelector('[data-pick]').innerHTML = `<b>${SHORT[st.pay] || way(st.pay).title}</b><ol class="mk-steps">${STEPS(money()).map((t) => `<li>${t}</li>`).join('')}</ol>`; };
  rc.querySelector('.gk-rcards__list').append(groupOf('now', 'ชำระทันที', `${rentWord(m)} ${baht(m.total)} + ค่าธรรมเนียม`, [...FIRST.map((k) => cards[k]), btn, ...rest]), groupOf('later', 'ชำระภายหลัง', 'วันนี้ยังไม่ต้องจ่าย', [cards.shop])); steps();
  mountMore(box.querySelector('.mk-more'), st, m, paint, (tax) => taxDocs(m, st.pay, st.ref, tax), false, `ในค่าเช่ามี VAT ${amt(splitVat(m.total).vat)}`);
};
sayTotal(() => { const m = money(); return { rent: m.total, fee: m.fee[st.pay] || 0 }; });

/* ---------- B: first when (now / at the shop), then how ---------- */
const sketchB = (box, m, pick) => {
  const now = st.pay !== 'shop';
  box.innerHTML = `<div data-when></div>
    ${now ? '<p class="mk-label">จ่ายด้วย</p><div data-how></div><div data-trust></div>' : `<ul class="cn-terms mk-shoplist">
      <li>${icon('wallet')}<span>เตรียม <b>${baht(m.total)}</b> ค่าเช่า และมัดจำ <b>${baht(m.deposit)}</b> (ได้คืนเมื่อคืนรถ)</span></li>
      <li>${icon('check')}<span>ร้านรับเงินสด โอน หรือพร้อมเพย์</span></li>
      <li class="is-good">${icon('check')}<span>ได้ใบยืนยันและ PIN ทันทีหลังกดจอง</span></li></ul>`}` + note(m);
  C.radioCards(box.querySelector('[data-when]'), { label: 'จ่ายเมื่อไร', hideLabel: true, layout: 'grid', min: 220, name: `mk-when-${draws}`, value: now ? 'now' : 'shop', options: [
    { value: 'now', icon: 'zap', title: 'จ่ายตอนนี้', badge: m.off ? `QR ลด ${baht(m.off)}` : '', desc: 'จบเรื่องค่าเช่าก่อนเดินทาง ถึงร้านรับรถได้เลย', price: m.low !== m.high ? `${amt(m.low)} – ${amt(m.high)}` : amt(m.low) },
    { value: 'shop', icon: 'wallet', title: 'จ่ายที่ร้านตอนรับรถ', badge: 'ยอดนิยม', desc: 'วันนี้ยังไม่ต้องจ่าย', price: 'วันนี้ ฿0' },
  ], onChange: (v) => pick(v === 'shop' ? 'shop' : 'qr') });
  if (!now) return;
  trust(box.querySelector('[data-trust]'));
  C.radioCards(box.querySelector('[data-how]'), { label: 'จ่ายด้วย', hideLabel: true, layout: 'grid', min: 220, name: `mk-pay-${draws}`, value: st.pay, options: options(m).filter((x) => x.value !== 'shop'), onChange: pick });
  feeLines(box.querySelector('[data-how]'), m);
};

/* ---------- C: QR first and open; the QR shows in this very place after booking ---------- */
const sketchC = (box, m, pick) => {
  box.innerHTML = '<div data-rc></div>' + note(m);
  C.radioCards(box.querySelector('[data-rc]'), { label: 'วิธีชำระเงิน', hideLabel: true, name: `mk-pay-${draws}`, value: st.pay, options: options(m), onChange: pick });
  feeLines(box, m);
  if (st.pay !== 'qr') return;
  const panel = document.createElement('div');
  panel.className = 'mk-open';
  panel.innerHTML = st.stage === 'qr' ? qrHTML(m) : `<div class="mk-qr mk-qr--soon">
    <div class="mk-qr__code mk-qr__code--soon">${icon('qr')}<small>QR ขึ้นตรงนี้<br>หลังกดจอง</small></div>
    <div class="mk-qr__info"><ol class="mk-steps"><li>กด "จองให้เสร็จสมบูรณ์" ด้านล่าง</li><li>QR ขึ้นตรงนี้ สแกนด้วยแอปธนาคารภายใน ${HOLD_MIN} นาที</li><li>เงินเข้า ได้ใบยืนยันและ PIN ทันที ไม่ต้องส่งสลิป</li></ol>
    <p class="mk-qr__hint">${icon('lock')}ผู้รับเงินคือ เช่าง่าย (Easy Rent) · ${m.fee.qr ? 'ยกเลิกตามเงื่อนไขด้านซ้าย ได้ค่าเช่าคืนเข้าบัญชีที่จ่าย ไม่รวมค่าธรรมเนียม' : 'ยกเลิกฟรีตามเงื่อนไขด้านซ้าย เงินคืนเข้าบัญชีที่จ่าย'}</p></div></div>`;
  box.querySelector('.gk-rcard').after(panel);
  if (st.stage === 'qr') mountQr(panel);
};

/* ---------- into the real page ---------- */
/* the price summary on the left and the line beside the button follow the choice (and the "QR is cheaper" idea).
   It runs on every change to the page, so it writes only what differs (a write that always happened would call itself for ever) */
const setText = (el, text) => { if (el && el.textContent !== text) el.textContent = text; };
const patchMoney = () => {
  const box = document.querySelector('#cn-money');
  if (!box || !document.querySelector('.mk-pay') || !store.cart()) return;   // booked: the cart is empty while the page is still changing
  const m = money(), k = st.pay, total = m.due[k], now = k === 'shop' ? 0 : total, when = box.querySelectorAll('.cn-money__when dd');
  /* one extra line in the summary: the QR discount, or the fee of the way picked. Its key says which, so it is rewritten only on a change */
  const want = m.off && k === 'qr' ? 'off' : st.mode === 'fee' ? `fee-${k}-${m.fee[k]}` : '', row = box.querySelector('[data-mk-row]');
  if (row && row.dataset.mkRow !== want) row.remove();
  if (want && box.querySelector('[data-mk-row]')?.dataset.mkRow !== want) {
    box.querySelector('dl:not(.cn-money__when)')?.insertAdjacentHTML('beforeend', want === 'off'
      ? `<div class="cn-money__off" data-mk-row="off"><dt>ส่วนลดจ่ายด้วย QR<small>เช่าง่ายลดให้ ${pct(QR_OFF)}</small></dt><dd>−${baht(m.off)}</dd></div>`
      : `<div data-mk-row="${want}"><dt>ค่าธรรมเนียมการชำระเงิน<small>${way(k).title} ${rateOf(way(k), m)}${m.fee[k] ? ' · ไม่คืนเมื่อยกเลิก' : ''}</small></dt><dd>${amt(m.fee[k])}</dd></div>`);
  }
  const wantCode = m.code ? `${st.code}-${m.code}` : '', codeRow = box.querySelector('[data-mk-code]');
  if (codeRow && codeRow.dataset.mkCode !== wantCode) codeRow.remove();
  if (wantCode && box.querySelector('[data-mk-code]')?.dataset.mkCode !== wantCode) {
    const html = `<div class="cn-money__off" data-mk-code="${wantCode}"><dt>ส่วนลด<small>โค้ด ${st.code}</small></dt><dd>−${amt(m.code)}</dd></div>`, fee = box.querySelector('[data-mk-row]');
    if (fee) fee.insertAdjacentHTML('beforebegin', html); else box.querySelector('dl:not(.cn-money__when)')?.insertAdjacentHTML('beforeend', html);
  }
  const dep = box.querySelectorAll('.cn-money__when dt')[2];
  if (dep && !dep.querySelector('small')) dep.innerHTML = 'เงินมัดจำที่ร้าน<small>จ่ายวันรับรถ ได้คืนเมื่อคืนรถ</small>';
  /* free cancellation gives the rent back, not the payment fee (decided 23 Dec 2026) */
  const pol = document.querySelector('#cn-policy .cn-terms'), wantPol = m.fee[k] ? `${k}-${m.fee[k]}` : '', line = pol?.querySelector('[data-mk-pol]');
  if (line && line.dataset.mkPol !== wantPol) line.remove();
  if (pol && wantPol && pol.querySelector('[data-mk-pol]')?.dataset.mkPol !== wantPol) pol.insertAdjacentHTML('beforeend',
    `<li class="is-muted" data-mk-pol="${wantPol}">${icon('info')}<span>ค่าธรรมเนียมชำระเงิน ${amt(m.fee[k])} ไม่คืน</span></li>`);
  setText(box.querySelector('.cn-money__total > b'), amt(total));
  setText(when[0], amt(now));
  setText(when[1], amt(total - now));
  setText(document.querySelector('#cn-paynote'), now ? `ชำระตอนนี้ ${amt(now)}` : `ไม่ต้องชำระตอนนี้ · จ่ายที่ร้าน ${amt(total)}`);
};
let draws = 0;   // each drawing has its own radio group: a list being replaced cannot take the tick from the new one
const paint = () => {
  draws++;
  const real = document.querySelector('#cn-pay');
  if (!real) return;
  const section = real.closest('section');
  section.classList.add('mk-host');
  let box = section.querySelector('.mk-pay');
  if (!box) { box = document.createElement('div'); box.className = 'mk-pay'; section.append(box); }
  /* never redraw the list while its own click is still running: the browser then clears the tick it has just set.
     A keeps its list and only changes the lines around it; B and C change shape, so they redraw once the click is over */
  const pick = (v) => {
    st.pay = v; if (v !== 'qr') st.stage = 'pick';
    closeSheet(); paintBar();
    if (st.v === 'a') { const n = box.querySelector('[data-note]'); if (n) n.innerHTML = note(money()); patchMoney(); return; }
    setTimeout(() => { paint(); box.querySelector(`input[value="${v}"]`)?.focus({ preventScroll: true }); });
  };
  ({ a: FLOW && look() !== 'old' ? { a: payShort, b: payFull, ab: payMix }[payLook()] : sketchA, b: sketchB, c: sketchC })[st.v](box, money(), pick);
  patchMoney();
  if (st.stage === 'qr' && st.pay === 'qr' && st.v !== 'c') openSheet(); else closeSheet();
};

/* the bar: only in the mockup */
const paintBar = () => {
  const steps = document.querySelector('#cn-steps');
  if (!steps || !st.bar) return;
  let bar = document.querySelector('.mk-bar');
  if (!bar) { bar = document.createElement('div'); bar.className = 'mk-bar'; steps.before(bar); }
  bar.innerHTML = `<b>MOCKUP</b>
    <span>แบบ ${C.seg('v', [['a', 'A รายการเดียว'], ['b', 'B เลือกเวลาจ่ายก่อน'], ['c', 'C QR เปิดในที่เดิม']], st.v, { size: 'sm' })}</span>
    <span>ราคา ${C.seg('mode', [['flat', 'ราคาเดียว'], ['fee', '+ ค่าธรรมเนียม'], ['disc', 'QR ลด 2%']], st.mode, { size: 'sm' })}</span>
    <span>ช่องทาง ${C.seg('ways', [['all', 'ครบแบบในรูป'], ['main', '3 ช่องทางหลัก']], st.ways, { size: 'sm' })}</span>
    <span>สถานะ ${C.seg('stage', [['pick', 'กำลังเลือก'], ['qr', 'หลังกดจอง (QR)']], st.stage, { size: 'sm' })}</span>
    <small>แถบนี้มีเฉพาะใน mockup</small>`;
  C.bindSeg(bar, (name, value) => {
    if (name === 'v') st.v = value;
    if (name === 'mode') st.mode = value;
    if (name === 'ways') { st.ways = value; if (!shown().some((w) => w.value === st.pay)) st.pay = 'qr'; }
    if (name === 'stage') { st.stage = value; if (value === 'qr') st.pay = 'qr'; }
    paint();
  });
};

/* step 2 → step 3 once, with a sample traveller, then keep the sketch in place whenever the page repaints step 3 */
let advanced = false;
const tick = () => {
  const form = document.querySelector('#cn-form');
  if (form && !advanced && !FLOW) {
    advanced = true;
    const fill = { first: 'สมชาย', last: 'ใจดี', email: 'somchai@example.com', phone: '081 234 5678' };
    Object.entries(fill).forEach(([k, v]) => { const i = form.elements[k]; if (i && !i.value) { i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); } });
    setTimeout(() => form.requestSubmit(), 200);
    return;
  }
  const real = document.querySelector('#cn-pay');
  if (real && !real.closest('section').querySelector('.mk-pay')) { paintBar(); paint(); }
};
new MutationObserver(tick).observe(document.body, { childList: true, subtree: true });
new MutationObserver(patchMoney).observe(document.body, { childList: true, subtree: true });
/* the words beside the prices follow the shop's VAT status, also when it changes in another tab */
let wording = false;
const words = () => { if (wording) return; wording = true; requestAnimationFrame(() => { wording = false; fixWords(); }); };
new MutationObserver(words).observe(document.body, { childList: true, subtree: true }); words();
onLook(() => { words(); if (document.querySelector('.mk-pay')) paint(); });
onVat(() => { if (!st.vat) { st.tax = null; st.taxDraft = null; } words(); if (document.querySelector('.mk-pay')) paint(); });
tick();

export { st, SHOP, HOLD_MIN, WAYS, way, rateOf, amt, money, qrHTML, hhmm, paint, rentWord, taxDocs };
