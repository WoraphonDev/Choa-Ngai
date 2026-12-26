/* จัดการร้าน › รีวิว — what travellers wrote about the shop, and the shop's reply. Like the big booking sites' extranets:
   one public reply per review, shown under it on the shop page; the traveller gets a note in their bell the first time.
   "ยังไม่ตอบ" lists the reviews waiting for a reply; "ทั้งหมด" every review, newest first. The list loads on its own (store.partnerReviews), ten at a time. */
import * as C from '@gecko-ui-kit/components';
import { toast, modal } from '@gecko-ui-kit/overlays';
import { store, MY_SHOP } from '../../../store.js';
import { scoreWord } from '../../../data/catalog.js';
import { icon, esc, dDMY, BRAND } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';

const shop = () => store.shop(MY_SHOP);
const ASPECT = { bike: T('สภาพรถ'), clean: T('ความสะอาด'), staff: T('พนักงาน'), value: T('ความคุ้มค่า'), handover: T('รับ-คืนรถ') };
const MAX = 1000;
/* starting points the shop edits before sending: thanks for a good review, an apology and a way forward for a poor one */
const starters = (r, s) => (r.score >= 8
  ? [`ขอบคุณคุณ${r.reviewer} มากครับที่เช่ารถกับ ${s.name} ดีใจที่ทริปราบรื่น แวะมาใหม่ได้ทุกเมื่อครับ`, `Thank you for riding with ${s.en || s.name}! Glad you enjoyed it, see you next time.`]
  : [`ขอบคุณคุณ${r.reviewer} ที่บอกเราครับ ขออภัยในเรื่องที่เกิดขึ้น ร้านได้แก้ไข...แล้ว หวังว่าจะได้ดูแลอีกครั้งครับ`, `Thank you for the feedback, and sorry about this. We have since ... and hope to welcome you back.`]);

let filter = 'unanswered';

const reviewHTML = (r, s) => `<li class="gk-card cn-prev ${r.reply ? '' : 'is-open'}" data-id="${esc(r.id)}">
  <div class="cn-prev__head">${C.av({ name: r.reviewer, tone: r.tone })}
    <span><b>${esc(r.reviewer)}</b><small>${[esc(r.country), r.days ? T(r.days === 1 ? 'เช่า {n} วัน·1' : 'เช่า {n} วัน', { n: r.days }) : '', T('รีวิวเมื่อ {date}', { date: dDMY(r.date) })].filter(Boolean).join(' · ')}</small></span>
    <span class="cn-score__n">${r.score.toFixed(1)}</span></div>
  ${Object.keys(r.aspects).length ? `<p class="cn-prev__asp">${Object.entries(r.aspects).map(([k, v]) => `<span>${ASPECT[k] || k} <b>${v}</b></span>`).join('')}</p>` : ''}
  ${r.text ? `<p class="cn-prev__text">${esc(r.text)}</p>` : `<p class="cn-prev__text cn-muted">${T('ให้คะแนนอย่างเดียว ไม่ได้เขียนข้อความ')}</p>`}
  ${r.ref ? `<a class="cn-prev__ref" href="#/bookings/${esc(r.ref)}">${icon('book')}${T('การจอง {id}', { id: esc(r.ref) })}</a>` : ''}
  ${r.hidden ? `<p class="cn-busy cn-busy--info">${icon('info')}<span>${T('{brand} ซ่อนรีวิวนี้ไว้ ลูกค้าไม่เห็น จึงตอบไม่ได้', { brand: BRAND })}</span></p>`
    : r.reply ? `<div class="cn-prev__reply"><b>${T('คำตอบของร้าน')}</b><small>${T('ตอบเมื่อ {date} · ทุกคนเห็นใต้รีวิวนี้ในหน้าร้าน', { date: dDMY(r.repliedAt || r.date) })}</small><p>${esc(r.reply)}</p>
        <div class="cn-prev__acts">${C.btn(T('แก้ไขคำตอบ'), { size: 'sm', icon: 'edit', attrs: 'data-edit' })}${C.btn(T('ลบคำตอบ'), { size: 'sm', variant: 'ghost', attrs: 'data-del' })}</div></div>`
    : formHTML(r, s, '')}
</li>`;

