/* หลังบ้าน › ป้ายร้านแนะนำ (KickRent 7.1, server/admin/shop-badges.js): which shops have the badge, which were warned and when it
   goes, which the team took off; check every shop now, and switch between the two sets of criteria. The rest of the numbers
   are in ค่าตั้งค่ากลาง. A row opens the shop's page at its badge. */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { CRITERIA } from '../../../badge.js';
import { esc, icon } from '../../../ui.js';
import { adm, askReason, day, problem, tagOf, who, SHOP } from '../lib.js';

export const FAIL = { score: 'คะแนนรีวิว', rentals: 'เช่าสำเร็จ', cancels: 'ร้านยกเลิกเอง', returns: 'กดคืนรถทัน', chat: 'ตอบแชตทัน', documents: 'เอกสารร้าน' };
export const failText = (keys) => CRITERIA.filter((k) => (keys || []).includes(k)).map((k) => FAIL[k]).join(', ');
const onDay = (iso) => day(`${iso}T12:00:00+07:00`);
const SET = { launch: 'ช่วงเปิดตัว', later: 'ภายหลัง' };
const setLine = (l) => `${l.reviews} รีวิว และเช่าสำเร็จ ${l.rentals} ครั้ง`;
/** what a check did, in one line */
export const didText = (d) => [[d.given, 'ได้ป้าย'], [d.warned, 'ได้คำเตือน'], [d.cleared, 'พ้นคำเตือน']].filter(([n]) => n).map(([n, t]) => `${t} ${n} ร้าน`).join(' · ') || 'ไม่มีอะไรเปลี่ยน';
/** "จะมี 2 ร้านหลุดเกณฑ์: …" before the rule changes */
export const wouldText = (shops) => (shops.length ? `<p><b>จะมี ${shops.length} ร้านหลุดเกณฑ์</b>: ${shops.slice(0, 5).map((s) => esc(s.nameTh)).join(', ')}${shops.length > 5 ? ` และอีก ${shops.length - 5} ร้าน` : ''}</p>
  <p>ร้านที่หลุดได้คำเตือนตอนนี้ และป้ายยังอยู่อย่างน้อย 1 เดือน</p>` : '<p>ไม่มีร้านที่มีป้ายอยู่หลุดเกณฑ์</p>');

const state = (s) => (s.removedAt ? `${C.tag('ทีมงานถอด', 'bad')} <small class="cn-muted">${esc(s.removedReason || '')}</small>`
  : s.warnedAt ? `${C.tag(`ถอด ${onDay(s.endsOn)}`, 'warn')} <small class="cn-muted">ยังไม่ผ่าน: ${failText(s.failing)}</small>`
  : `${C.tag('มีป้าย', 'good')} <small class="cn-muted">ได้เมื่อ ${day(s.givenAt)}</small>`);
const rowHTML = (s) => `<tr><td><a class="cn-cust__open" href="#/shops/${esc(s.id)}?tab=badge"><b>${esc(s.nameTh)}</b><br><small class="cn-muted">${esc(s.city)}</small></a></td>
  <td data-label="ป้าย">${state(s)}</td><td class="cn-cust__state">${tagOf(SHOP, s.status)}</td></tr>`;

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ป้ายร้านแนะนำ', sub: 'ร้านได้ป้ายจากผลงาน 90 วัน ระบบตรวจร้านที่มีป้ายทุกวันที่ 1 และเตือนก่อนถอดอย่างน้อย 1 เดือน' }),
  body: () => '<div class="cn-cust" data-badges><p class="cn-loading">กำลังโหลด…</p></div>',
  mount(el) {
    const box = el.querySelector('[data-badges]');
    let d = null, show = 'all';
    const LISTS = { all: () => true, warned: (s) => s.warnedAt, has: (s) => s.has && !s.warnedAt, removed: (s) => s.removedAt };
    const draw = () => {
      const other = d.limits.stage === 'launch' ? 'later' : 'launch', rows = d.shops.filter(LISTS[show]);
      box.innerHTML = `${d.on ? '' : `<p class="cn-busy">${icon('info')}<span>ปิดป้ายทั้งระบบอยู่ ลูกค้าไม่เห็นป้ายและอันดับไม่เปลี่ยน เปิดได้ที่ <a href="#/settings">ค่าตั้งค่ากลาง</a></span></p>`}
        <section class="gk-card cn-shp__sec"><header><div><h2 class="cn-h3">เกณฑ์ที่ใช้อยู่: ${SET[d.limits.stage]}</h2><small class="cn-muted">${setLine(d.limits)} · เกณฑ์อื่นเหมือนกันทั้งสองชุด แก้ได้ที่ <a href="#/settings">ค่าตั้งค่ากลาง</a></small></div></header>
          <div class="cn-badge__acts">${C.btn('ตรวจทุกร้านตอนนี้', { icon: 'refresh', attrs: 'data-check' })}
            ${who.role === 'admin' ? C.btn(`เปลี่ยนเป็นเกณฑ์${SET[other]} (${setLine(d.sets[other])})`, { icon: 'sliders', attrs: `data-stage="${other}"` }) : ''}</div></section>
        <div data-show>${C.seg('show', [['all', `ทั้งหมด ${d.shops.length}`], ['warned', `ถูกเตือน ${d.counts.warned}`], ['has', `มีป้าย ${d.counts.has - d.counts.warned}`], ['removed', `ทีมงานถอด ${d.counts.removed}`]], show, { size: 'sm' })}</div>
        <div class="gk-card cn-cust__card">${rows.length ? `<table class="gk-table cn-cust__table"><thead><tr><th>ร้าน</th><th>ป้าย</th><th></th></tr></thead><tbody>${rows.map(rowHTML).join('')}</tbody></table>` : C.empty('sparkle', 'ไม่มีร้านในรายการนี้', 'ร้านได้ป้ายเองในไม่กี่นาทีหลังผ่านเกณฑ์ครบ')}</div>`;
      C.bindSeg(box.querySelector('[data-show]'), (n, v) => { show = v; draw(); });
    };
    const load = async () => { d = await adm('/badges'); draw(); };
    load().catch((e) => { box.innerHTML = C.empty('info', 'โหลดไม่ได้', problem(e)); });
    box.addEventListener('click', async (e) => {
      const check = e.target.closest('[data-check]'), to = e.target.closest('[data-stage]')?.dataset.stage;
      if (!check && !to) return;
      const b = check || e.target.closest('[data-stage]');
      b.disabled = true;
      try {
        if (check) { const did = await adm('/badges/check', { method: 'POST' }); await load(); toast(`ตรวจแล้ว · ${didText(did)}`, { icon: 'check' }); return; }
        const [{ shops }, { settings }] = await Promise.all([adm('/badges/preview', { method: 'POST', body: { changes: { 'badge.stage': to } } }), adm('/settings')]);
        const why = await askReason({ title: `เปลี่ยนเป็นเกณฑ์${SET[to]}?`, ok: 'เปลี่ยนเกณฑ์', placeholder: 'เช่น มีร้านและรีวิวมากพอแล้ว',
          body: C.raw(`<p>ร้านต้องมี ${setLine(d.sets[to])} ใน 90 วัน</p>${wouldText(shops)}`) });
        if (why) {
          await adm('/settings/badge.stage', { method: 'PUT', body: { value: to, reason: why, rowVersion: settings.find((s) => s.key === 'badge.stage').rowVersion } });
          await load(); toast('เปลี่ยนเกณฑ์แล้ว', { icon: 'check' }); return;
        }
      } catch (err) { toast(problem(err), { warn: true }); }
      b.disabled = false;
    });
  },
};
