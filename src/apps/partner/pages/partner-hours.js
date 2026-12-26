/* ข้อมูลร้าน › เวลาเปิดปิดรายวัน วันหยุดพิเศษ และส่วนเสริม (0056, server/routes/partner-hours.js).
   The hours card saves the whole week; a closure is added or taken away on its own. Saving never cancels a booking:
   the answer lists the bookings that now pick up or return when the shop is closed, for the shop to call.
   An add-on opens in a drawer (a sheet from the bottom on a phone); the standard ones can be switched off, not removed. */
import * as C from '@gecko-ui-kit/components';
import { toast, confirm, drawer } from '@gecko-ui-kit/overlays';
import { icon, esc, LOCALE } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';

const DAYS = [T('จันทร์'), T('อังคาร'), T('พุธ'), T('พฤหัสบดี'), T('ศุกร์'), T('เสาร์'), T('อาทิตย์')];
const PER = [['day', T('ต่อวัน')], ['rental', T('ต่อการเช่า')]];
const ICON = { helmet2: 'moto', holder: 'mobile', rain: 'droplet', box: 'box', delivery: 'pin' };
const SAY = {
  owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้าน'), never_open: T('ต้องเปิดอย่างน้อยหนึ่งวัน'), close_before_open: T('เวลาปิดต้องหลังเวลาเปิด'),
  to_before_from: T('วันสุดท้ายต้องไม่ก่อนวันแรก'), past_date: T('เลือกวันที่ยังไม่ผ่านไป'), closure_overlap: T('มีวันปิดร้านในช่วงนี้อยู่แล้ว แก้หรือลบอันเดิมก่อน'), closure_too_long: T('ปิดได้ครั้งละไม่เกิน 61 วัน'),
  standard_addon: T('ส่วนเสริมมาตรฐานลบไม่ได้ ปิดแทนได้'), too_many_addons: T('เพิ่มส่วนเสริมของร้านได้ไม่เกิน 20 รายการ'),
};
const problem = (e) => SAY[e.code] || SAY[e.body?.issues?.[0]?.message] || (e.body?.issues ? T('ข้อมูลบางช่องไม่ถูกต้อง') : errorText(e) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'));
const baht = (satang) => Math.round((Number(satang) || 0) / 100);
const dShort = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
const span = (k) => (k.from === k.to ? dShort(k.from) : `${dShort(k.from)} – ${dShort(k.to)}`);
const priceText = (a) => (a.price ? `฿${baht(a.price).toLocaleString(LOCALE)}` : T('ฟรี'));
const perText = (a) => (a.code === 'delivery' ? T('ไป-กลับ') : a.chargePer === 'day' ? T('ต่อวัน') : T('ต่อการเช่า'));
const today = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);

/* a closed day keeps no hours on the server: the ones it had while this page was open, else the ones most of the shop's days have */
const had = {};
export const timesOf = (week, i, kept = had) => {
  const d = week[i]; if (d.open && d.from && d.to) return { from: d.from, to: d.to };
  if (kept[i]) return kept[i];
  const n = new Map(); for (const x of week) if (x.open && x.from && x.to) { const k = `${x.from} ${x.to}`; n.set(k, (n.get(k) || 0) + 1); }
  const [from, to] = ([...n].sort((a, b) => b[1] - a[1])[0]?.[0] || '08:00 18:00').split(' ');
  return { from, to };
};

/** The days the shop opens, in a line: "08:00 – 19:00 · ปิดพุธ" (the details page's preview) */
export function weekLine(week) {
  const open = week.filter((d) => d.open), shut = week.filter((d) => !d.open).map((d) => DAYS[d.weekday - 1]);
  const same = open.every((d) => d.from === open[0].from && d.to === open[0].to);
  const times = same ? `${open[0].from} – ${open[0].to}` : `${open.map((d) => d.from).sort()[0]} – ${open.map((d) => d.to).sort().at(-1)} ${T('(ต่างกันบางวัน)')}`;
  return shut.length ? `${times} · ${T('ปิด{days}', { days: shut.join(' ') })}` : times;
}

