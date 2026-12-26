/* ร้านใหม่ › ตั้งค่าร้าน — a shop the team approved but has not opened yet (status pending, 0014). The owner fills in what
   travellers will see (names, area, address, the place on the map, hours, deposit), adds bikes and prices, then sends it
   to the team. The team checks it in the back office and opens the shop, or sends it back with a note shown here.
   Until it opens, the partner site shows only this page. */
import * as C from '@gecko-ui-kit/components';
import { toast, confirm } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { api, quiet } from '../../../remote.js';
import { icon, esc, bikesText } from '../../../ui.js';
import { T, LANG } from '../../../i18n.js';
import { photosHTML, photos } from './partner-photos.js';
import { errorText } from '../../../error-words.js';
import { thaiDate } from '../../../thai-time.js';

const shopId = () => store.me()?.shops?.[0]?.shopId;
const call = (path, opts = {}) => api(`/partner${path}`, { ...opts, shop: shopId() });
const baht = (satang) => Math.round((Number(satang) || 0) / 100);
const when = (d) => thaiDate(d, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const STEPS = { profile: [T('ข้อมูลร้าน'), T('ชื่อร้านภาษาไทยและอังกฤษ ย่าน เบอร์โทร เวลาเปิดปิด')], location: [T('ที่อยู่และตำแหน่งบนแผนที่'), T('ให้นักเดินทางหาร้านเจอ และใช้คำนวณระยะทางในผลค้นหา')],
  bikes: [T('รุ่นรถและราคา'), T('อย่างน้อย 1 รุ่น พร้อมจำนวนคันและราคาต่อวัน')] };
const SAY = { latin: T('ชื่อภาษาอังกฤษใช้ตัวอักษรอังกฤษ ตัวเลข และ - & . , ( ) เท่านั้น'), close_before_open: T('เวลาปิดต้องหลังเวลาเปิด'), model_exists: T('มีรุ่นนี้แล้ว'),
  not_ready: T('ยังกรอกไม่ครบ'), already_sent: T('ส่งให้ทีมตรวจไปแล้ว'), shop_open: T('ร้านเปิดแล้ว'), owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้าน') };
const problem = (e) => SAY[e.code] || SAY[e.body?.issues?.[0]?.message] || (e.body?.issues ? T('ข้อมูลบางช่องไม่ถูกต้อง') : errorText(e) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'));

/** "18.7990, 98.9670", or a Google Maps address with @lat,lng / ?q=lat,lng / !3dlat!4dlng → { lat, lng } or null */
export const placeOf = (text) => {
  const t = String(text || '').trim();
  const m = t.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || t.match(/@(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || t.match(/[?&](?:q|query|ll)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/)
    || t.match(/^(-?\d{1,2}\.\d+)\s*,\s*(-?\d{2,3}\.\d+)$/);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  return lat >= 5 && lat <= 21 && lng >= 97 && lng <= 106 ? { lat: +lat.toFixed(6), lng: +lng.toFixed(6) } : null;
};

const stateHTML = (st) => {
  const s = st.shop;
  if (s.openRequestedAt) return `<p class="cn-busy cn-busy--info">${icon('check')}<span><b>${T('ส่งให้ทีมตรวจแล้ว')}</b> ${T('เมื่อ {time} · ทีมงานตรวจภายใน 1 วันทำการ อาจโทรถามที่ {phone} เมื่อเปิดร้านแล้วเราจะส่งอีเมลแจ้ง', { time: when(s.openRequestedAt), phone: esc(s.phone) })}</span></p>`;
  if (s.reviewNote) return `<p class="cn-busy">${icon('info')}<span><b>${T('ทีมงานขอให้แก้ไข')}</b> ${esc(s.reviewNote)}<br>${T('แก้แล้วกด "ส่งให้ทีมตรวจ" อีกครั้ง')}</span></p>`;
  return `<p class="cn-busy cn-busy--info">${icon('info')}<span>${T('ทีมงานอนุมัติร้านของคุณแล้ว ใส่ข้อมูล 3 ส่วนด้านล่างให้ครบ แล้วกด "ส่งให้ทีมตรวจ" ร้านจะขึ้นในผลค้นหาหลังทีมงานเปิดร้าน')}</span></p>`;
};

const stepsHTML = (st) => `<ol class="cn-setup__steps">${st.steps.map((x, i) => `<li class="${x.done ? 'is-done' : ''}">
  <span class="cn-setup__n">${x.done ? icon('check') : i + 1}</span><span><b>${STEPS[x.key][0]}</b><small>${STEPS[x.key][1]}</small></span></li>`).join('')}</ol>`;

export const field = (label, input, hint = '') => `<label class="gk-field"><span>${label}</span>${input}${hint ? `<small class="cn-muted">${hint}</small>` : ''}</label>`;
export const inp = (name, value, attrs = '') => `<input class="gk-input" name="${name}" value="${esc(value ?? '')}" ${attrs}>`;

/** what the English name may have in it, under its box; another letter typed turns it red and is named (partner-details.js too) */
export const NAME_EN_HINT = `<span data-latin>${T('ใช้ได้เฉพาะ A–Z a–z 0–9 เว้นวรรค และ - & . , ( ) \'')}</span>`;
export function watchNameEn(form) {
  const box = form.elements.nameEn, hint = form.querySelector('[data-latin]'), said = hint.innerHTML; if (!box) return;
  const look = () => {
    const v = box.value.trim(), odd = [...new Set(v.match(/[^A-Za-z0-9 '&.,()-]+/g))].slice(0, 3).join(' ');
    const why = odd ? T('ใช้ไม่ได้: {odd} · พิมพ์ชื่อเป็นภาษาอังกฤษ', { odd }) : v && !/^[A-Za-z0-9]/.test(v) ? T('ขึ้นต้นด้วยตัวอักษรอังกฤษหรือตัวเลข') : v.length === 1 ? T('ใส่อย่างน้อย 2 ตัว') : '';
    box.setCustomValidity(why); hint.classList.toggle('cn-bad', !!why); box.setAttribute('aria-invalid', String(!!why));
    if (why) hint.textContent = why; else hint.innerHTML = said;
  };
  hint.setAttribute('role', 'status'); box.addEventListener('input', look); look();
}

const profileHTML = (s) => `<form class="gk-card cn-setup__card" data-profile novalidate>
  <h2 class="cn-h3">${T('1. ข้อมูลร้าน และ 2. ที่อยู่')}</h2>
  <div class="cn-form__2">
    ${field(T('ชื่อร้าน (ไทย)'), inp('nameTh', s.nameTh, 'required minlength="2" maxlength="150"'))}
    ${field(T('ชื่อร้าน (อังกฤษ)'), inp('nameEn', s.nameEn, `required maxlength="150" placeholder="${T('เช่น Nimman Wheels')}" pattern="[A-Za-z0-9][A-Za-z0-9 '&amp;.,\\(\\)\\-]{1,149}"`), `${NAME_EN_HINT} · ${T('ใช้เป็นลิงก์ของร้านด้วย')}`)}
    ${field(T('ย่าน'), inp('areaName', s.areaName, `required minlength="2" maxlength="100" placeholder="${T('เช่น นิมมาน, หาดป่าตอง')}"`), T('แสดงใต้ชื่อร้านในผลค้นหา'))}
    ${field(T('เบอร์โทรร้าน'), inp('phone', s.phone, 'type="tel" required minlength="6" maxlength="30"'))}
  </div>
  ${field(T('ที่อยู่ ({city})', { city: esc(LANG === 'th' ? s.cityName : s.cityNameEn || s.cityName) }), inp('address', s.address, `required minlength="5" maxlength="500" placeholder="${T('บ้านเลขที่ ถนน ซอย ตำบล')}"`))}
  ${field(T('ตำแหน่งบนแผนที่'), `<span class="cn-setup__where">${inp('place', s.located ? `${(+s.lat).toFixed(6)}, ${(+s.lng).toFixed(6)}` : '', `required placeholder="${T('วางลิงก์ Google Maps หรือ 18.7990, 98.9670')}"`)}
      ${C.btn(T('ตำแหน่งปัจจุบัน'), { size: 'sm', icon: 'pin', attrs: 'data-here' })}</span>`,
    T('ใน Google Maps กดค้างที่ร้าน แล้วคัดลอกตัวเลขพิกัด หรือคัดลอกลิงก์จากแถบที่อยู่ (ลิงก์ย่อ maps.app.goo.gl ใช้ไม่ได้)'))}
  <p class="cn-muted cn-setup__found" data-found></p>
  <div class="cn-form__2">
    ${field(T('เปิด·time'), inp('openTime', s.openTime?.slice(0, 5), 'type="time" required'))}
    ${field(T('ปิด·time'), inp('closeTime', s.closeTime?.slice(0, 5), 'type="time" required'))}
    ${field(T('มัดจำต่อคัน (บาท)'), inp('deposit', baht(s.depositPerBike), 'type="number" min="0" max="50000" step="100" required inputmode="numeric"'), T('เก็บที่ร้านตอนรับรถ คืนตอนคืนรถ'))}
    ${field(T('อีเมลร้าน (ไม่บังคับ)'), inp('email', s.email, 'type="email" maxlength="254"'), T('การจองใหม่ส่งไปที่อีเมลนี้ด้วย'))}
  </div>
  ${field(T('เกี่ยวกับร้าน (ไทย, ไม่บังคับ)'), `<textarea class="gk-input" name="descriptionTh" rows="3" maxlength="2000">${esc(s.descriptionTh || '')}</textarea>`)}
  ${field('About the shop (English, optional)', `<textarea class="gk-input" name="descriptionEn" rows="3" maxlength="2000">${esc(s.descriptionEn || '')}</textarea>`)}
  <div class="cn-prev__acts">${C.btn(T('บันทึกข้อมูลร้าน'), { variant: 'primary', icon: 'check', type: 'submit' })}</div>
</form>`;

const bikesHTML = (lines, models) => `<section class="gk-card cn-setup__card" data-bikes>
  <h2 class="cn-h3">${T('3. รุ่นรถและราคา')}</h2>
  ${lines.length ? `<ul class="cn-setup__lines">${lines.map((l) => `<li data-model="${esc(l.model)}"><b>${esc(l.modelName)}</b>
      <span>${bikesText(l.units)} · ${T('{price}/วัน', { price: `฿${baht(l.basePricePerDay).toLocaleString('en-US')}` })}</span>${C.btn(T('เอาออก'), { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-remove' })}</li>`).join('')}</ul>`
    : `<p class="cn-muted">${T('ยังไม่มีรถ เพิ่มอย่างน้อย 1 รุ่น')}</p>`}
  <form class="cn-setup__add" data-add novalidate>
    ${field(T('รุ่น'), `<select class="gk-input" name="model" required><option value="">${T('เลือกรุ่น…')}</option>${models.filter((m) => !lines.some((l) => l.model === m.code))
      .map((m) => `<option value="${esc(m.code)}">${esc(m.name)} · ${m.engineCc} cc</option>`).join('')}</select>`)}
    ${field(T('จำนวน (คัน)'), inp('units', 1, 'type="number" min="1" max="999" required inputmode="numeric"'))}
    ${field(T('ราคาต่อวัน (บาท)'), inp('price', '', `type="number" min="10" max="100000" required inputmode="numeric" placeholder="${T('เช่น 250')}"`))}
    ${C.btn(T('เพิ่มรุ่นนี้'), { icon: 'plus', type: 'submit' })}
  </form>
  <p class="cn-muted cn-setup__fine">${T('หลังเปิดร้าน ปรับราคารายวัน ปิดการขาย และจำนวนรถได้ที่ "ปฏิทินรถ" และ "รุ่นรถและราคา" · เงื่อนไขเริ่มต้น: ยกเลิกฟรีก่อนรับรถ 24 ชม. ชำระที่ร้าน')}</p>
</section>`;

const submitHTML = (st) => `<section class="gk-card cn-setup__card cn-setup__send">
  <div><h2 class="cn-h3">${T('ส่งให้ทีมตรวจ')}</h2><p class="cn-muted">${st.ready ? T('ครบแล้ว ทีมงานจะตรวจข้อมูลและอาจโทรนัดดูร้าน จากนั้นเปิดร้านให้') : T('กรอกให้ครบทั้ง 3 ส่วนก่อน')}</p></div>
  ${C.btn(st.shop.openRequestedAt ? T('ส่งแล้ว รอทีมตรวจ') : T('ส่งให้ทีมตรวจ'), { variant: 'primary', icon: 'send', attrs: `data-submit ${st.ready && !st.shop.openRequestedAt ? '' : 'disabled'}` })}
</section>`;

export default {
  head: () => ({ eyebrow: T('ร้านใหม่'), title: T('ตั้งค่าร้านก่อนเปิดรับจอง'), sub: T('ข้อมูลทั้งหมดในหน้านี้นักเดินทางจะเห็นในหน้าร้าน') }),
  body: () => `<div class="cn-setup" data-setup><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`,
  mount(el) {
    const box = el.querySelector('[data-setup]');
    let models = [];
    const draw = (st) => {
      box.innerHTML = `${stateHTML(st)}${stepsHTML(st)}${profileHTML(st.shop)}${bikesHTML(st.lines || [], models)}${photosHTML(T('4. รูปร้าน (แนะนำ)'))}${submitHTML(st)}`;
      bind(st);
      photos(box, call);
    };
    const load = async () => { const st = await call('/setup'); draw(st); return st; };
    const bind = (st) => {
      const form = box.querySelector('[data-profile]'), found = box.querySelector('[data-found]');
      const showPlace = () => {
        const p = placeOf(form.place.value);
        form.place.setCustomValidity(form.place.value && !p ? T('อ่านพิกัดไม่ได้ ลองวางตัวเลขพิกัด เช่น 18.7990, 98.9670') : '');
        found.innerHTML = p ? `${icon('pin')} <a href="https://www.google.com/maps?q=${p.lat},${p.lng}" target="_blank" rel="noopener">${T('ดูจุดนี้ใน Google Maps')}</a> · ${p.lat}, ${p.lng}` : '';
      };
      form.place.addEventListener('input', showPlace); showPlace();
      watchNameEn(form);
      form.querySelector('[data-here]').addEventListener('click', () => {
        if (!navigator.geolocation) return toast(T('เครื่องนี้หาตำแหน่งไม่ได้'), { warn: true });
        navigator.geolocation.getCurrentPosition((pos) => { form.place.value = `${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}`; showPlace(); },
          () => toast(T('หาตำแหน่งไม่ได้ ลองวางพิกัดจาก Google Maps แทน'), { warn: true }), { enableHighAccuracy: true, timeout: 10000 });
      });
      form.addEventListener('submit', async (e) => {
        e.preventDefault(); showPlace();
        if (!form.reportValidity()) return;
        const v = Object.fromEntries(new FormData(form)), p = placeOf(v.place);
        const b = form.querySelector('[type=submit]'); b.disabled = true;
        try {
          await call('/profile', { method: 'PUT', body: { nameTh: v.nameTh.trim(), nameEn: v.nameEn.trim(), areaName: v.areaName.trim(), address: v.address.trim(),
            lat: p.lat, lng: p.lng, phone: v.phone.trim(), email: v.email.trim(), openTime: v.openTime, closeTime: v.closeTime,
            depositPerBike: Math.round(Number(v.deposit) * 100), descriptionTh: v.descriptionTh.trim(), descriptionEn: v.descriptionEn.trim() } });
          toast(T('บันทึกข้อมูลร้านแล้ว'), { icon: 'check' }); await load();
        } catch (err) { b.disabled = false; toast(problem(err), { warn: true }); }
      });
      const add = box.querySelector('[data-add]');
      add.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!add.reportValidity()) return;
        const v = Object.fromEntries(new FormData(add));
        try {
          await call('/fleet', { method: 'POST', body: { model: v.model, units: Number(v.units), basePricePerDay: Math.round(Number(v.price) * 100) } });
          toast(T('เพิ่มรถแล้ว'), { icon: 'check' }); await load();
        } catch (err) { toast(problem(err), { warn: true }); }
      });
      box.querySelector('[data-bikes]').addEventListener('click', async (e) => {
        const b = e.target.closest('[data-remove]'); if (!b) return;
        const li = b.closest('[data-model]');
        if (!(await confirm({ title: T('เอารุ่นนี้ออก?'), body: li.querySelector('b').textContent, ok: T('เอาออก'), danger: true }))) return;
        try { await call(`/fleet/${encodeURIComponent(li.dataset.model)}`, { method: 'DELETE' }); await load(); } catch (err) { if (!quiet(err)) toast(problem(err), { warn: true }); }
      });
      box.querySelector('[data-submit]').addEventListener('click', async (e) => {
        const btn = e.currentTarget; btn.disabled = true;   // kept: the event lets go of it once something is awaited (รล-16)
        try { await call('/setup/submit', { method: 'POST' }); toast(T('ส่งให้ทีมตรวจแล้ว'), { icon: 'check' }); await load(); }
        catch (err) { btn.disabled = false; toast(problem(err), { warn: true }); }
      });
    };
    Promise.all([api('/models').then((r) => { models = r.models; }), load()])
      .then(([, st]) => draw(st))
      .catch(() => { box.innerHTML = `<p class="cn-busy">${T('โหลดไม่ได้ ลองใหม่อีกครั้ง')}</p>`; });
  },
};
