/* A shop's numbers against the criteria of ป้ายร้านแนะนำ, drawn the same for the shop (โปรโมตร้าน) and the back office (หน้าร้าน).
   d: GET /partner/badge or /shops/:id/badge (server/lib/shop-badge.js) */
import { criteria } from './badge.js';
import { icon, esc } from './ui.js';

export const criteriaHTML = (d, T) => `<ul class="cn-badge__list">${criteria(d.numbers, d.limits, T).map((x) => `<li class="${x.ok ? 'is-ok' : 'is-off'}">
  <i aria-hidden="true">${icon(x.ok ? 'check' : 'close')}</i>
  <span><b>${esc(x.name)}</b><small>${esc(x.need)}</small></span>
  <span class="cn-badge__have"><b>${esc(x.have)}</b><small>${x.ok ? T('ผ่าน') : T('ยังไม่ผ่าน')}</small></span></li>`).join('')}</ul>`;

/** the returns and chats that count as late. when: how a moment is written · chatLink: thread id → href, or null */
export const lateHTML = (d, T, { when, chatLink = null }) => {
  if (!d.late.length) return '';
  const line = (x) => {
    const what = x.kind === 'return'
      ? `<a href="#/bookings/${esc(x.ref)}">${T('คืนรถ {ref}', { ref: esc(x.ref) })}</a>`
      : chatLink ? `<a href="${chatLink(x.threadId)}">${T('แชตกับลูกค้า')}</a>` : T('แชตกับลูกค้า');
    const how = x.kind === 'return'
      ? `${T('ครบกำหนด {at}', { at: when(x.since) })} · ${x.byTeam ? T('ทีมงานกดแทน') : x.doneAt ? T('กดคืน {at}', { at: when(x.doneAt) }) : T('ยังไม่ได้กดคืนรถ')}`
      : `${T('ลูกค้าถาม {at}', { at: when(x.since) })} · ${x.doneAt ? T('ตอบ {at}', { at: when(x.doneAt) }) : T('ยังไม่ได้ตอบ')}`;
    return `<li><span>${what}</span><small class="cn-muted">${how}</small></li>`;
  };
  return `<div class="cn-badge__late"><h3 class="cn-h4">${T('ที่นับว่าไม่ทันใน {n} วัน', { n: d.limits.days })}</h3><ul>${d.late.map(line).join('')}</ul></div>`;
};