export const hoursHTML = () => `<div class="cn-hours" data-hours><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`;

const weekHTML = (s) => `<form class="gk-card cn-setup__card cn-hours__week" data-week novalidate>
  <h2 class="cn-h3">${T('เวลาเปิดปิดรายวัน')}</h2>
  <p class="cn-muted">${T('ลูกค้ารับและคืนรถได้ในเวลาเปิดของวันนั้น วันที่ปิดรับหรือคืนรถไม่ได้ แต่เช่าคร่อมวันปิดได้')}</p>
  <div class="cn-hours__days">${s.week.map((d, i) => `<div class="cn-hours__day ${d.open ? '' : 'is-off'}" data-day="${i}">
    <b>${DAYS[i]}</b>${C.sw(d.open, d.open ? T('เปิด') : T('ปิด'), `data-open="${i}" aria-label="${esc(T('{day} เปิด', { day: DAYS[i] }))}"`)}
    <span class="cn-hours__times"><input class="gk-input" type="time" name="from${i}" value="${timesOf(s.week, i).from}" aria-label="${esc(T('{day} เวลาเปิด', { day: DAYS[i] }))}" ${d.open ? '' : 'disabled'}>
    <span class="cn-muted">–</span><input class="gk-input" type="time" name="to${i}" value="${timesOf(s.week, i).to}" aria-label="${esc(T('{day} เวลาปิด', { day: DAYS[i] }))}" ${d.open ? '' : 'disabled'}></span>
  </div>`).join('')}</div>
  <div class="cn-hours__closures">
    <h3 class="cn-h4">${T('วันหยุดพิเศษ')}</h3>
    ${s.closures.length ? `<ul class="cn-hours__list">${s.closures.map((k) => `<li><span><b>${span(k)}</b> · ${esc(k.reason)}</span>${C.btn(T('ลบ'), { size: 'sm', icon: 'trash', attrs: `data-unclose="${k.id}"` })}</li>`).join('')}</ul>`
      : `<p class="cn-muted">${T('ยังไม่มีวันหยุดพิเศษ เช่น หยุดปีใหม่ หรือสงกรานต์')}</p>`}
    <div class="cn-hours__add" data-addbox hidden>
      <label class="gk-field"><span>${T('ตั้งแต่')}</span><input class="gk-input" type="date" name="cFrom" min="${today()}"></label>
      <label class="gk-field"><span>${T('ถึง')}</span><input class="gk-input" type="date" name="cTo" min="${today()}"></label>
      <label class="gk-field cn-hours__why"><span>${T('เหตุผล (ลูกค้าเห็น)')}</span><input class="gk-input" name="cReason" maxlength="120" placeholder="${esc(T('เช่น หยุดปีใหม่'))}"></label>
      <div class="cn-hours__addacts">${C.btn(T('ยกเลิก'), { size: 'sm', attrs: 'data-addcancel' })}${C.btn(T('บันทึกวันปิด'), { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-addsave' })}</div>
    </div>
    ${C.btn(T('เพิ่มวันปิด'), { icon: 'plus', attrs: 'data-addopen' })}
  </div>
  <div data-conflicts></div>
  <div class="cn-prev__acts">${C.btn(T('บันทึกเวลา'), { variant: 'primary', icon: 'check', type: 'submit' })}</div>
</form>`;