const formHTML = (r, s, text) => `<form class="cn-prev__form" novalidate>
  <label class="gk-field"><span>${T('ตอบรีวิวนี้ (ทุกคนเห็นในหน้าร้าน)')}</span>
    <textarea class="gk-input" name="reply" rows="3" maxlength="${MAX}" placeholder="${T('ขอบคุณลูกค้า ตอบตรงประเด็น ไม่ใส่ข้อมูลส่วนตัวของลูกค้า')}">${esc(text)}</textarea></label>
  <div class="cn-quick" aria-label="${T('ข้อความตั้งต้น')}">${starters(r, s).map((t, i) => `<button type="button" class="cn-quick__b" data-start="${i}">${esc(t)}</button>`).join('')}</div>
  <div class="cn-prev__acts"><small class="cn-muted" data-left>${T('{n} ตัวอักษร', { n: MAX - text.length })}</small>
    ${text ? C.btn(T('ยกเลิก'), { size: 'sm', variant: 'ghost', attrs: 'data-cancel' }) : ''}${C.btn(T('ส่งคำตอบ'), { size: 'sm', variant: 'primary', icon: 'send', type: 'submit' })}</div>
</form>`;

/* the score travellers see; none before the first review */
const scoreShown = (s) => (s.reviews ? s.score.toFixed(1) : '–');
const scoreLine = (s) => (s.reviews ? `${scoreWord(s.score)} · ${T('{n} รีวิว', { n: s.reviews.toLocaleString('en-US') })}` : T('ยังไม่มีรีวิว'));

