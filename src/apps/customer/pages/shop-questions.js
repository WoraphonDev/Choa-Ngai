/* คำถามจากนักเดินทาง on a shop's page, like the big booking sites' "Travellers are asking": questions the shop has
   answered (public, without names), the visitor's own questions still waiting, and "ถามร้าน" (signed in). A question
   about one's own booking belongs in the chat, so the form points there. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { modal, drawer, toast } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { askLogin, needsLogin } from '../../../login.js';
import { icon, esc, dDMY } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';

const SHOW = 3;
const qaHTML = (q, shop, { highlight } = {}) => `<li class="cn-qa${highlight === q.id ? ' is-new' : ''}" data-q="${esc(q.id)}">
  <p class="cn-qa__q"><span class="cn-qa__mark" aria-hidden="true">Q</span><span>${esc(q.q)}</span></p>
  ${q.a ? `<div class="cn-qa__a"><span class="cn-qa__mark cn-qa__mark--a" aria-hidden="true">A</span><div><b>${T('คำตอบจาก {shop}', { shop: esc(shop.name) })}</b><p>${esc(q.a)}</p>
    <small>${T('ตอบเมื่อ {date}', { date: dDMY(q.answeredAt) })}</small></div></div>` : ''}
</li>`;
const mineHTML = (q) => `<li class="cn-qa cn-qa--mine"><p class="cn-qa__q"><span class="cn-qa__mark" aria-hidden="true">Q</span><span>${esc(q.q)}</span></p>
  <small class="cn-qa__wait">${q.status === 'hidden' ? `${icon('info')}${T('ร้านไม่ได้แสดงคำถามนี้ในหน้าร้าน')}` : `${icon('clock')}${T('ส่งเมื่อ {date} · รอร้านตอบ', { date: dDMY(q.askedAt) })}`}</small></li>`;

/** the section's frame; mountQuestions() fills it */
export const questionsSection = (shop) => `<section class="cn-sec" id="cn-qa">
  <div class="cn-sechead cn-sechead--row"><div><h2 class="cn-h2">${T('คำถามจากนักเดินทาง')}</h2>
    <p class="cn-lead">${T('ถาม {shop} ได้ก่อนจอง เมื่อร้านตอบ คำถามและคำตอบจะแสดงที่นี่', { shop: esc(shop.name) })}</p></div>
    ${C.btn(T('ถามร้าน'), { icon: 'chat', attrs: 'data-ask' })}</div>
  <div data-qa><p class="cn-loading">${T('กำลังโหลดคำถาม…')}</p></div>
</section>`;

