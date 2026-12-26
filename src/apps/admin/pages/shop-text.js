/* หลังบ้าน › ข้อความที่มีช่องทางติดต่อ — shops whose public text still has a phone, LINE, email or link from before the check
   (server/admin/shop-text.js). Which fields, never the number. The team tells one shop at a time; the shop fixes it. */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { adm, problem, when, tagOf, SHOP } from '../lib.js';
import { esc, icon } from '../../../ui.js';
import { shopTextName } from '../../../data/shop-text.js';

const KIND = { phone: 'เบอร์โทร', account: 'LINE หรือโซเชียล', email: 'อีเมล', link: 'ลิงก์' };
const rowHTML = (s) => `<li class="gk-card cn-adm__item" data-id="${esc(s.id)}">
  <div class="cn-adm__row"><span><b>${esc(s.nameTh)}</b> <small class="cn-muted">${esc(s.city)}</small></span>${tagOf(SHOP, s.status)}</div>
  <dl class="cn-kv">${s.fields.map((f) => `<div><dt>${esc(shopTextName(f.field))}</dt><dd>${f.kinds.map((k) => KIND[k] || esc(k)).join(', ')}${f.count > 1 ? ` <small class="cn-muted">${f.count} ข้อความ</small>` : ''}</dd></div>`).join('')}</dl>
  <div class="cn-adm__row"><small class="cn-muted">${s.toldAt ? `แจ้งร้านล่าสุด ${when(s.toldAt)}` : s.owners ? 'ยังไม่ได้แจ้งร้าน' : 'ร้านนี้ไม่มีเจ้าของในระบบ'}</small>
    <span class="cn-prev__acts"><a class="gk-btn gk-btn--sm gk-btn--ghost" href="#/shops/${esc(s.id)}"><span>ดูร้านนี้</span></a>
    ${C.btn(s.toldAt ? 'แจ้งอีกครั้ง' : 'แจ้งเจ้าของร้าน', { size: 'sm', variant: s.toldAt ? '' : 'primary', icon: 'bell', attrs: `data-tell ${s.owners ? '' : 'disabled'}` })}</span></div></li>`;

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ข้อความที่มีช่องทางติดต่อ', sub: 'ร้านที่ข้อความเดิมมีเบอร์ LINE อีเมล หรือลิงก์ ลูกค้าไม่เห็นส่วนนั้นแล้ว แจ้งให้ร้านแก้' }),
  body: () => '<p class="cn-busy cn-busy--info" data-state>กำลังตรวจ…</p><ul class="cn-adm__list" data-list></ul>',
  mount(el) {
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]');
    const say = (t) => { state.innerHTML = `${icon('info')}<span>${t}</span>`; };
    let rows = [];
    adm('/shop-text').then((r) => {
      rows = r.shops; list.innerHTML = rows.map(rowHTML).join('');
      say(rows.length ? `ต้องแก้ ${rows.length} ร้าน จาก ${r.checked} ร้านที่ตรวจ` : `ตรวจแล้ว ${r.checked} ร้าน ไม่พบช่องทางติดต่อ`);
    }).catch(() => say('ตรวจไม่ได้ ลองใหม่อีกครั้ง'));
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-tell]'); if (!b) return;
      const li = b.closest('[data-id]'), s = rows.find((x) => x.id === li.dataset.id);
      b.disabled = true;
      try {
        s.toldAt = (await adm(`/shop-text/${s.id}/tell`, { method: 'POST', body: {} })).toldAt;
        li.outerHTML = rowHTML(s); toast('แจ้งเจ้าของร้านแล้ว ทางอีเมลและกระดิ่ง', { icon: 'check' });
      } catch (err) { b.disabled = false; toast(problem(err), { warn: true }); }
    });
  },
};
