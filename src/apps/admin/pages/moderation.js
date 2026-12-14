/* หลังบ้าน › รีวิว and › คำถาม — hiding what breaks the rules (rude words, personal details, ads, not about the rental)
   and showing it again. A hidden review drops out of the shop's score (0008), and the shop cannot reply to it; a hidden
   question leaves the shop's page. Every change asks why, and goes into the change history. */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { adm, when, pager, problem, askReason } from '../lib.js';
import { linkTo } from '../../shell.js';
import { esc, icon } from '../../../ui.js';

const RULES = 'ซ่อนเมื่อมีคำหยาบหรือดูหมิ่น ข้อมูลส่วนตัว (เบอร์ ที่อยู่ ชื่อเต็มของพนักงาน) โฆษณา หรือไม่เกี่ยวกับการเช่า ไม่ซ่อนเพราะคะแนนต่ำหรือร้านไม่ชอบ';

/** a list page of items that can be hidden and shown again */
const listPage = ({ title, sub, filters, start, path, key, itemHTML, isHidden, send }) => {
  let filter = start;
  return {
    head: () => ({ eyebrow: 'หลังบ้าน', title, sub }),
    body: (s, app, route) => { filter = route?.query?.get('filter') || filter; return `<div class="cn-prevbar">${C.seg('filter', filters, filter, { size: 'sm' })}</div>
      <p class="cn-busy cn-busy--info" data-state hidden></p><ul class="cn-adm__list" data-list></ul>
      <button type="button" class="gk-btn cn-prevmore" data-more hidden>ดูเพิ่ม</button>`; },
    mount(el) {
      const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]');
      const say = (t) => { state.hidden = !t; state.innerHTML = t ? `${icon('info')}<span>${t}</span>` : ''; };
      const p = pager({
        more: el.querySelector('[data-more]'),
        fetch: async (offset) => { const r = await adm(`${path}?filter=${filter}&offset=${offset}&limit=20`); return { rows: r[key], total: r.total }; },
        draw: (rows, total) => { list.innerHTML = rows.map(itemHTML).join(''); say(rows.length ? `${total.toLocaleString('th-TH')} รายการ` : 'ไม่มีรายการในกลุ่มนี้'); },
        onError: () => say('โหลดไม่ได้ ลองใหม่อีกครั้ง'),
      });
      C.bindSeg(el.querySelector('.cn-prevbar'), (k, v) => { filter = v; p.load(true); });
      el.querySelector('[data-more]').addEventListener('click', () => p.load(false));
      list.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-toggle]'); if (!b) return;
        const item = p.rows.find((x) => x.id === b.closest('[data-id]').dataset.id), hide = !isHidden(item);
        const why = await askReason(hide
          ? { title: `ซ่อน${title}นี้?`, ok: 'ซ่อน', danger: true, body: C.raw(`<p class="cn-muted">${RULES}</p>`) }
          : { title: 'แสดงอีกครั้ง?', ok: 'แสดง', placeholder: 'เช่น ตรวจแล้วไม่ผิดกฎ ซ่อนผิด', body: C.raw('<p>จะกลับไปแสดงในหน้าร้านทันที</p>') });
        if (!why) return;
        try { Object.assign(item, await send(item, hide, why)); b.closest('[data-id]').outerHTML = itemHTML(item); toast(hide ? 'ซ่อนแล้ว' : 'แสดงอีกครั้งแล้ว', { icon: 'check' }); }
        catch (err) { toast(problem(err), { warn: true }); }
      });
      p.load(true);
    },
  };
};

const shopLink = (x) => `<a href="${linkTo('customer', `search/${x.shopSlug}`)}" target="_blank" rel="noopener">${esc(x.shop)}</a>`;

export const reviewsPage = listPage({
  title: 'รีวิว', sub: 'รีวิวคะแนนต่ำใช้ดูว่าร้านไหนมีปัญหา ไม่ใช่เพื่อซ่อน', start: 'low', path: '/reviews', key: 'reviews',
  filters: [['low', 'คะแนนต่ำกว่า 5'], ['hidden', 'ซ่อนอยู่'], ['all', 'ทั้งหมด']],
  isHidden: (r) => r.status === 'hidden',
  send: async (r, hide, reason) => (await adm(`/reviews/${r.id}/status`, { method: 'PUT', body: { status: hide ? 'hidden' : 'published', reason } })).review,
  itemHTML: (r) => `<li class="gk-card cn-adm__item ${r.status === 'hidden' ? 'is-hidden' : ''}" data-id="${esc(r.id)}">
    <div class="cn-adm__row"><span><b>${esc(r.reviewer)}</b> → ${shopLink(r)} <small class="cn-muted">· การจอง <a href="#/bookings/${esc(r.refNo)}">${esc(r.refNo)}</a> · ${when(r.createdAt)}</small></span>
      <span class="cn-score__n">${Number(r.score).toFixed(1)}</span></div>
    <p class="${r.body ? '' : 'cn-muted'}">${r.body ? esc(r.body) : 'ให้คะแนนอย่างเดียว'}</p>
    ${r.shopReply ? `<p class="cn-adm__note">${icon('chat')}<span><b>ร้านตอบ</b> ${esc(r.shopReply)}</span></p>` : ''}
    <div class="cn-prev__acts">${r.status === 'hidden' ? `${C.tag('ซ่อนอยู่', 'warn')}${C.btn('แสดงอีกครั้ง', { size: 'sm', attrs: 'data-toggle' })}` : C.btn('ซ่อนรีวิว', { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-toggle' })}</div>
  </li>`,
});

export const questionsPage = listPage({
  title: 'คำถาม', sub: 'คำถามจากนักเดินทางในหน้าร้าน คำถามที่ร้านยังไม่ตอบไม่แสดงในหน้าร้าน', start: 'all', path: '/questions', key: 'questions',
  filters: [['all', 'ทั้งหมด'], ['open', 'รอร้านตอบ'], ['hidden', 'ซ่อนอยู่']],
  isHidden: (q) => q.status === 'hidden',
  send: async (q, hide, reason) => (await adm(`/questions/${q.id}/status`, { method: 'PUT', body: { hidden: hide, reason } })).question,
  itemHTML: (q) => `<li class="gk-card cn-adm__item ${q.status === 'hidden' ? 'is-hidden' : ''}" data-id="${esc(q.id)}">
    <div class="cn-adm__row"><span><b>${esc(q.asker)}</b> → ${shopLink(q)} <small class="cn-muted">· ${when(q.createdAt)}</small></span>
      ${q.status === 'open' ? C.tag('รอร้านตอบ', 'accent') : q.status === 'hidden' ? C.tag('ซ่อนอยู่', 'warn') : C.tag('ตอบแล้ว', 'good')}</div>
    <p class="cn-qa__q"><span class="cn-qa__mark">Q</span>${esc(q.body)}</p>
    ${q.answer ? `<p class="cn-qa__q"><span class="cn-qa__mark cn-qa__mark--a">A</span>${esc(q.answer)}</p>` : ''}
    <div class="cn-prev__acts">${q.status === 'hidden' ? C.btn('แสดงอีกครั้ง', { size: 'sm', attrs: 'data-toggle' }) : C.btn('ซ่อนคำถาม', { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-toggle' })}</div>
  </li>`,
});