const addonsHTML = (s) => `<section class="gk-card cn-setup__card cn-hours__addons">
  <div class="cn-hours__head"><div><h2 class="cn-h3">${T('ส่วนเสริมและส่งรถ')}</h2><p class="cn-muted">${T('ลูกค้าเลือกได้ตอนจอง แตะรายการเพื่อแก้ ราคาใหม่ใช้กับการจองใหม่')}</p></div>
    ${C.btn(T('เพิ่ม'), { icon: 'plus', size: 'sm', attrs: 'data-addon-new' })}</div>
  <div class="cn-paddons">${s.addons.map((a) => `<button type="button" class="cn-paddon__row ${a.active ? '' : 'is-off'}" data-addon="${esc(a.code)}">
    <span class="cn-paddon__ic">${icon(ICON[a.code] || 'sparkle')}</span>
    <span class="cn-paddon__name"><b>${esc(a.nameTh)}</b><small>${a.active ? (a.freeFromDays ? T('ฟรีเมื่อเช่า {n} วันขึ้นไป', { n: a.freeFromDays }) : T('เปิดอยู่')) : T('ปิดอยู่ ลูกค้าไม่เห็น')}</small></span>
    <b class="cn-paddon__price">${priceText(a)}</b><span class="cn-paddon__per">${perText(a)} ${icon('chevR')}</span>
  </button>`).join('')}</div>
</section>`;

const conflictsHTML = (list) => (list?.length ? `<div class="cn-hours__warn" role="status">
  <b>${icon('alert')}${T('มี {n} การจองที่รับหรือคืนรถตอนร้านปิด', { n: list.length })}</b>
  <ul>${list.slice(0, 8).map((x) => `<li>${esc(x.guest || '')} · ${x.at === 'pick' ? T('รับรถ') : T('คืนรถ')} ${dShort(x.day)} ${esc(x.time)} · ${x.ref ? `<a href="#/bookings/${esc(x.ref)}">${esc(x.ref)}</a>` : T('รอลูกค้าจ่ายค่าจอง')}</li>`).join('')}${list.length > 8 ? `<li>${T('และอีก {n} รายการ', { n: list.length - 8 })}</li>` : ''}</ul>
  <span>${T('การจองเดิมไม่ถูกยกเลิก ส่งข้อความนัดเวลาใหม่กับลูกค้า หรือเปิดรับเฉพาะคันนั้น')}</span>
</div>` : '');

const addonForm = (a) => `<form class="cn-addon-form" data-addon-form novalidate>
  <div class="cn-addon-form__top"><span class="cn-muted">${a ? (a.custom ? T('ส่วนเสริมของร้าน') : T('ส่วนเสริมมาตรฐาน')) : T('ส่วนเสริมของร้าน')}</span>${C.sw(a ? a.active : true, T('เปิดให้ลูกค้าเลือก'), 'data-active')}</div>
  <label class="gk-field"><span>${T('ชื่อ (ไทย)')}</span><input class="gk-input" name="nameTh" required minlength="2" maxlength="100" value="${esc(a?.nameTh || '')}" placeholder="${esc(T('เช่น กล้องติดหมวก'))}"></label>
  <label class="gk-field"><span>${T('ชื่อ (อังกฤษ)')}</span><input class="gk-input" name="nameEn" required minlength="2" maxlength="100" value="${esc(a?.nameEn || '')}" placeholder="Helmet camera"></label>
  <div class="cn-addon-form__row">
    <label class="gk-field"><span>${T('ราคา (บาท)')}</span><input class="gk-input" name="price" type="number" min="0" max="100000" step="1" inputmode="numeric" required value="${baht(a?.price ?? 0)}"></label>
    <div class="gk-field"><span>${T('คิด')}</span>${C.seg('per', PER, a?.chargePer || 'day', { size: 'sm' })}</div>
  </div>
  <label class="gk-field"><span>${T('ฟรีเมื่อเช่าตั้งแต่ (วัน, ไม่บังคับ)')}</span><input class="gk-input" name="freeFromDays" type="number" min="1" max="60" inputmode="numeric" value="${a?.freeFromDays ?? ''}" placeholder="${esc(T('เช่น 7'))}"></label>
  <label class="gk-field"><span>${a?.code === 'delivery' ? T('พื้นที่ที่ส่ง (ไทย, ลูกค้าเห็น)') : T('หมายเหตุ (ไทย, ลูกค้าเห็น)')}</span><input class="gk-input" name="noteTh" maxlength="200" value="${esc(a?.noteTh || '')}" placeholder="${esc(a?.code === 'delivery' ? T('เช่น ในตัวเมือง ไม่เกิน 10 กม.') : '')}"></label>
  <label class="gk-field"><span>${a?.code === 'delivery' ? T('พื้นที่ที่ส่ง (อังกฤษ)') : T('หมายเหตุ (อังกฤษ)')}</span><input class="gk-input" name="noteEn" maxlength="200" value="${esc(a?.noteEn || '')}" placeholder="${esc(a?.code === 'delivery' ? 'e.g. In town, up to 10 km' : '')}"></label>
  <p class="cn-muted">${T('ราคา 0 = ลูกค้าเห็นว่า "ฟรี" · ราคาใหม่ใช้กับการจองใหม่ การจองเดิมไม่เปลี่ยน')}</p>
</form>`;

