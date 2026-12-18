/* คำตอบสำเร็จรูป (msg.quick_replies, 0064): the row of ready answers over the reply box in ข้อความ, and the drawer that
   manages them ("จัดการ"). An answer may hold the shop's facts as {เวลาเปิด} {มัดจำ}…: they are filled in when it is
   sent, so changing a price in one place changes every answer that names it. Anyone on the team may edit them. */
import * as C from '@gecko-ui-kit/components';
import { drawer, toast, confirm } from '@gecko-ui-kit/overlays';
import { store } from '../../store.js';
import { addonsOf } from '../../data/catalog.js';
import { REPLY_TOKENS, replyFacts, fillReply } from '../../data/rules.js';
import { esc, icon } from '../../ui.js';
import { T } from '../../i18n.js';
import { quiet } from '../../remote.js';

const SAY = { changed: T('มีคนแก้คำตอบนี้ไปก่อน โหลดรายการล่าสุดแล้ว'), too_many_replies: T('มีคำตอบสำเร็จรูปได้สูงสุด 30 ข้อ'), unknown_reply: T('คำตอบนี้ถูกลบไปแล้ว') };
const failed = (err) => { if (!quiet(err)) toast(SAY[err?.code] || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); };
const TOKEN_WORD = { open: T('เวลาเปิด'), close: T('เวลาปิด'), deposit: T('มัดจำ'), delivery: T('ค่าส่งรถ'), map: T('ลิงก์แผนที่') };
/** an answer as the list shows it: its tokens as orange labels */
const marked = (text) => REPLY_TOKENS.reduce((s, [th, en]) => s.replaceAll(`{${th}}`, `<span class="cn-qr__tok">${TOKEN_WORD[en]}</span>`)
  .replaceAll(`{${en}}`, `<span class="cn-qr__tok">${TOKEN_WORD[en]}</span>`), esc(text));

const factsOf = (shop) => replyFacts(shop, addonsOf(shop).find((a) => a.id === 'delivery'));

/** the row over the reply box: one button per answer, and "จัดการ" · send(text) sends an answer as it is filled in */
export function mountQuickReplies(bar, { shop, send }) {
  let list = [], gone = false;
  const draw = () => {
    if (gone) return;
    const f = factsOf(shop);
    bar.innerHTML = `${list.map((r) => `<button type="button" class="cn-quick__b" data-qr="${esc(r.id)}" title="${esc(fillReply(r.body, f))}">${esc(r.title)}</button>`).join('')}
      <button type="button" class="cn-quick__b cn-quick__b--manage" data-qr-manage>${icon('sliders')}${T('จัดการ')}</button>`;
  };
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-qr],[data-qr-manage]'); if (!b) return;
    if (b.dataset.qrManage !== undefined) return manage(shop, list, (next) => { list = next; draw(); });
    const r = list.find((x) => x.id === b.dataset.qr); if (r) send(fillReply(r.body, factsOf(shop)));
  });
  store.quickReplies().then((x) => { list = x; draw(); }).catch(() => { list = []; draw(); });
  return () => { gone = true; };
}

