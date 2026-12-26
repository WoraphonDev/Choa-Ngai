/* จัดการร้าน › คำถาม — questions travellers ask on the shop's page, like the big booking sites' "Travellers are asking".
   The shop's answer makes the question and answer public on the shop page (without the traveller's name), and the
   traveller gets a note in their bell the first time. A question that has nothing to do with the shop, or that repeats
   another, can be hidden. "รอตอบ" lists the oldest waiting first; "ทั้งหมด" every question, newest first. */
import { errorText } from '../../../error-words.js';
import * as C from '@gecko-ui-kit/components';
import { toast, modal } from '@gecko-ui-kit/overlays';
import { store, MY_SHOP } from '../../../store.js';
import { icon, esc, dDMY } from '../../../ui.js';
import { LANG, T } from '../../../i18n.js';
import { withShopWord } from '../../../data/shop-word.js';

const shop = () => store.shop(MY_SHOP);
const MAX = 1000;
const STATUS = { open: [T('รอตอบ'), 'warn'], answered: [T('ตอบแล้ว · แสดงในหน้าร้าน'), 'good'], hidden: [T('ซ่อนแล้ว'), ''] };

let filter = 'open';

const formHTML = (q, text) => `<form class="cn-prev__form" novalidate>
  <label class="gk-field"><span>${T('คำตอบ (ทุกคนเห็นในหน้าร้าน พร้อมคำถาม)')}</span>
    <textarea class="gk-input" name="answer" rows="3" maxlength="${MAX}" placeholder="${T('ตอบให้ชัด ใช้ได้กับลูกค้าทุกคน ไม่ใส่ข้อมูลส่วนตัว ราคาที่เปลี่ยนบ่อย หรือเบอร์โทรส่วนตัว')}">${esc(text)}</textarea></label>
  <div class="cn-prev__acts"><small class="cn-muted" data-left>${T('{n} ตัวอักษร', { n: MAX - text.length })}</small>
    ${text ? C.btn(T('ยกเลิก'), { size: 'sm', variant: 'ghost', attrs: 'data-cancel' }) : C.btn(T('ซ่อนคำถาม'), { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-hide' })}
    ${C.btn(T('ส่งคำตอบ'), { size: 'sm', variant: 'primary', icon: 'send', type: 'submit' })}</div>
</form>`;

const questionHTML = (q) => { const [label, tone] = STATUS[q.status] || STATUS.open;
  return `<li class="gk-card cn-prev ${q.status === 'open' ? 'is-open' : ''}" data-id="${esc(q.id)}">
  <div class="cn-prev__head"><span class="cn-qa__mark" aria-hidden="true">Q</span>
    <span><b>${esc(q.q)}</b><small>${T('ถามเมื่อ {date}', { date: dDMY(q.askedAt) })} · ${q.lang === 'en' ? T('ภาษาอังกฤษ') : q.lang === 'zh' ? T('ภาษาจีน') : T('ภาษาไทย')}</small></span>${C.tag(label, tone)}</div>
  ${q.status === 'hidden' ? `<p class="cn-busy cn-busy--info">${icon('info')}<span>${T('ไม่แสดงในหน้าร้าน ตอบเพื่อแสดงอีกครั้งได้')}</span></p>
      <div class="cn-prev__acts">${C.btn(T('ตอบคำถามนี้'), { size: 'sm', icon: 'edit', attrs: 'data-edit' })}</div>`
    : q.a ? `<div class="cn-prev__reply"><b>${T('คำตอบของร้าน')}</b><small>${T('ตอบเมื่อ {date}', { date: dDMY(q.answeredAt) })}</small><p>${esc(q.a)}</p>
        <div class="cn-prev__acts">${C.btn(T('แก้ไขคำตอบ'), { size: 'sm', icon: 'edit', attrs: 'data-edit' })}${C.btn(T('ลบคำตอบ'), { size: 'sm', variant: 'ghost', attrs: 'data-del' })}</div></div>`
    : formHTML(q, '')}
</li>`; };

