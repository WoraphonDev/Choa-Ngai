/* บริการของร้าน (S9, 0060), a card in ข้อมูลร้าน: the shop switches on what it really does for every rental, in groups, with a
   short note the customer sees (free within 5 km…). The preview beside the page follows before saving, and a bar says what
   changed. The "free …" services show to customers only while the add-on of that code is free (store.js scoreFrom), so the
   card says when an add-on's price hides one. The owner and managers change it; staff see it. GET/PUT /partner/services. */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { icon, esc } from '../../../ui.js';
import { T, LANG } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';

/* the groups of the mockup (S9 B); a service the catalog adds later goes to "other" */
const GROUPS = () => [
  ['ride', T('รับและส่งรถ'), ['delivery', 'port', 'late']],
  ['free', T('ของที่ให้ฟรี'), ['helmet2', 'rain', 'holder']],
  ['safe', T('ความสบายใจ'), ['nopassport', 'roadside', 'newbikes']],
  ['more', T('บริการอื่น'), ['english', 'card', 'luggage']],
];
const PH = () => ({
  delivery: T('เช่น ฟรีในรัศมี 5 กม. จากร้าน'), port: T('เช่น สนามบินเชียงใหม่ ฿200 ต่อเที่ยว'), late: T('เช่น 06:00–22:00 แจ้งล่วงหน้า 1 วัน'),
  nopassport: T('เช่น ใช้บัตรประชาชนหรือมัดจำเงินสดแทน'), roadside: T('เช่น โทร 062-000-0001 ตลอด 24 ชม.'), card: T('เช่น Visa, Mastercard ค่าธรรมเนียม 3%'),
  newbikes: T('เช่น รุ่นปี 2025–2026'), rain: T('เช่น มีไซซ์ S–XL'), luggage: T('เช่น ฝากได้ฟรีระหว่างเช่า'),
});
const ICON = { sparkle: 'star' };   // a catalog icon the kit does not have
const iconOf = (f) => ICON[f.icon] || f.icon || 'check';
const nameOf = (f) => (LANG === 'th' ? f.nameTh : f.nameEn || f.nameTh);
const FREE = ['delivery', 'helmet2', 'rain', 'holder'];
const baht = (satang) => `฿${Math.round(Number(satang) / 100).toLocaleString()}`;

export const servicesHTML = () => `<section class="gk-card cn-setup__card cn-svc" data-services><p class="cn-loading">${T('กำลังโหลด…')}</p></section>`;

