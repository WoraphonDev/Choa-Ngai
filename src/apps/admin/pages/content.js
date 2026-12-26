/* หลังบ้าน › ดูแลเนื้อหา: คำถามที่พบบ่อย and คู่มือจุดหมาย (mockup B in output/design/new-admin-pages: a table, and the
   row opens in the kit's drawer on the right, a bottom sheet on phones; nothing on the page moves).
   - คำถามที่พบบ่อย (content.faqs, 0063): the help page's questions in their groups (catalog.choices 'faq_group'),
     dragged into order inside a group; a question is a draft until published, and may show only while paying online
     is on or off. Answers carry links [words](partner:join) and settings {booking.free_cancel_hours}.
   - คู่มือจุดหมาย (content.area_contents): destination × topic for one language at a time; a text is written as a
     draft, checked (reviewed), then published, and only published ones reach /rent/<place>.
   Everyone on the team edits both (server/admin/content.js); every change asks why (the change history). */
import * as C from '@gecko-ui-kit/components';
import { drawer, toast } from '@gecko-ui-kit/overlays';
import { adm, problem, askReason, when } from '../lib.js';
import { esc, icon } from '../../../ui.js';
import { linkTo } from '../../shell.js';
import { NAMED, answerHtml } from '../../../data/faqs.js';
import { SETTINGS } from '../../../config.js';
import { SECTIONS } from '../../../data/places.js';

const LANGS = [['th', 'ไทย'], ['en', 'English'], ['zh', '中文']];
const SHOWS = [['', 'ทุกกรณี'], ['payments_on', 'เฉพาะตอนเปิดจ่ายเงินออนไลน์'], ['payments_off', 'เฉพาะตอนปิดจ่ายเงินออนไลน์ (จ่ายที่ร้าน)']];
const say = (e) => ({ changed: 'มีคนแก้รายการนี้ไปก่อนแล้ว ปิดแล้วเปิดใหม่อีกครั้ง', unchanged: 'ยังไม่ได้แก้อะไร', code_taken: 'รหัสนี้มีอยู่แล้ว',
  invalid_choice: 'หมวดนี้ถูกปิดใช้งานแล้ว', unknown_city: 'ไม่พบจุดหมายนี้แล้ว' }[e?.code] || (e?.code === 'invalid' ? invalidSay(e) : problem(e)));
const invalidSay = (e) => {
  const f = e?.body?.issues?.[0] || {};
  const at = String(f.path ?? '').split('.')[0];
  if (f.message === 'pair') return 'ภาษาอังกฤษหรือจีน ต้องมีทั้งคำถามและคำตอบ (หรือเว้นว่างทั้งคู่)';
  if (f.message === 'link') return 'ลิงก์ในคำตอบใช้ได้แค่ partner:… customer:… #/… หรือ https://…';
  if (f.message === 'reason' || at === 'reason') return 'ใส่เหตุผลอย่างน้อย 5 ตัวอักษร';
  if (at === 'code') return 'รหัสใช้ a–z ตัวเลข และ _ ขึ้นต้นด้วยตัวอักษร';
  return 'ข้อมูลไม่ครบหรือไม่ถูกต้อง';
};
/* the three language pills: filled when that language is written */
const pills = (have) => `<span class="cn-cms__langs">${LANGS.map(([l]) => `<span class="${have.includes(l) ? 'is-on' : ''}">${l.toUpperCase()}</span>`).join('')}</span>`;
const val = (box, name) => box.querySelector(`[name="${name}"]`)?.value.trim() ?? '';
/* the kit's drawer, with what the row is (status, who changed it last) on top of its form */
const sheet = ({ meta = '', body, ...o }) => drawer({ ...o, body: C.raw(`${meta ? `<div class="cn-cms__meta">${meta}</div>` : ''}${body}`) });
const input = (name, label, v = '', attrs = '') => C.field(label, `<input class="gk-input" name="${name}" value="${esc(v ?? '')}" ${attrs}>`);
const area = (name, label, v = '', rows = 5, attrs = '') => C.field(label, `<textarea class="gk-input" name="${name}" rows="${rows}" ${attrs}>${esc(v ?? '')}</textarea>`);
const why = (hint) => `<label class="gk-field cn-cms__why"><span>เหตุผลที่แก้ (เก็บในประวัติการแก้ไข)</span><input class="gk-input" name="reason" maxlength="300" placeholder="${esc(hint)}"></label>`;
/* a drawer's form: language tabs show one language's fields at a time */
const bindLangs = (box) => C.bindSeg(box, (name, v) => { if (name === 'flang') box.querySelectorAll('[data-lang]').forEach((x) => { x.hidden = x.dataset.lang !== v; }); });
const busy = (box, on) => box.querySelectorAll('.gk-drawer__foot button').forEach((b) => { b.disabled = on; });
const fail = (box, msg) => { const p = box.querySelector('[data-err]'); if (p) { p.textContent = msg; p.hidden = !msg; } };