export default {
  head: () => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('คำถามจากนักเดินทาง'),
    sub: T('ลูกค้าถามได้ในหน้าร้านก่อนจอง เมื่อตอบ คำถามและคำตอบจะแสดงในหน้าร้านให้ทุกคนเห็น (ไม่แสดงชื่อคนถาม) และคนถามได้รับแจ้งในกระดิ่ง') }),
  counts: () => ({ questions: store.questionsOpen() }),
  body: () => `
    <div class="cn-prevbar">${C.seg('filter', [['open', T('รอตอบ')], ['all', T('ทั้งหมด')]], filter, { size: 'sm' })}</div>
    <p class="cn-busy" data-state hidden></p>
    <ul class="cn-prevlist" data-list></ul>
    <button type="button" class="gk-btn cn-prevmore" data-more hidden>${T('ดูคำถามเพิ่ม')}</button>`,
  mount(el, sub, app) {
    const list = el.querySelector('[data-list]'), more = el.querySelector('[data-more]'), state = el.querySelector('[data-state]');
    let rows = [], offset = 0, alive = true;
    const byId = (id) => rows.find((q) => q.id === id);
    const say = (text) => { state.hidden = !text; state.innerHTML = text ? `${icon('info')}<span>${text}</span>` : ''; };
    const load = async (fresh) => {
      if (fresh) { offset = 0; rows = []; }
      more.disabled = true;
      try {
        const r = await store.partnerQuestions({ filter, offset, limit: 10 });
        if (!alive) return;
        rows = fresh ? r.list : [...rows, ...r.list]; offset += r.list.length;
        list.innerHTML = rows.map(questionHTML).join('');
        say(rows.length ? '' : filter === 'open' ? T('ตอบครบทุกคำถามแล้ว') : T('ยังไม่มีคำถาม ลูกค้าถามได้จากหน้า{shop}', { shop: esc(LANG === 'th' ? withShopWord(shop().name, ' ') : shop().name) }));
        more.hidden = offset >= r.total;
        app.refreshCounts();
      } catch { if (alive) say(T('โหลดคำถามไม่ได้ ลองใหม่อีกครั้ง')); } finally { more.disabled = false; }
    };
    const redraw = (q) => { const li = list.querySelector(`[data-id="${CSS.escape(q.id)}"]`); if (li) li.outerHTML = questionHTML(q); };
    const send = async (q, text, { hide = false, form } = {}) => {
      const btn = form?.querySelector('[type=submit]'); if (btn) btn.disabled = true;
      try {
        Object.assign(q, await store.answerQuestion(q.id, text, { hide }));
        redraw(q); app.refreshCounts();
        toast(hide ? T('ซ่อนคำถามแล้ว') : text ? T('ส่งคำตอบแล้ว แสดงในหน้าร้านแล้ว') : T('ลบคำตอบแล้ว คำถามกลับไปรอตอบ'), { icon: 'check' });
      } catch (e) {
        toast(errorText(e) || T('ส่งไม่สำเร็จ ลองใหม่อีกครั้ง'), { tone: 'warn' });
        if (btn) btn.disabled = false;
      }
    };

    C.bindSeg(el.querySelector('.cn-prevbar'), (k, v) => { filter = v; load(true); });
    more.addEventListener('click', () => load(false));
    list.addEventListener('input', (e) => {
      const f = e.target.closest('.cn-prev__form'); if (f) f.querySelector('[data-left]').textContent = T('{n} ตัวอักษร', { n: MAX - e.target.value.length });
    });
    list.addEventListener('click', (e) => {
      const li = e.target.closest('.cn-prev'); if (!li) return;
      const q = byId(li.dataset.id); if (!q) return;
      if (e.target.closest('[data-edit]')) {
        const at = li.querySelector('.cn-prev__reply') || li.querySelector('.cn-prev__acts');
        li.querySelector('.cn-busy')?.remove();
        at.outerHTML = formHTML(q, q.a); li.querySelector('textarea').focus(); return;
      }
      if (e.target.closest('[data-cancel]')) { redraw(q); return; }
      if (e.target.closest('[data-hide]')) {
        modal({ title: T('ซ่อนคำถามนี้?'), body: C.raw(`<p>${T('ใช้กับคำถามที่ไม่เกี่ยวกับร้าน ซ้ำกับคำถามอื่น หรือไม่เหมาะสม คำถามจะไม่แสดงในหน้าร้าน และคนถามจะเห็นว่าร้านไม่ได้แสดงคำถามนี้ ถ้าเป็นเรื่องการจองของลูกค้า ทักแชตตอบแทน')}</p>`),
          foot: C.raw(`${C.btn(T('ยกเลิก'), { attrs: 'data-close' })}${C.btn(T('ซ่อนคำถาม'), { variant: 'primary', attrs: 'data-ok' })}`),
          onMount: (box, close) => box.querySelector('[data-ok]').addEventListener('click', () => { close(); send(q, '', { hide: true }); }) });
        return;
      }
      if (e.target.closest('[data-del]')) {
        modal({ title: T('ลบคำตอบนี้?'), body: C.raw(`<p>${T('คำถามและคำตอบจะหายไปจากหน้าร้าน คำถามกลับไปอยู่ใน "รอตอบ" คุณตอบใหม่ได้ทุกเมื่อ')}</p>`),
          foot: C.raw(`${C.btn(T('เก็บไว้'), { attrs: 'data-close' })}${C.btn(T('ลบคำตอบ'), { variant: 'primary', attrs: 'data-ok' })}`),
          onMount: (box, close) => box.querySelector('[data-ok]').addEventListener('click', () => { close(); send(q, ''); }) });
      }
    });
    list.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target, q = byId(f.closest('.cn-prev').dataset.id), text = f.answer.value.trim();
      if (!text) { toast(T('พิมพ์คำตอบก่อนส่ง'), { tone: 'warn' }); f.answer.focus(); return; }
      send(q, text, { form: f });
    });
    load(true);
    return () => { alive = false; };
  },
};
