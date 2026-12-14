/* หลังบ้าน › คำขอแก้ข้อมูลร้าน — an open shop asked to change its name, area, address or place on the map (0015). The
   team checks it (a shop must not become another shop under its reviews: call the owner when a name changes a lot, look
   at the new place on the map) and approves it, or says why not. The owner hears either way. The shop's link stays. */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { adm, problem, askReason, when } from '../lib.js';
import { linkTo } from '../../shell.js';
import { esc, icon } from '../../../ui.js';

const LABEL = { nameTh: 'ชื่อไทย', nameEn: 'ชื่ออังกฤษ', areaName: 'ย่าน', address: 'ที่อยู่', lat: 'ตำแหน่ง' };
const map = (lat, lng) => `<a href="https://www.google.com/maps?q=${lat},${lng}" target="_blank" rel="noopener">${(+lat).toFixed(5)}, ${(+lng).toFixed(5)}</a>`;
const was = (r, k) => (k === 'lat' ? map(r.lat, r.lng) : esc(r[k] || '—'));
const now = (ch, k) => (k === 'lat' ? map(ch.lat, ch.lng) : esc(ch[k]));
const far = (r, ch) => (ch.lat == null ? '' : (() => {   // how far the shop moves, roughly (metres)
  const rad = Math.PI / 180, dy = (ch.lat - r.lat) * 111_320, dx = (ch.lng - r.lng) * 111_320 * Math.cos(r.lat * rad);
  const m = Math.round(Math.hypot(dx, dy));
  return `<small class="${m > 2000 ? 'is-warn' : 'cn-muted'}"> · ย้าย ${m >= 1000 ? `${(m / 1000).toFixed(1)} กม.` : `${m} ม.`}</small>`;
})());

const rowHTML = (r) => `<li class="gk-card cn-adm__item is-ask" data-id="${esc(r.id)}">
  <div class="cn-adm__row"><span><b>${esc(r.nameTh)}</b> <small class="cn-muted">${esc(r.nameEn)} · ${esc(r.city)}</small></span>
    <small class="cn-muted">${esc(r.askedBy || '')} · ${when(r.createdAt)}</small></div>
  <dl class="cn-kv">${Object.keys(r.changes).filter((k) => k !== 'lng').map((k) => `<div><dt>${LABEL[k] || esc(k)}</dt>
    <dd><s class="cn-muted">${was(r, k)}</s> → <b>${now(r.changes, k)}</b>${k === 'lat' ? far(r, r.changes) : ''}</dd></div>`).join('')}</dl>
  <div class="cn-prev__acts">
    <a class="gk-btn gk-btn--sm gk-btn--ghost" href="${linkTo('customer', `search/${r.slug}`)}" target="_blank" rel="noopener">${icon('eye')}<span>หน้าร้าน</span></a>
    ${C.btn('ไม่อนุมัติ', { size: 'sm', attrs: 'data-no' })}${C.btn('อนุมัติ', { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-yes' })}
  </div></li>`;

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'คำขอแก้ข้อมูลร้าน', sub: 'ร้านที่เปิดแล้วขอเปลี่ยนชื่อ ย่าน ที่อยู่ หรือตำแหน่ง ตรวจก่อนขึ้นหน้าร้าน ลิงก์ร้านไม่เปลี่ยน' }),
  body: () => '<p class="cn-busy cn-busy--info" data-state hidden></p><ul class="cn-adm__list" data-list></ul>',
  mount(el) {
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]');
    const say = (t) => { state.hidden = !t; state.innerHTML = t ? `${icon('info')}<span>${t}</span>` : ''; };
    let rows = [];
    const load = async () => {
      try { rows = (await adm('/changes')).changes; list.innerHTML = rows.map(rowHTML).join(''); say(rows.length ? '' : 'ไม่มีคำขอที่รอตรวจ'); }
      catch { say('โหลดคำขอไม่ได้ ลองใหม่อีกครั้ง'); }
    };
    load();
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-yes], [data-no]'); if (!b) return;
      const r = rows.find((x) => x.id === b.closest('[data-id]').dataset.id), yes = b.matches('[data-yes]');
      const note = await askReason(yes
        ? { title: `อนุมัติการแก้ ${r.nameTh}?`, ok: 'อนุมัติ', label: 'ตรวจอะไรแล้วบ้าง (บันทึกในประวัติการแก้ไข)', placeholder: 'เช่น โทรคุยเจ้าของแล้ว ย้ายร้านจริง ดูหมุดใหม่แล้ว',
          body: C.raw('<p>ข้อมูลใหม่ขึ้นที่หน้าร้านทันที เจ้าของได้อีเมลแจ้ง</p>') }
        : { title: `ไม่อนุมัติการแก้ ${r.nameTh}?`, ok: 'ไม่อนุมัติ', label: 'เหตุผลถึงร้าน (ร้านเห็นในเว็บร้านและในอีเมล)', max: 1000,
          placeholder: 'เช่น ชื่อใหม่เป็นชื่อร้านอื่น หมุดใหม่อยู่กลางทะเล โทรหาร้านไม่ติด' });
      if (!note) return;
      try {
        await adm(`/changes/${r.id}`, { method: 'PUT', body: { decision: yes ? 'approved' : 'rejected', note } });
        toast(yes ? 'อนุมัติแล้ว ร้านได้อีเมลแจ้ง' : 'แจ้งร้านแล้ว', { icon: 'check' }); load();
      } catch (err) { toast(problem(err), { warn: true }); load(); }
    });
  },
};