export default {
  head: () => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('รีวิวจากลูกค้า'),
    sub: T('ตอบได้รีวิวละหนึ่งคำตอบ คำตอบแสดงใต้รีวิวในหน้าร้านให้ทุกคนเห็น และลูกค้าได้รับการแจ้งเตือน ร้านที่ตอบรีวิวสม่ำเสมอดูน่าเชื่อถือกว่าสำหรับผู้เช่าคนถัดไป') }),
  counts: () => ({ reviews: store.reviewsUnanswered() }),
  body: () => {
    const s = shop();
    return `
    <div class="cn-prevsum" data-rise>
      <div class="gk-card cn-prevsum__box"><small>${T('คะแนนรวมที่ลูกค้าเห็น')}</small><b>${scoreShown(s)}</b><span>${scoreLine(s)}</span></div>
      <div class="gk-card cn-prevsum__box"><small>${T('รีวิวผ่าน {brand}', { brand: BRAND })}</small><b data-avg>–</b><span data-n>${T('กำลังโหลด…')}</span></div>
      <div class="gk-card cn-prevsum__box"><small>${T('ยังไม่ได้ตอบ')}</small><b data-open>–</b><span>${T('รีวิวที่รอคำตอบจากร้าน')}</span></div>
    </div>
    <div class="cn-prevbar">${C.seg('filter', [['unanswered', T('ยังไม่ตอบ')], ['all', T('ทั้งหมด')]], filter, { size: 'sm' })}</div>
    <p class="cn-busy" data-state hidden></p>
    <ul class="cn-prevlist" data-list></ul>
    <button type="button" class="gk-btn cn-prevmore" data-more hidden>${T('ดูรีวิวเพิ่ม')}</button>`;
  },
  mount(el, sub, app) {
    const s = shop(), list = el.querySelector('[data-list]'), more = el.querySelector('[data-more]'), state = el.querySelector('[data-state]');
    let rows = [], offset = 0, open = 0, alive = true;
    const byId = (id) => rows.find((r) => r.id === id);
    const say = (text) => { state.hidden = !text; state.innerHTML = text ? `${icon('info')}<span>${text}</span>` : ''; };
    const load = async (fresh) => {
      if (fresh) { offset = 0; rows = []; }
      more.disabled = true;
      try {
        const r = await store.partnerReviews({ filter, offset, limit: 10 });
        if (!alive) return;
        rows = fresh ? r.list : [...rows, ...r.list]; offset += r.list.length;
        el.querySelector('[data-avg]').textContent = r.average == null ? '–' : r.average.toFixed(1);
        el.querySelector('[data-n]').textContent = filter === 'all' ? T('{n} รีวิวที่เขียนบน {brand}', { n: r.total, brand: BRAND }) : T('คะแนนเฉลี่ยของรีวิวในระบบ');
        open = r.unanswered; el.querySelector('[data-open]').textContent = open;
        const total = el.querySelectorAll('.cn-prevsum__box')[0];   // the shop's overall score, as the database has it now
        const now = shop();   // store.shop() hands out a copy: read it again after the load updated the score
        total.querySelector('b').textContent = scoreShown(now); total.querySelector('span').textContent = scoreLine(now);
        list.innerHTML = rows.map((x) => reviewHTML(x, s)).join('');
        say(rows.length ? '' : filter === 'unanswered' ? T('ตอบครบทุกรีวิวแล้ว') : T('ยังไม่มีรีวิว เมื่อลูกค้าคืนรถและเขียนรีวิว จะขึ้นที่นี่'));
        more.hidden = offset >= r.total;
        app.refreshCounts();
      } catch (e) {
        if (alive) say(T('โหลดรีวิวไม่ได้ ลองใหม่อีกครั้ง'));
      } finally { more.disabled = false; }
    };
    const redraw = (r) => { const li = list.querySelector(`[data-id="${CSS.escape(r.id)}"]`); if (li) { li.outerHTML = reviewHTML(r, s); } };
    const send = async (r, text, form) => {
      const btn = form?.querySelector('[type=submit]'); if (btn) btn.disabled = true;
      try {
        const had = !!r.reply, next = await store.replyReview(r.id, text);
        Object.assign(r, next || { reply: text });
        redraw(r);
        open += had === !!text ? 0 : text ? -1 : 1;
        el.querySelector('[data-open]').textContent = open;
        app.refreshCounts();
        toast(text ? T('ส่งคำตอบแล้ว ลูกค้าเห็นในหน้าร้าน') : T('ลบคำตอบแล้ว'), { icon: 'check' });
      } catch (e) {
        toast(e.code === 'review_hidden' ? T('รีวิวนี้ถูกซ่อนแล้ว ตอบไม่ได้') : errorText(e) || T('ส่งไม่สำเร็จ ลองใหม่อีกครั้ง'), { tone: 'warn' });
        if (btn) btn.disabled = false;
      }
    };

    C.bindSeg(el.querySelector('.cn-prevbar'), (k, v) => { filter = v; load(true); });
    more.addEventListener('click', () => load(false));
    list.addEventListener('input', (e) => {
      const f = e.target.closest('.cn-prev__form'); if (!f) return;
      f.querySelector('[data-left]').textContent = T('{n} ตัวอักษร', { n: MAX - e.target.value.length });
    });
    list.addEventListener('click', (e) => {
      const li = e.target.closest('.cn-prev'); if (!li) return;
      const r = byId(li.dataset.id); if (!r) return;
      const start = e.target.closest('[data-start]');
      if (start) { const ta = li.querySelector('textarea'); ta.value = starters(r, s)[+start.dataset.start]; ta.dispatchEvent(new Event('input', { bubbles: true })); ta.focus(); return; }
      if (e.target.closest('[data-edit]')) { li.querySelector('.cn-prev__reply').outerHTML = formHTML(r, s, r.reply); li.querySelector('textarea').focus(); return; }
      if (e.target.closest('[data-cancel]')) { redraw(r); return; }
      if (e.target.closest('[data-del]')) {
        modal({ title: T('ลบคำตอบนี้?'), body: C.raw(`<p>${T('คำตอบจะหายไปจากหน้าร้าน ลูกค้าคนอื่นจะไม่เห็นแล้ว คุณตอบใหม่ได้ภายหลัง')}</p>`),
          foot: C.raw(`${C.btn(T('เก็บไว้'), { attrs: 'data-close' })}${C.btn(T('ลบคำตอบ'), { variant: 'primary', attrs: 'data-ok' })}`),
          onMount: (box, close) => box.querySelector('[data-ok]').addEventListener('click', () => { close(); send(r, ''); }) });
      }
    });
    list.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target, li = f.closest('.cn-prev'), r = byId(li.dataset.id), text = f.reply.value.trim();
      if (!text) { toast(T('พิมพ์คำตอบก่อนส่ง'), { tone: 'warn' }); f.reply.focus(); return; }
      if (text.includes('...')) { toast(T('แก้ "..." ในข้อความตั้งต้นให้เป็นเรื่องจริงก่อนส่ง'), { tone: 'warn' }); f.reply.focus(); return; }
      send(r, text, f);
    });
    load(true);
    return () => { alive = false; };
  },
};