/* ======================= คำถามที่พบบ่อย ======================= */
const FAQ_FILTERS = [['all', 'ทั้งหมด', () => true], ['draft', 'ร่าง', (f) => f.status === 'draft'], ['en', 'ขาดภาษาอังกฤษ', (f) => !f.questionEn],
  ['zh', 'ขาดภาษาจีน', (f) => !f.questionZh], ['off', 'ปิดใช้งาน', (f) => !!f.archivedAt]];

export const faqsPage = {
  head: () => ({ eyebrow: 'ดูแลเนื้อหา', title: 'คำถามที่พบบ่อย', sub: 'คำถามในหน้าช่วยเหลือของลูกค้าและร้าน แก้คำตอบได้เองโดยไม่ต้องรอแก้โค้ด กดแก้ไขเพื่อเปิดด้านขวา ลากแถวเพื่อเรียงลำดับในหมวด' }),
  body: () => `<div class="cn-cms" data-faqs>
      <div class="cn-cms__bar"><div class="cn-cms__tools"><input class="gk-input cn-cms__find" type="search" placeholder="ค้นคำถามหรือคำตอบ" data-find aria-label="ค้นคำถาม"><div data-filters></div></div>
        <div class="cn-cms__end"><a class="gk-btn gk-btn--sm gk-btn--ghost" href="${esc(linkTo('customer', 'help'))}" target="_blank" rel="noopener">${icon('eye')}<span>ดูหน้าช่วยเหลือ</span></a>
        ${C.btn('เพิ่มคำถาม', { variant: 'primary', size: 'sm', icon: 'plus', attrs: 'data-add' })}</div></div>
      <div class="gk-card cn-cms__card" data-main><p class="cn-loading">กำลังโหลด…</p></div>
      <p class="cn-muted cn-cms__hint">${icon('info')}<span>คำตอบใส่ลิงก์ได้แบบ <code>[ข้อความ](partner:join)</code> และใส่ค่าตั้งค่ากลางแบบ <code>{booking.late_day_minutes}</code> (ชื่อตามหน้าค่าตั้งค่ากลาง) ซึ่งจะแสดงค่าปัจจุบันเสมอ ตอนนี้แสดงเป็น <b>${esc(SETTINGS['booking.late_day_minutes'])}</b> · ดูคำตอบที่แสดงจริงได้ในหน้าต่างแก้ไข</span></p>
    </div>`,
  async mount(el) {
    const main = el.querySelector('[data-main]'), filters = el.querySelector('[data-filters]');
    let faqs = [], groups = [], filter = 'all', find = '', gone = false;
    const groupName = (code) => groups.find((g) => g.code === code)?.name || code;

    const drawFilters = () => {
      filters.innerHTML = C.seg('ffilter', FAQ_FILTERS.map(([k, label, ok]) => [k, `${label} ${faqs.filter((f) => (k === 'off' ? true : !f.archivedAt) && ok(f)).length}`]), filter, { size: 'sm' });
    };
    const draw = () => {
      const q = find.trim().toLowerCase(), ok = FAQ_FILTERS.find(([k]) => k === filter)[2];
      const shown = faqs.filter((f) => (filter === 'off' ? true : !f.archivedAt) && ok(f)
        && (!q || `${f.questionTh} ${f.questionEn || ''} ${f.answerTh} ${f.code}`.toLowerCase().includes(q)));
      const canDrag = filter === 'all' && !q;
      const known = new Set(groups.map((g) => g.code));
      const order = [...groups.map((g) => g.code), ...new Set(shown.map((f) => f.groupCode).filter((c) => !known.has(c)))];
      const rows = order.map((g) => [g, shown.filter((f) => f.groupCode === g)]).filter(([, l]) => l.length);
      main.innerHTML = rows.length ? `<div class="gk-table-wrap"><table class="gk-table cn-cms__table"><thead><tr><th class="cn-cms__gripcol"></th><th>คำถาม</th><th>ภาษา</th><th>แสดงเมื่อ</th><th>สถานะ</th><th></th></tr></thead>
        <tbody data-rows>${rows.map(([g, list]) => `<tr class="cn-cms__grp"><td colspan="6">${esc(groupName(g))}<small>${list.length} คำถาม${groups.find((x) => x.code === g)?.archived ? ' · หมวดนี้ปิดใช้งานแล้ว' : ''}</small></td></tr>
          ${list.map((f) => { const drag = canDrag && !f.archivedAt;
            return `<tr data-id="${esc(f.id)}" data-group="${esc(g)}" class="${f.archivedAt ? 'is-off' : ''}"${drag ? ' draggable="true"' : ''}><td class="cn-cms__grip">${drag ? '⋮⋮' : ''}</td>
            <td class="cn-cms__name"><b>${esc(f.questionTh)}</b><small>${esc(f.questionEn || '—')}</small></td>
            <td data-l="ภาษา">${pills(['th', f.questionEn && 'en', f.questionZh && 'zh'].filter(Boolean))}</td>
            <td data-l="แสดงเมื่อ" class="cn-small">${f.showsWhen ? esc(SHOWS.find(([k]) => k === f.showsWhen)[1].replace('เฉพาะตอน', '')) : '<span class="cn-muted">ทุกกรณี</span>'}</td>
            <td>${f.archivedAt ? C.tag('ปิดใช้งาน', '') : f.status === 'published' ? C.tag('เผยแพร่', 'good') : C.tag('ร่าง', 'warn')}</td>
            <td><div class="cn-cat__acts">${f.archivedAt ? C.btn('เปิดใช้อีกครั้ง', { size: 'sm', attrs: 'data-restore' }) : C.btn('แก้ไข', { size: 'sm', icon: 'edit', attrs: 'data-edit' })}</div></td></tr>`; }).join('')}`).join('')}
        </tbody></table></div>${canDrag ? '' : '<p class="cn-muted cn-cms__note">เรียงลำดับได้เมื่อดู “ทั้งหมด” และไม่ได้ค้นหา</p>'}`
        : C.empty('help', faqs.length ? 'ไม่พบคำถามที่ตรงกับตัวกรอง' : 'ยังไม่มีคำถาม', faqs.length ? 'ลองล้างคำค้นหรือเลือกตัวกรองอื่น' : 'กด “เพิ่มคำถาม” เพื่อเริ่ม');
    };
    const load = async () => {
      try { ({ faqs, groups } = await adm('/faqs')); } catch (e) { main.innerHTML = C.empty('info', 'โหลดไม่ได้', esc(problem(e))); return; }
      if (gone) return;
      drawFilters(); draw();
    };

    /* the editor, in the kit's drawer (a bottom sheet on phones) */
    const open = (f) => {
      const isNew = !f, live = groups.filter((g) => !g.archived || g.code === f?.groupCode);
      const langBlock = (l, label) => `<div data-lang="${l}"${l === 'th' ? '' : ' hidden'}>
        ${input(`question_${l}`, `คำถาม (${label})${l === 'th' ? '' : ' ไม่บังคับ'}`, f?.[`question${l[0].toUpperCase()}${l[1]}`], 'maxlength="200"')}
        ${area(`answer_${l}`, `คำตอบ (${label})`, f?.[`answer${l[0].toUpperCase()}${l[1]}`], 6, `maxlength="2000" data-answer="${l}"`)}
        <div class="cn-cms__preview"><small class="cn-muted">ตัวอย่างที่ลูกค้าเห็น</small><div data-preview="${l}"></div><div data-unknown="${l}"></div></div></div>`;
      sheet({
        title: isNew ? 'เพิ่มคำถาม' : f.questionTh,
        meta: (isNew ? '' : `<p class="cn-muted cn-small">${esc(groupName(f.groupCode))} · <code>${esc(f.code)}</code> · แก้ล่าสุด ${esc(f.updatedBy || '')} ${when(f.updatedAt)}</p>
          <div class="cn-cms__headtags">${f.status === 'published' ? C.tag('เผยแพร่', 'good') : C.tag('ร่าง', 'warn')}
          <a class="gk-btn gk-btn--sm gk-btn--ghost" href="${esc(linkTo('customer', `help?q=${f.code}`))}" target="_blank" rel="noopener">${icon('eye')}<span>ดูบนเว็บ</span></a></div>`),
        body: (`<form class="cn-cms__form" data-form novalidate>
          ${isNew ? input('code', 'รหัส (ใช้ในลิงก์ #/help?q=รหัส เปลี่ยนภายหลังไม่ได้)', '', 'pattern="[a-z][a-z0-9_]{1,39}" maxlength="40" placeholder="เช่น late_return"') : ''}
          <div class="cn-cms__two">${C.field('หมวด', C.select(live.map((g) => [g.code, g.name]), f?.groupCode || live[0]?.code, 'name="group"'))}
            ${C.field('แสดงเมื่อ', C.select(SHOWS, f?.showsWhen || '', 'name="shows"'))}</div>
          ${C.seg('flang', LANGS, 'th', { size: 'sm' })}
          ${LANGS.map(([l, label]) => langBlock(l, label)).join('')}
          ${why(isNew ? 'เช่น ลูกค้าถามเรื่องนี้บ่อย' : 'เช่น ไม่อ้าง 24/48 ชม. แล้ว ให้ตรงกับร้าน')}
          <p class="cn-cms__err" data-err hidden></p></form>`),
        foot: C.raw(`${isNew ? '' : C.btn('ปิดใช้งาน', { variant: 'ghost', size: 'sm', attrs: 'data-archive' })}<span class="cn-cms__grow"></span>
          ${C.btn('บันทึกเป็นร่าง', { size: 'sm', attrs: 'data-save="draft"' })}${C.btn('บันทึกและเผยแพร่', { variant: 'primary', size: 'sm', attrs: 'data-save="publish"' })}`),
        onMount: (box, close) => {
          bindLangs(box);
          /* a {key} that is not a setting shows on the help page as typed: say so under the preview (SYSTEM-CHECK ข้อ 6) */
          const unknownShown = {};
          const warnUnknown = (l, text) => {
            const keys = [...new Set([...text.matchAll(/\{([a-z_]+\.[a-z_.]+)\}/g)].map((m) => m[1]).filter((k) => !(k in SETTINGS) && !Object.hasOwn(NAMED, k)))];
            const box2 = box.querySelector(`[data-unknown="${l}"]`);
            if (!box2 || unknownShown[l] === keys.join()) return;
            unknownShown[l] = keys.join(); box2.innerHTML = '';
            if (keys.length) C.alert(box2, { tone: 'warn', look: 'soft', title: 'ไม่พบค่าตั้งค่านี้',
              body: `${keys.map((k) => `<code>{${esc(k)}}</code>`).join(' ')} จะแสดงเป็นข้อความตามที่พิมพ์ ดูชื่อที่ถูกต้องในหน้าค่าตั้งค่ากลาง` });
          };
          const preview = (l) => { const p = box.querySelector(`[data-preview="${l}"]`), text = val(box, `answer_${l}`);
            if (p) p.innerHTML = answerHtml(text, linkTo, SETTINGS, l) || '<span class="cn-muted">—</span>'; warnUnknown(l, text || ''); };
          LANGS.forEach(([l]) => { preview(l); box.querySelector(`[data-answer="${l}"]`)?.addEventListener('input', () => preview(l)); });
          box.querySelectorAll('[data-save]').forEach((b) => b.addEventListener('click', async () => {
            fail(box, '');
            const v = { groupCode: val(box, 'group'), showsWhen: val(box, 'shows') || null, publish: b.dataset.save === 'publish', reason: val(box, 'reason') };
            for (const [l] of LANGS) { const L = l[0].toUpperCase() + l[1]; v[`question${L}`] = val(box, `question_${l}`) || null; v[`answer${L}`] = val(box, `answer_${l}`) || null; }
            if (!v.questionTh || !v.answerTh) return fail(box, 'ใส่คำถามและคำตอบภาษาไทย');
            if (v.reason.length < 5) return fail(box, 'ใส่เหตุผลอย่างน้อย 5 ตัวอักษร');
            busy(box, true);
            try {
              if (isNew) await adm('/faqs', { method: 'POST', body: { ...v, code: val(box, 'code') } });
              else await adm(`/faqs/${f.id}`, { method: 'PUT', body: { ...v, rowVersion: f.rowVersion } });
              toast(v.publish ? 'บันทึกและเผยแพร่แล้ว' : 'บันทึกเป็นร่างแล้ว', { icon: 'check' }); close(); load();
            } catch (e) { fail(box, say(e)); busy(box, false); }
          }));
          box.querySelector('[data-archive]')?.addEventListener('click', async () => {
            const reason = await askReason({ title: 'ปิดใช้งานคำถามนี้?', body: C.html`<p class="cn-muted">ลูกค้าจะไม่เห็นคำถามนี้ เปิดใช้อีกครั้งได้ภายหลัง (กลับมาเป็นร่าง)</p>`, ok: 'ปิดใช้งาน', danger: true, placeholder: 'เช่น ไม่ใช้นโยบายนี้แล้ว' });
            if (!reason) return;
            try { await adm(`/faqs/${f.id}/archived`, { method: 'PUT', body: { archived: true, reason } }); toast('ปิดใช้งานแล้ว', { icon: 'check' }); close(); load(); }
            catch (e) { fail(box, say(e)); }
          });
        },
      });
    };

    el.querySelector('[data-add]').addEventListener('click', () => (groups.some((g) => !g.archived) ? open(null) : toast('ยังไม่มีหมวด เพิ่มหมวดที่ ข้อมูลกลาง › รายการตัวเลือก', { warn: true })));
    el.querySelector('[data-find]').addEventListener('input', (e) => { find = e.target.value; draw(); });
    C.bindSeg(filters, (name, v) => { if (name === 'ffilter') { filter = v; draw(); } });
    main.addEventListener('click', async (e) => {
      const tr = e.target.closest('tr[data-id]'); if (!tr) return;
      const f = faqs.find((x) => x.id === tr.dataset.id); if (!f) return;
      if (e.target.closest('[data-edit]')) open(f);
      else if (e.target.closest('[data-restore]')) {
        const reason = await askReason({ title: 'เปิดใช้คำถามนี้อีกครั้ง?', body: C.html`<p class="cn-muted">กลับมาเป็นร่าง กดเผยแพร่เมื่อพร้อม</p>`, ok: 'เปิดใช้', placeholder: 'เช่น กลับมาใช้นโยบายนี้' });
        if (!reason) return;
        try { await adm(`/faqs/${f.id}/archived`, { method: 'PUT', body: { archived: false, reason } }); toast('เปิดใช้แล้ว เป็นร่าง', { icon: 'check' }); load(); }
        catch (err) { toast(say(err), { warn: true }); }
      }
    });
    /* drag a question up or down inside its group (another group's rows refuse the drop) */
    let dragging = null;
    main.addEventListener('dragstart', (e) => { dragging = e.target.closest('tr[draggable]'); if (dragging) { dragging.classList.add('is-drag'); e.dataTransfer.effectAllowed = 'move'; } });
    main.addEventListener('dragover', (e) => {
      const over = e.target.closest('tr[data-id]');
      if (!dragging || !over || over === dragging || over.dataset.group !== dragging.dataset.group || over.classList.contains('is-off')) return;
      e.preventDefault();
      const r = over.getBoundingClientRect();
      over.parentNode.insertBefore(dragging, e.clientY > r.top + r.height / 2 ? over.nextSibling : over);
    });
    main.addEventListener('dragend', async () => {
      if (!dragging) return;
      const g = dragging.dataset.group; dragging.classList.remove('is-drag'); dragging = null;
      const ids = [...main.querySelectorAll(`tr[data-id][data-group="${CSS.escape(g)}"]:not(.is-off)`)].map((r) => r.dataset.id);
      const before = faqs.filter((f) => f.groupCode === g && !f.archivedAt).map((f) => f.id);
      if (ids.join() === before.join()) return;
      try { await adm('/faqs/order', { method: 'PUT', body: { group: g, ids } }); toast('เรียงลำดับใหม่แล้ว', { icon: 'check' }); }
      catch (err) { toast(say(err), { warn: true }); }
      load();
    });
    await load();
    return () => { gone = true; };
  },
};