export function mountQuestions(el, shop, route) {
  const box = el.querySelector('#cn-qa [data-qa]'); if (!box) return;
  const highlight = route?.query?.get('q');
  const draw = async () => {
    try {
      const [page, mine] = await Promise.all([store.questionPage(shop, { limit: SHOW }), store.myQuestions(shop).catch(() => [])]);
      /* your questions still waiting for the shop; the ones the shop chose not to show are one line, not a list */
      const waiting = mine.filter((q) => q.status === 'open'), hidden = mine.filter((q) => q.status === 'hidden').length;
      box.innerHTML = `${waiting.length || hidden ? `<div class="cn-qa__minebox"><b>${T('คำถามของคุณ')}</b>
          ${waiting.length ? `<ul class="cn-qalist">${waiting.map(mineHTML).join('')}</ul>` : ''}
          ${hidden ? `<p class="cn-qa__hidden">${icon('info')}${T('ร้านเลือกไม่แสดงคำถามของคุณ {n} ข้อในหน้าร้าน', { n: esc(hidden) })}</p>` : ''}</div>` : ''}
        ${page.total ? `<ul class="cn-qalist">${page.list.map((q) => qaHTML(q, shop, { highlight })).join('')}</ul>
          ${page.total > SHOW ? `<button type="button" class="gk-btn" data-allq>${T('ดูคำถามทั้งหมด ({n})', { n: page.total })}</button>` : ''}`
          : `<p class="cn-muted cn-qa__none">${T('ยังไม่มีคำถาม ถามเป็นคนแรกได้เลย')}</p>`}`;
      box.querySelector('[data-allq]')?.addEventListener('click', () => allQuestions(shop));
      if (highlight && box.querySelector('.is-new')) el.querySelector('#cn-qa').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch { box.innerHTML = `<p class="cn-muted">${T('โหลดคำถามไม่สำเร็จ')}</p>`; }
  };
  draw();
  if (route?.query?.get('questions')) setTimeout(() => el.querySelector('#cn-qa')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400);
  el.querySelector('#cn-qa [data-ask]').addEventListener('click', (e) => {
    if (needsLogin()) { askLogin(); return; }
    ask(shop, e.currentTarget, draw);
  });
}

function ask(shop, anchor, done) {
  modal({
    title: T('ถาม {shop}', { shop: shop.name }), anchor,
    body: C.raw(`<div class="cn-askform">
      <label class="gk-field"><span>${T('คำถามของคุณ')}</span><textarea class="gk-input" rows="4" maxlength="500" placeholder="${T('เช่น ส่งรถที่โรงแรมได้ไหม มีหมวกกันน็อกเด็กไหม')}"></textarea></label>
      <small class="cn-askform__count" data-count>0/500</small>
      <p class="cn-askform__note">${icon('info')}<span>${T('คำถามและคำตอบจะแสดงในหน้าร้านโดยไม่มีชื่อคุณ เรื่องเฉพาะการจองของคุณ ให้ส่งข้อความถึงร้านแทน')}</span></p>
      <a class="cn-askform__chat" href="#/messages/${esc(shop.id)}">${icon('chat')}${T('ส่งข้อความถึงร้าน')}</a></div>`),
    foot: C.raw(`${C.btn(T('ยกเลิก'), { attrs: 'data-close' })}${C.btn(T('ส่งคำถาม'), { variant: 'primary', icon: 'send', attrs: 'data-ok' })}`),
    onMount: (b, close) => {
      const ta = b.querySelector('textarea'), count = b.querySelector('[data-count]');
      ta.addEventListener('input', () => { count.textContent = `${ta.value.length}/500`; });
      b.querySelector('a.cn-askform__chat').addEventListener('click', () => close());
      setTimeout(() => ta.focus(), 50);
      b.querySelector('[data-ok]').addEventListener('click', async (e) => {
        const text = ta.value.trim();
        if (text.length < 5) { M.shake(ta); toast(T('พิมพ์คำถามอย่างน้อย 5 ตัวอักษร'), { warn: true }); return; }
        const btn = e.currentTarget; btn.disabled = true;
        try { await store.askQuestion(shop, text); }
        catch (err) {
          btn.disabled = false;
          toast(err.code === 'too_many_questions' ? T('คุณมีคำถามที่รอร้านตอบหลายข้อแล้ว รอร้านตอบก่อนแล้วค่อยถามเพิ่มนะ') : errorText(err) || T('ส่งคำถามไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
          return;
        }
        close(); toast(T('ส่งคำถามแล้ว เราจะแจ้งคุณเมื่อร้านตอบ'), { icon: 'check' }); done();
      });
    },
  });
}

function allQuestions(shop) {
  let offset = 0, total = 0;
  drawer({
    title: T('คำถามจากนักเดินทาง'), sub: shop.name,
    body: C.raw(`<ul class="cn-qalist" data-list></ul><button type="button" class="gk-btn" data-more hidden>${T('ดูเพิ่ม')}</button>`),
    onMount: (b) => {
      const list = b.querySelector('[data-list]'), more = b.querySelector('[data-more]');
      const load = async () => {
        more.disabled = true;
        const page = await store.questionPage(shop, { offset, limit: 10 });
        total = page.total; offset += page.list.length;
        list.insertAdjacentHTML('beforeend', page.list.map((q) => qaHTML(q, shop)).join(''));
        more.hidden = offset >= total; more.disabled = false;
      };
      more.addEventListener('click', load);
      load().catch(() => { list.innerHTML = `<p class="cn-muted">${T('โหลดคำถามไม่สำเร็จ')}</p>`; });
    },
  });
}