/** box: the details page · call: /partner fetch · pv: (html) → paints the list in the preview beside the page */
export function mountServices(box, call, pv) {
  const card = box.querySelector('[data-services]');
  let d = null, saved = new Map(), now = new Map(), busy = false;

  /* why a "free …" service may not show yet: its add-on is off or costs something */
  const hint = (code) => {
    if (!FREE.includes(code)) return '';
    const a = d.addons.find((x) => x.code === code);
    if (!a || !a.active) return T('ลูกค้าจะเห็นเมื่อเปิดส่วนเสริมนี้ในราคา ฿0 ที่ ส่วนเสริม ด้านล่าง');
    if (Number(a.price) > 0) return T('ส่วนเสริม “{name}” คิด {price} ลูกค้าจึงยังไม่เห็นบริการนี้ ตั้งราคาเป็น ฿0 ที่ ส่วนเสริม ด้านล่างถ้าให้ฟรีจริง', { name: esc(a.nameTh), price: baht(a.price) });
    return '';
  };
  const byCode = () => new Map(d.catalog.map((f) => [f.code, f]));
  const groups = () => {
    const all = byCode(), placed = new Set(GROUPS().flatMap((g) => g[2]));
    return GROUPS().map(([id, title, codes]) => [id, title, [...codes.filter((c) => all.has(c)), ...(id === 'more' ? d.catalog.filter((f) => !placed.has(f.code)).map((f) => f.code) : [])]])
      .filter(([, , codes]) => codes.length);
  };
  /* a row: its name, the "not saved" and add-on hints, and the note while it is on */
  const txtHTML = (f) => {
    const on = now.has(f.code), isNew = on && !saved.has(f.code), h = on ? hint(f.code) : '';
    return `<b>${esc(nameOf(f))}</b>
        ${isNew ? `<small class="cn-svc__new">${T('ยังไม่บันทึก')}</small>` : ''}
        ${h ? `<small class="cn-svc__warn">${icon('info')}<span>${h}</span></small>` : ''}
        ${on ? `<input class="gk-input" data-note maxlength="80" value="${esc(now.get(f.code) || '')}" placeholder="${esc(PH()[f.code] || T('เงื่อนไขสั้นๆ ที่ลูกค้าเห็น (ไม่บังคับ)'))}" aria-label="${esc(T('เงื่อนไขของ {name}', { name: nameOf(f) }))}" ${d.canEdit ? '' : 'readonly'}>` : ''}`;
  };
  const rowHTML = (f) => `<div class="cn-svc__row ${now.has(f.code) ? 'is-on' : ''}" data-code="${esc(f.code)}">
      <span class="cn-svc__ico">${icon(iconOf(f))}</span>
      <div class="cn-svc__txt" data-txt>${txtHTML(f)}</div>
      ${C.sw(now.has(f.code), nameOf(f), `data-svc="${esc(f.code)}" ${d.canEdit ? '' : 'disabled'}`)}
    </div>`;
  /* what changed since the last save: added, taken off, notes */
  const diff = () => {
    const all = byCode(), name = (c) => nameOf(all.get(c) || { nameTh: c });
    const plus = [...now.keys()].filter((c) => !saved.has(c)), minus = [...saved.keys()].filter((c) => !now.has(c));
    const notes = [...now.keys()].filter((c) => saved.has(c) && (saved.get(c) || '') !== (now.get(c) || '').trim());
    return { n: plus.length + minus.length + notes.length,
      text: [...plus.map((c) => `+ ${name(c)}`), ...minus.map((c) => `− ${name(c)}`), ...notes.map((c) => T('แก้เงื่อนไข {name}', { name: name(c) }))].join(' · ') };
  };
  const paintBar = () => {
    const bar = card.querySelector('[data-bar]'), x = diff();
    bar.hidden = !x.n;
    if (x.n) bar.querySelector('[data-what]').innerHTML = `<b>${T('เปลี่ยน {n} อย่าง', { n: x.n })}</b> <span>${esc(x.text)}</span>`;
    card.querySelector('[data-count]').textContent = T('เลือกแล้ว {n} จาก {all}', { n: now.size, all: d.catalog.length });
  };
  /* the preview beside the page: what the customer will see, new ones marked, removed ones struck through */
  const paintPreview = () => {
    const all = byCode(), list = d.catalog.filter((f) => now.has(f.code) || saved.has(f.code));
    pv(list.length ? `<ul class="cn-svc__pv">${list.map((f) => {
      const cls = !now.has(f.code) ? 'is-off' : !saved.has(f.code) ? 'is-new' : '', hidden = now.has(f.code) && hint(f.code), note = (now.get(f.code) ?? saved.get(f.code) ?? '').trim();
      return `<li class="${cls} ${hidden ? 'is-hidden' : ''}">${icon(iconOf(all.get(f.code)))}<span><b>${esc(nameOf(f))}${cls === 'is-new' ? ` <small>${T('(ใหม่)')}</small>` : ''}${hidden ? ` <small>${T('(ยังไม่แสดง)')}</small>` : ''}</b>${note ? `<small>${esc(note)}</small>` : ''}</span></li>`;
    }).join('')}</ul>` : `<p class="cn-muted">${T('ยังไม่ได้เลือกบริการ')}</p>`);
  };
  const paint = () => {
    card.innerHTML = `<header class="cn-svc__head"><div><h2 class="cn-h3">${T('บริการของร้าน')}</h2>
        <p class="cn-muted">${T('เปิดสิ่งที่ร้านทำให้ลูกค้าจริงทุกครั้ง ลูกค้าเห็นในหน้าร้านและใช้กรองตอนค้นหา')} · <span data-count></span></p></div></header>
      ${d.canEdit ? '' : `<p class="cn-busy cn-busy--info">${icon('lock')}<span>${T('เจ้าของหรือผู้จัดการร้านเปลี่ยนบริการได้')}</span></p>`}
      ${groups().map(([id, title, codes]) => `<div class="cn-svc__grp" data-grp="${id}"><b class="cn-svc__gt">${title}</b>${codes.map((c) => rowHTML(byCode().get(c))).join('')}</div>`).join('')}
      <div class="cn-svc__bar" data-bar hidden><span class="cn-svc__what">${icon('edit')}<span data-what></span></span>
        <span class="cn-svc__acts">${C.btn(T('ยกเลิก'), { variant: 'ghost', attrs: 'data-undo' })}${C.btn(T('บันทึก'), { variant: 'primary', icon: 'check', attrs: 'data-save' })}</span></div>`;
    C.bindSwitches(card, (btn, on) => {
      const code = btn.dataset.svc, row = btn.closest('[data-code]'); if (!code || !row) return;
      if (on) now.set(code, saved.get(code) ?? ''); else now.delete(code);
      row.classList.toggle('is-on', on);
      row.querySelector('[data-txt]').innerHTML = txtHTML(byCode().get(code));
      bindNote(row);
      paintBar(); paintPreview();
      if (on) row.querySelector('[data-note]')?.focus({ preventScroll: true });
    });
    card.querySelectorAll('[data-code]').forEach(bindNote);
    paintBar(); paintPreview();
  };
  const bindNote = (row) => {
    const note = row.querySelector('[data-note]');
    note?.addEventListener('input', () => { now.set(row.dataset.code, note.value); paintBar(); paintPreview(); });
  };
  const take = (r) => {
    d = r;
    saved = new Map(r.chosen.map((x) => [x.code, x.note || '']));
    now = new Map(saved);
    paint();
  };
  card.addEventListener('click', async (e) => {
    if (e.target.closest('[data-undo]')) { now = new Map(saved); paint(); return; }
    const save = e.target.closest('[data-save]'); if (!save || busy) return;
    busy = true; save.disabled = true;
    try {
      take(await call('/services', { method: 'PUT', body: { items: [...now].map(([code, note]) => ({ code, note: (note || '').trim() || null })) } }));
      toast(T('บันทึกบริการแล้ว ขึ้นที่หน้าร้านแล้ว'), { icon: 'check' });
    } catch (err) {
      toast(err.code === 'owner_only' ? T('เฉพาะเจ้าของหรือผู้จัดการร้าน') : errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
      save.disabled = false;
    }
    busy = false;
  });
  /* an add-on's price changed below: the hints follow */
  box.addEventListener('cn-hours', (e) => {
    if (!d || !e.detail?.addons) return;
    d.addons = e.detail.addons.filter((a) => FREE.includes(a.code)).map((a) => ({ code: a.code, nameTh: a.nameTh, price: a.price, active: a.active }));
    paint();   // keeps what is switched but not saved yet (now)
  });
  call('/services').then(take).catch(() => { card.innerHTML = `<p class="cn-busy">${T('โหลดบริการไม่ได้ ลองใหม่อีกครั้ง')}</p>`; });
}