/* ======================= คู่มือจุดหมาย ======================= */
const AREA = { published: ['เผยแพร่', 'good', 'is-pub'], reviewed: ['ตรวจแล้ว รอเผยแพร่', 'warn', 'is-rev'], draft: ['ร่าง', '', 'is-draft'] };
const dot = (status) => `<i class="cn-cms__dot ${status ? AREA[status][2] : 'is-none'}" aria-hidden="true"></i>`;
const SHORT = { intro: 'ภาพรวม', roads: 'ถนน', documents: 'ใบขับขี่', fuel: 'น้ำมัน', seasons: 'ฤดูกาล', tips: 'เคล็ดลับ' };

export const areaGuidesPage = {
  head: () => ({ eyebrow: 'ดูแลเนื้อหา', title: 'คู่มือจุดหมาย', sub: 'เนื้อหาเสริมของหน้าเช่ารถแต่ละจุดหมาย (/rent/…) ทั้งประเทศในตารางเดียว กดช่องเพื่อเขียนหรือตรวจ เฉพาะที่เผยแพร่แล้วขึ้นเว็บ' }),
  body: () => `<div class="cn-cms" data-area>
      <div class="cn-cms__bar"><div class="cn-cms__tools"><span class="cn-cms__legend">${dot('published')} เผยแพร่ ${dot('reviewed')} ตรวจแล้ว ${dot('draft')} ร่าง ${dot(null)} ยังไม่มี</span></div>
        <div class="cn-cms__end">${C.seg('alang', LANGS, 'th', { size: 'sm' })}</div></div>
      <div class="gk-card cn-cms__card" data-main><p class="cn-loading">กำลังโหลด…</p></div>
      <p class="cn-muted cn-cms__hint">${icon('info')}<span>ตัวเลข ราคา และร้านในหน้าจุดหมายสร้างจากข้อมูลจริงเสมอ หน้านี้เป็นเนื้อหาเสริมจากคนในพื้นที่ เขียนตาม docs/content/fact-sheet-template.md</span></p>
    </div>`,
  async mount(el) {
    const main = el.querySelector('[data-main]');
    let cities = [], rows = [], lang = 'th', gone = false;
    const rowOf = (cityId, section, l = lang) => rows.find((r) => r.cityId === cityId && r.sectionCode === section && r.language === l);
    const secOf = (id) => SECTIONS.find((s) => s.id === id);

    const draw = () => {
      main.innerHTML = cities.length ? `<div class="gk-table-wrap"><table class="gk-table cn-cms__matrix"><thead><tr><th>จุดหมาย</th>
          ${SECTIONS.map((s) => `<th class="cn-cms__c" title="${esc(s.title.th)}">${esc(SHORT[s.id] || s.title.th)}</th>`).join('')}<th class="cn-num">เผยแพร่</th></tr></thead>
        <tbody>${cities.map((c) => { const done = SECTIONS.filter((s) => rowOf(c.id, s.id)?.status === 'published').length;
          return `<tr><td><b>${esc(c.nameTh)}</b><small class="cn-muted">${esc(c.nameEn)}</small></td>
            ${SECTIONS.map((s) => { const r = rowOf(c.id, s.id);
              return `<td class="cn-cms__c" data-l="${esc(SHORT[s.id] || s.title.th)}"><button type="button" class="cn-cms__cell" data-city="${esc(c.id)}" data-sec="${s.id}" aria-label="${esc(`${c.nameTh} · ${s.title.th}: ${r ? AREA[r.status][0] : 'ยังไม่มี'}`)}">${dot(r?.status)}</button></td>`; }).join('')}
            <td class="cn-num" data-l="เผยแพร่">${done}/${SECTIONS.length}</td></tr>`; }).join('')}</tbody></table></div>`
        : C.empty('pin', 'ยังไม่มีจุดหมาย', 'เพิ่มจุดหมายที่ ข้อมูลกลาง › รายการตัวเลือก');
    };
    const load = async () => {
      try { ({ cities, rows } = await adm('/area-contents')); } catch (e) { main.innerHTML = C.empty('info', 'โหลดไม่ได้', esc(problem(e))); return; }
      if (!gone) draw();
    };

    const open = (city, secId, l = lang) => {
      const s = secOf(secId), r = rowOf(city.id, secId, l);
      const others = LANGS.map(([x, label]) => { const o = rowOf(city.id, secId, x); return `${label} ${o ? AREA[o.status][0] : 'ยังไม่มี'}`; }).join(' · ');
      sheet({
        title: `${city.nameTh} · ${s.title.th}`,
        meta: (`<p class="cn-muted cn-small">${r ? `แก้ล่าสุด ${esc(r.updatedBy || '')} ${when(r.updatedAt)}${r.verifiedBy ? ` · ตรวจโดย ${esc(r.verifiedBy)}` : ''}` : 'ยังไม่มีเนื้อหาในภาษานี้'}</p>
          <div class="cn-cms__headtags">${r ? C.tag(AREA[r.status][0], AREA[r.status][1]) : C.tag('ยังไม่มี', '')}<small class="cn-muted">${esc(others)}</small></div>`),
        body: (`<form class="cn-cms__form" data-form novalidate>
          ${C.seg('dlang', LANGS, l, { size: 'sm' })}
          ${input('title', `หัวข้อ (${LANGS.find(([x]) => x === l)[1]})`, r?.title || s.title[l], 'maxlength="200"')}
          ${area('body', 'เนื้อหา (เว้นบรรทัดว่างเพื่อขึ้นย่อหน้าใหม่)', r?.body, 9, 'maxlength="5000"')}
          <div class="cn-cms__preview"><small class="cn-muted">สิ่งที่ควรมีในหัวข้อนี้</small><ul class="cn-small">${(s.ask || []).map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>
          ${input('remark', 'หมายเหตุทีมงาน (ไม่บังคับ ลูกค้าไม่เห็น)', r?.remark, 'maxlength="1000"')}
          ${why('เช่น ร้านในพื้นที่ส่งข้อมูลฤดูกาลมา')}
          <p class="cn-cms__err" data-err hidden></p></form>`),
        foot: C.raw(`<span class="cn-cms__grow"></span>${C.btn(r?.status === 'published' ? 'เลิกเผยแพร่ (เป็นร่าง)' : 'บันทึกเป็นร่าง', { size: 'sm', attrs: 'data-save="draft"' })}
          ${C.btn('ตรวจแล้ว', { size: 'sm', attrs: 'data-save="reviewed"' })}${C.btn('ตรวจแล้วและเผยแพร่', { variant: 'primary', size: 'sm', attrs: 'data-save="published"' })}`),
        onMount: (box, close) => {
          C.bindSeg(box, (name, v) => { if (name === 'dlang' && v !== l) { close(); setTimeout(() => open(city, secId, v), 0); } });
          box.querySelectorAll('[data-save]').forEach((b) => b.addEventListener('click', async () => {
            fail(box, '');
            const v = { cityId: city.id, sectionCode: secId, language: l, title: val(box, 'title'), body: val(box, 'body'), status: b.dataset.save,
              remark: val(box, 'remark') || null, reason: val(box, 'reason'), rowVersion: r?.rowVersion ?? null };
            if (v.title.length < 3) return fail(box, 'ใส่หัวข้ออย่างน้อย 3 ตัวอักษร');
            if (v.body.length < 20) return fail(box, 'เนื้อหาอย่างน้อย 20 ตัวอักษร');
            if (v.reason.length < 5) return fail(box, 'ใส่เหตุผลอย่างน้อย 5 ตัวอักษร');
            busy(box, true);
            try {
              await adm('/area-contents', { method: 'PUT', body: v });
              toast({ draft: 'บันทึกเป็นร่างแล้ว', reviewed: 'บันทึกว่าตรวจแล้ว', published: 'เผยแพร่แล้ว' }[v.status], { icon: 'check' }); close(); load();
            } catch (e) { fail(box, say(e)); busy(box, false); }
          }));
        },
      });
    };

    C.bindSeg(el.querySelector('.cn-cms__bar'), (name, v) => { if (name === 'alang') { lang = v; draw(); } });
    main.addEventListener('click', (e) => {
      const b = e.target.closest('[data-city]'); if (!b) return;
      const c = cities.find((x) => x.id === b.dataset.city); if (c) open(c, b.dataset.sec);
    });
    await load();
    return () => { gone = true; };
  },
};
