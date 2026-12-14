/* หลังบ้าน › ประวัติการแก้ไข — sys.audit_log: who changed what and when, the team's changes (with the reason they gave)
   and the shops' (answers, hand-overs, prices). Newest first, fifty at a time. */
import * as C from '@gecko-ui-kit/components';
import { adm, when, pager } from '../lib.js';
import { actionLabel } from './overview.js';
import { esc, icon } from '../../../ui.js';

let who = 'team';
const SOURCE = { 'api:admin': 'หลังบ้าน', 'api:partner': 'เว็บร้าน', 'api:customer': 'เว็บลูกค้า' };
const change = (a) => {
  const keys = [...new Set([...Object.keys(a.before || {}), ...Object.keys(a.after || {})])].slice(0, 4);
  return keys.map((k) => `${esc(k)}: ${esc(JSON.stringify(a.before?.[k] ?? null))} → ${esc(JSON.stringify(a.after?.[k] ?? null))}`).join(' · ');
};

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ประวัติการแก้ไข', sub: 'ทุกการแก้จากหลังบ้านบันทึกพร้อมเหตุผล แก้หรือลบประวัติไม่ได้' }),
  body: () => `<div class="cn-prevbar">${C.seg('who', [['team', 'ทีมงาน'], ['shops', 'ร้านและลูกค้า'], ['all', 'ทั้งหมด']], who, { size: 'sm' })}</div>
    <p class="cn-busy cn-busy--info" data-state hidden></p>
    <div class="gk-card cn-adm__table"><table><thead><tr><th>เมื่อ</th><th>ใคร</th><th>ทำอะไร</th><th>ร้าน</th><th>เปลี่ยน</th><th>เหตุผล</th></tr></thead><tbody data-list></tbody></table></div>
    <button type="button" class="gk-btn cn-prevmore" data-more hidden>ดูเพิ่ม</button>`,
  mount(el) {
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]');
    const say = (t) => { state.hidden = !t; state.innerHTML = t ? `${icon('info')}<span>${t}</span>` : ''; };
    const p = pager({
      more: el.querySelector('[data-more]'),
      fetch: async (offset) => { const r = await adm(`/audit?who=${who}&offset=${offset}&limit=50`); return { rows: r.entries, total: r.entries.length === 50 ? offset + 51 : offset + r.entries.length }; },
      draw: (rows) => {
        list.innerHTML = rows.map((a) => `<tr class="${a.risk === 'risky' ? 'is-warn' : ''}"><td>${when(a.createdAt)}</td>
          <td>${esc(a.actor || '—')}<small>${SOURCE[a.programName] || esc(a.programName || '')}</small></td>
          <td>${esc(actionLabel(a.action))}</td><td>${esc(a.shop || '—')}</td><td class="cn-adm__diff">${change(a)}</td><td>${esc(a.reason || '')}</td></tr>`).join('');
        say(rows.length ? '' : 'ยังไม่มีประวัติในกลุ่มนี้');
      },
      onError: () => say('โหลดประวัติไม่ได้ ลองใหม่อีกครั้ง'),
    });
    C.bindSeg(el.querySelector('.cn-prevbar'), (k, v) => { who = v; p.load(true); });
    el.querySelector('[data-more]').addEventListener('click', () => p.load(false));
    p.load(true);
  },
};
