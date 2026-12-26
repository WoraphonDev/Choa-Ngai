/* หลังบ้าน › สัญญาณร้าน (KickRent 3.8, server/admin/shop-signals.js): shops that may be taking bookings outside the site, over the
   last 90 days, for the team to look into. A row opens the shop in a drawer (a bottom sheet on phones): the bookings and
   chats behind the numbers, never what was hidden, and the steps the team took. Nothing here punishes a shop by itself. */
import * as C from '@gecko-ui-kit/components';
import { drawer, toast } from '@gecko-ui-kit/overlays';
import { adm, askReason, problem, tagOf, when, who, SHOP } from '../lib.js';
import { esc, icon } from '../../../ui.js';

const n = (x) => Number(x || 0).toLocaleString('th-TH');
const pct = (x) => `${(Math.round(x * 1000) / 10).toLocaleString('th-TH')}%`;
const STEP = { 'shop.signal_talk': ['คุยกับร้านแล้ว', ''], 'shop.signal_warn': ['เตือนแล้ว', 'warn'], 'shop.badge_removed': ['ถอดป้ายแล้ว', 'bad'], 'shop.badge_allowed': ['ยกเลิกการถอดป้าย', 'good'], 'shop.suspend': ['พักร้าน', 'bad'], 'shop.reinstate': ['เปิดร้านอีกครั้ง', 'good'] };

const rowHTML = (s, median) => `<tr data-id="${esc(s.id)}">
  <td><button type="button" class="cn-cust__open" data-open="${esc(s.id)}"><b>${esc(s.nameTh)}</b><br><small class="cn-muted">${esc(s.city)}</small></button></td>
  <td class="cn-num ${s.contacts ? 'cn-bad' : ''}" data-label="ส่งช่องทางติดต่อก่อนจ่าย">${n(s.contacts)}</td>
  <td class="cn-num ${s.share != null && s.share > median ? 'cn-bad' : ''}" data-label="ยกเลิกในช่วงฟรี">${s.share == null ? '<span class="cn-muted">ยังไม่มีข้อมูล</span>' : `${pct(s.share)} <small class="cn-muted">${n(s.cancelled)} จาก ${n(s.booked)}</small>`}</td>
  <td data-label="ขั้นล่าสุด">${s.step ? `${C.tag(...STEP[s.step.action])} <small class="cn-muted">${when(s.step.at)}</small>` : '<span class="cn-muted">ยังไม่มี</span>'}</td>
  <td class="cn-cust__state">${tagOf(SHOP, s.status)}</td></tr>`;

const more = (rows, line, none) => (rows.length ? `<ul class="cn-sig__list">${rows.map(line).join('')}</ul>` : `<p class="cn-muted">${none}</p>`);
const ref = (r) => `<a href="#/bookings/${esc(r)}">${esc(r)}</a>`;
const drawerHTML = (d) => `<div class="cn-sig">
  <section><h3 class="cn-h4">ส่งช่องทางติดต่อก่อนลูกค้าจ่าย</h3>
    ${more(d.messages, (m) => `<li><span>${m.ref ? `การจอง ${ref(m.ref)}` : `ห้องแชต <span class="cn-mono">${esc(m.chat)}</span>`}${m.auto ? ' <small class="cn-muted">ตอบอัตโนมัติ ไม่นับ</small>' : ''}</span><small class="cn-muted">${when(m.at)}</small></li>`, `ไม่มีใน ${d.days} วัน`)}</section>
  <section><h3 class="cn-h4">ลูกค้ายกเลิกในช่วงฟรี</h3>
    ${more(d.cancellations, (x) => `<li><span>การจอง ${ref(x.ref)}</span><small class="cn-muted">${when(x.at)}</small></li>`, `ไม่มีใน ${d.days} วัน`)}</section>
  <section><h3 class="cn-h4">สิ่งที่ทีมงานทำแล้ว</h3>
    ${more(d.steps, (x) => `<li><span>${C.tag(...STEP[x.action])}<br>${esc(x.reason || '')}</span><small class="cn-muted">${esc(x.staff || 'ทีมงาน')}<br>${when(x.createdAt)}</small></li>`, 'ยังไม่มี')}
    <p class="cn-badge__acts">${d.shop.isRecommended && who.role === 'admin' ? C.btn('ถอดป้ายร้านแนะนำ', { size: 'sm', variant: 'danger', icon: 'sparkle', attrs: 'data-step="badge"' }) : ''}
      <a class="gk-btn gk-btn--sm" href="#/shops/${esc(d.shop.id)}">${icon('store')}<span>เปิดหน้าร้านนี้ พักร้านได้ที่นั่น</span></a></p></section></div>`;