/** Fill [data-hours] and keep it working; call(path, opts) is the details page's /partner caller */
export function mountHours(root, call) {
  const box = root.querySelector('[data-hours]'); if (!box) return;
  let s = null;
  const paint = () => {
    box.innerHTML = weekHTML(s) + addonsHTML(s);
    box.querySelector('[data-conflicts]').innerHTML = conflictsHTML(s.conflicts);
    bind();
  };
  const take = (r) => { s?.week.forEach((d, i) => { if (d.open && d.from && d.to) had[i] = { from: d.from, to: d.to }; }); s = r; paint(); root.dispatchEvent(new CustomEvent('cn-hours', { detail: s })); };

  const bind = () => {
    const form = box.querySelector('[data-week]');
    C.bindSwitches(form, (btn, on) => {
      const i = btn.dataset.open, row = form.querySelector(`[data-day="${i}"]`);
      row.classList.toggle('is-off', !on);
      row.querySelectorAll('input').forEach((x) => { x.disabled = !on; });
      btn.setAttribute('aria-label', on ? T('เปิด') : T('ปิด'));
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const week = DAYS.map((_, i) => {
        const open = form.querySelector(`[data-open="${i}"]`).getAttribute('aria-checked') === 'true';
        return open ? { open, from: form.elements[`from${i}`].value, to: form.elements[`to${i}`].value } : { open };
      });
      const bad = week.findIndex((d) => d.open && !(d.from && d.to && d.to > d.from));
      if (bad > -1) { form.elements[`to${bad}`].focus(); return toast(`${DAYS[bad]}: ${SAY.close_before_open}`, { warn: true }); }
      if (!week.some((d) => d.open)) return toast(SAY.never_open, { warn: true });
      const b = form.querySelector('[type=submit]'); b.disabled = true;
      try { take(await call('/hours', { method: 'PUT', body: { week } })); toast(T('บันทึกเวลาแล้ว'), { icon: 'check' }); }
      catch (err) { toast(problem(err), { warn: true }); b.disabled = false; }
    });
    /* a closure: the small form opens in place */
    const add = form.querySelector('[data-addbox]'), opener = form.querySelector('[data-addopen]');
    opener.addEventListener('click', () => { add.hidden = false; opener.hidden = true; add.querySelector('[name=cFrom]').focus(); });
    add.querySelector('[data-addcancel]').addEventListener('click', () => { add.hidden = true; opener.hidden = false; });
    add.querySelector('[name=cFrom]').addEventListener('change', (e) => { const to = add.querySelector('[name=cTo]'); to.min = e.target.value; if (!to.value || to.value < e.target.value) to.value = e.target.value; });
    add.querySelector('[data-addsave]').addEventListener('click', async (e) => {
      const from = form.elements.cFrom.value, to = form.elements.cTo.value || from, reason = form.elements.cReason.value.trim();
      if (!from) { form.elements.cFrom.focus(); return toast(T('เลือกวันที่ปิด'), { warn: true }); }
      if (reason.length < 2) { form.elements.cReason.focus(); return toast(T('ใส่เหตุผลที่ลูกค้าจะเห็น'), { warn: true }); }
      const btn = e.currentTarget; btn.disabled = true;   // kept: the event lets go of it once something is awaited (รล-16)
      try { take(await call('/closures', { method: 'POST', body: { from, to, reason } })); toast(T('เพิ่มวันปิดแล้ว'), { icon: 'check' }); }
      catch (err) { toast(problem(err), { warn: true }); btn.disabled = false; }
    });
    form.querySelectorAll('[data-unclose]').forEach((b) => b.addEventListener('click', async () => {
      const k = s.closures.find((x) => x.id === b.dataset.unclose);
      if (!(await confirm({ title: T('เปิดร้านวันนี้ตามปกติ?'), body: T('{when} · ลูกค้ารับและคืนรถวันนั้นได้อีกครั้ง', { when: span(k) }), ok: T('ลบวันปิด') }))) return;
      try { take(await call(`/closures/${k.id}`, { method: 'DELETE' })); toast(T('ลบวันปิดแล้ว'), { icon: 'check' }); }
      catch (err) { toast(problem(err), { warn: true }); }
    }));
    box.querySelectorAll('[data-addon]').forEach((b) => b.addEventListener('click', () => openAddon(s.addons.find((a) => a.code === b.dataset.addon))));
    box.querySelector('[data-addon-new]').addEventListener('click', () => openAddon(null));
  };

  const openAddon = (a) => drawer({
    title: a ? a.nameTh : T('เพิ่มส่วนเสริมของร้าน'),
    body: C.raw(addonForm(a)),
    foot: C.raw(`<div class="cn-addon-form__foot">${a?.custom ? C.btn(T('ลบ'), { icon: 'trash', variant: 'danger', size: 'sm', attrs: 'data-remove' }) : '<span></span>'}
      <span>${C.btn(T('ยกเลิก'), { size: 'sm', attrs: 'data-cancel' })}${C.btn(T('บันทึก'), { variant: 'primary', icon: 'check', size: 'sm', attrs: 'data-save' })}</span></div>`),
    onMount(el, close) {
      const f = el.querySelector('[data-addon-form]');
      let per = a?.chargePer || 'day';
      C.bindSwitches(f);
      C.bindSeg(f, (k, v) => { per = v; });
      el.querySelector('[data-cancel]').addEventListener('click', close);
      el.querySelector('[data-save]').addEventListener('click', async (e) => {
        if (!f.reportValidity()) return;
        const v = Object.fromEntries(new FormData(f));
        const body = { active: f.querySelector('[data-active]').getAttribute('aria-checked') === 'true', nameTh: v.nameTh.trim(), nameEn: v.nameEn.trim(),
          price: Math.round(Number(v.price) * 100), chargePer: per, freeFromDays: v.freeFromDays ? Number(v.freeFromDays) : null,
          noteTh: v.noteTh.trim() || null, noteEn: v.noteEn.trim() || null };
        const btn = e.currentTarget; btn.disabled = true;   // kept: the event lets go of it once something is awaited (รล-16)
        try {
          const r = a ? await call(`/addons/${a.code}`, { method: 'PUT', body }) : await call('/addons', { method: 'POST', body });
          take(r); close(); toast(T('บันทึกแล้ว ขึ้นในหน้าจองแล้ว'), { icon: 'check' });
        } catch (err) { toast(problem(err), { warn: true }); btn.disabled = false; }
      });
      el.querySelector('[data-remove]')?.addEventListener('click', async () => {
        if (!(await confirm({ title: T('ลบ {name}?', { name: a.nameTh }), body: T('ลูกค้าเลือกไม่ได้อีก การจองเดิมที่มีรายการนี้ไม่เปลี่ยน'), ok: T('ลบ') }))) return;
        try { take(await call(`/addons/${a.code}`, { method: 'DELETE' })); close(); toast(T('ลบแล้ว'), { icon: 'check' }); }
        catch (err) { toast(problem(err), { warn: true }); }
      });
    },
  });

  call('/hours').then(take).catch(() => { box.innerHTML = `<p class="cn-busy">${T('โหลดเวลาเปิดปิดไม่ได้ ลองใหม่อีกครั้ง')}</p>`; });
}