/** the drawer: the answers in order (move up, edit, remove) and a form to add or change one, with how it will read */
function manage(shop, start, changed) {
  let list = start, editing = null;   // null: adding a new one
  drawer({
    title: T('คำตอบสำเร็จรูป'),
    body: C.raw(`<div class="cn-qr" data-qr-box></div>`),
    onMount(box, close) {
      const root = box.querySelector('[data-qr-box]');
      const draw = () => {
        const e = list.find((r) => r.id === editing);
        root.innerHTML = `<p class="cn-muted cn-qr__lead">${T('กดใช้ได้จากกล่องข้อความ ค่าในป้ายสีส้มดึงจากข้อมูลร้านเสมอ แก้ราคาที่เดียวแล้วคำตอบเปลี่ยนตาม')}</p>
          ${list.length ? `<ol class="cn-qr__list">${list.map((r, i) => `<li class="${r.id === editing ? 'is-on' : ''}">
              <div><b>${esc(r.title)}</b><small>${marked(r.body)}</small></div>
              <span class="cn-qr__acts">${i ? C.iconBtn('arrowR', T('เลื่อนขึ้น'), { size: 'sm', cls: 'cn-qr__up', attrs: `data-up="${esc(r.id)}"` }) : ''}
                ${C.iconBtn('edit', T('แก้ {title}', { title: r.title }), { size: 'sm', attrs: `data-edit="${esc(r.id)}"` })}</span></li>`).join('')}</ol>`
            : C.empty('chat', T('ยังไม่มีคำตอบสำเร็จรูป'), T('เพิ่มคำตอบที่ใช้บ่อยด้านล่าง'))}
          <form class="cn-qr__form" novalidate>
            <h3>${e ? T('แก้คำตอบ') : T('เพิ่มคำตอบ')}</h3>
            ${C.field(T('หัวข้อบนปุ่ม'), `<input class="gk-input" name="title" maxlength="40" required value="${esc(e?.title || '')}">`)}
            ${C.field(T('ข้อความ'), `<textarea class="gk-input" name="body" maxlength="1000" rows="4" required>${esc(e?.body || '')}</textarea>`)}
            <div class="cn-qr__tokens"><span class="cn-muted">${T('แทรก:')}</span>${REPLY_TOKENS.map(([th, en]) => `<button type="button" class="cn-qr__tok" data-tok="${th}">${TOKEN_WORD[en]}</button>`).join('')}</div>
            <div class="cn-qr__pv" aria-live="polite"><small class="cn-muted">${T('ลูกค้าจะเห็น')}</small><span data-pv></span></div>
            <div class="cn-qr__foot">${e ? C.btn(T('ลบ'), { variant: 'ghost', attrs: 'data-del' }) : ''}<span class="cn-grow"></span>
              ${e ? C.btn(T('เพิ่มคำตอบใหม่'), { attrs: 'data-new' }) : ''}${C.btn(e ? T('บันทึก') : T('เพิ่ม'), { variant: 'primary', type: 'submit' })}</div>
          </form>`;
        const form = root.querySelector('form'), body = form.body;
        const pv = () => { root.querySelector('[data-pv]').textContent = fillReply(body.value, factsOf(shop)) || '—'; };
        body.addEventListener('input', pv); pv();
        root.querySelectorAll('[data-tok]').forEach((b) => b.addEventListener('click', () => {
          const at = body.selectionStart ?? body.value.length, tok = `{${b.dataset.tok}}`;
          body.setRangeText(tok, at, body.selectionEnd ?? at, 'end'); body.focus({ preventScroll: true }); pv();
        }));
        const run = async (fn, msg) => {
          try { list = await fn(); changed(list); if (msg) toast(msg, { icon: 'check' }); draw(); return true; }
          catch (err) { failed(err); if (err?.code === 'changed' || err?.code === 'unknown_reply') { list = await store.quickReplies(); changed(list); editing = null; draw(); } return false; }
        };
        root.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => { editing = b.dataset.edit; draw(); root.querySelector('[name=title]').focus({ preventScroll: true }); }));
        root.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => {
          const ids = list.map((r) => r.id), i = ids.indexOf(b.dataset.up);
          [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
          run(() => store.orderQuickReplies(ids));
        }));
        root.querySelector('[data-new]')?.addEventListener('click', () => { editing = null; draw(); });
        root.querySelector('[data-del]')?.addEventListener('click', async () => {
          if (!(await confirm({ title: T('ลบคำตอบ "{title}"?', { title: e.title }), body: T('ลบแล้วปุ่มนี้จะหายจากกล่องข้อความของทุกคนในทีม'), ok: T('ลบ'), danger: true }))) return;
          const id = editing; editing = null;
          run(() => store.removeQuickReply(id), T('ลบคำตอบแล้ว'));
        });
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const v = { title: form.title.value.trim(), body: body.value.trim() };
          if (!v.title || !v.body) { (v.title ? body : form.title).focus({ preventScroll: true }); return toast(T('ใส่หัวข้อและข้อความ'), { warn: true }); }
          const ok = await run(() => (e ? store.editQuickReply(e.id, { ...v, rowVersion: e.rowVersion }) : store.addQuickReply(v)), e ? T('บันทึกคำตอบแล้ว') : T('เพิ่มคำตอบแล้ว'));
          if (ok && !e) { editing = null; draw(); }
        });
      };
      draw();
    },
  });
}