const ASK = {
  talk: { title: 'บันทึกว่าคุยกับร้านแล้ว', ok: 'บันทึก', label: 'คุยเรื่องอะไร ร้านตอบว่าอย่างไร (ร้านไม่เห็น)', placeholder: 'เช่น โทรคุยกับเจ้าของแล้ว จะไม่ส่งเบอร์ก่อนลูกค้าจ่าย' },
  warn: { title: 'เตือนร้านนี้?', ok: 'ส่งคำเตือน', label: 'ข้อความถึงร้าน (เจ้าของร้านเห็นตามที่พิมพ์ ทางอีเมลและกระดิ่ง)', placeholder: 'เช่น ร้านส่งเบอร์ให้ลูกค้าก่อนจ่ายค่าจองหลายครั้ง ขอให้หยุด' },
  badge: { title: 'ถอดป้ายร้านแนะนำ?', ok: 'ถอดป้าย', danger: true, label: 'เหตุผล (เจ้าของร้านเห็นตามที่พิมพ์ ทางอีเมลและกระดิ่ง)', placeholder: 'เช่น ยังชวนลูกค้าโอนเงินนอกระบบหลังเตือนแล้ว',
    body: C.raw('<p>ป้ายหายทันที และร้านไม่ได้คืนเองจนกว่าทีมงานจะยกเลิกการถอดในหน้าร้าน</p>') },
};
const openShop = (id, name, changed) => drawer({
  title: name, body: C.raw('<p class="cn-muted">กำลังโหลด…</p>'),
  foot: C.raw(`${C.btn('คุยกับร้านแล้ว', { icon: 'edit', attrs: 'data-step="talk"' })}${C.btn('เตือนร้าน', { variant: 'primary', icon: 'bell', attrs: 'data-step="warn"' })}`),
  onMount(box, close) {
    const main = box.querySelector('.gk-drawer__body') || box;
    let d;
    const draw = () => { main.innerHTML = drawerHTML(d); };
    adm(`/shop-signals/${id}`).then((r) => { d = r; draw(); }).catch((e) => { main.innerHTML = `<p class="cn-muted">${problem(e)}</p>`; });
    box.addEventListener('click', async (e) => {
      if (e.target.closest('a[href^="#/"]')) { close(); return; }
      const b = e.target.closest('[data-step]'); if (!b || !d) return;
      const step = b.dataset.step, reason = await askReason(ASK[step]); if (!reason) return;
      b.disabled = true;
      try { d.steps = (await adm(`/shop-signals/${id}/steps`, { method: 'POST', body: { step, reason } })).steps; if (step === 'badge') d.shop.isRecommended = false; draw(); changed(d.steps[0]); toast(step === 'badge' ? 'ถอดป้ายแล้ว' : step === 'warn' ? 'ส่งคำเตือนถึงเจ้าของร้านแล้ว' : 'บันทึกแล้ว', { icon: 'check' }); }
      catch (err) { toast(err.code === 'no_owner' ? 'ร้านนี้ไม่มีเจ้าของในระบบ' : problem(err), { warn: true }); }
      b.disabled = false;
    });
  },
});

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'สัญญาณร้าน', sub: 'ร้านที่อาจชวนลูกค้านัดนอกระบบ ย้อนหลัง 90 วัน ทีมงานเป็นคนตัดสิน ตัวเลขนี้ไม่มีผลกับอันดับหรือสถานะร้าน' }),
  body: () => `<div class="cn-cust"><p class="cn-busy cn-busy--info" data-state>กำลังโหลด…</p>
    <div class="gk-card cn-cust__card"><table class="gk-table cn-cust__table"><thead><tr><th>ร้าน</th><th class="cn-num">ส่งช่องทางติดต่อก่อนจ่าย</th><th class="cn-num">ยกเลิกในช่วงฟรี</th><th>ขั้นล่าสุด</th><th></th></tr></thead><tbody data-list></tbody></table></div></div>`,
  mount(el) {
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]');
    const say = (t) => { state.innerHTML = `${icon('info')}<span>${t}</span>`; };
    let r = null;
    const draw = () => { list.innerHTML = r.shops.map((s) => rowHTML(s, r.median)).join(''); };
    adm('/shop-signals').then((x) => { r = x; draw(); say(r.median == null ? 'ยังไม่มีร้านที่มีการจองใน 90 วัน จึงยังไม่มีค่ากลาง' : `ค่ากลางของการยกเลิกในช่วงฟรี ${pct(r.median)} · ร้านที่ไม่มีการจองไม่เอามาคิด`); })
      .catch(() => say('โหลดไม่ได้ ลองใหม่อีกครั้ง'));
    list.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-id]'); if (!tr || !r) return;
      const s = r.shops.find((x) => x.id === tr.dataset.id);
      openShop(s.id, s.nameTh, (x) => { s.step = { action: x.action, at: x.createdAt }; draw(); });
    });
  },
};
