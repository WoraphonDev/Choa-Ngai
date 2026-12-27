/* ส่งมอบรถ / รับรถคืน on the shop's booking page (0054, server/lib/handover.js, server/routes/partner-bikes.js).
   At hand-over: which bike for each one booked, its odometer and fuel, four photos round it, the papers seen, how the
   deposit is held and the marks already there. At return: odometer, fuel and damage for each bike, the charges and the
   deposit given back. Both are sent with the step itself (POST /partner/bookings/:ref/pickup|return { pin, handover })
   and the traveller gets the summary by email. Photos go up one by one as they are taken, shrunk in the browser first.
   Everything opens in place; a photo opens in the kit lightbox. Mockup G3 in output/design/content-gaps. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { toast, lightbox } from '@gecko-ui-kit/overlays';
import { MODELS, bigBike } from '../../../data/catalog.js';
import { store } from '../../../store.js';
import { api } from '../../../remote.js';
import { icon, esc, bahtSum, dTime, LOCALE } from '../../../ui.js';
import { T, LANG } from '../../../i18n.js';
import { PAY } from '../../../pay-words.js';
import { choiceName, choicePairs } from '../../../data/choices.js';
import { lateCharge, fuelCharge, RULE_DEFAULTS } from '../../../data/rules.js';
import { errorText } from '../../../error-words.js';

const SIDES = [['front', T('หน้า')], ['back', T('หลัง')], ['left', T('ซ้าย')], ['right', T('ขวา')]];
const FUEL = [['0', T('หมด')], ['1', '1/4'], ['2', '1/2'], ['3', '3/4'], ['4', T('เต็ม')]];
const fuelWord = (n) => FUEL[n]?.[1] ?? '—';
/* the papers to check: catalog.choices 'handover_doc' (0062, หลังบ้าน › รายการตัวเลือก) */
const docName = (d) => choiceName('handover_doc', d, LANG);
const DEPOSIT = [['cash', T('เงินสด')], ['transfer', T('โอนเข้าบัญชีร้าน')], ['passport', T('ฝากพาสปอร์ต (ไม่มีเงินมัดจำ)')], ['none', T('ไม่เก็บมัดจำ')]];
const word = (list, k) => list.find(([id]) => id === k)?.[1] ?? k;
const km = (n) => Number(n || 0).toLocaleString(LOCALE);
const satang = (v) => Math.round(Number(v || 0) * 100);
const WHY = { bike_out: T('ออกเช่าอยู่'), bike_in_repair: T('ซ่อม'), insurance_expired: T('พ.ร.บ. หมด'), tax_expired: T('ภาษีหมด') };
const SAY = {
  photos_missing: T('ยังถ่ายรูปรถไม่ครบ 4 ด้าน'), bike_count: T('จำนวนรถไม่ตรงกับการจอง โหลดหน้าใหม่แล้วลองอีกครั้ง'),
  deposit_method: T('ฝากพาสปอร์ตหรือไม่เก็บมัดจำ ใส่ยอดมัดจำเป็น 0'), same_bike_twice: T('เลือกรถคันเดียวกันซ้ำ'),
  unknown_bike: T('ไม่พบรถคันนี้ในร้าน'), bike_out: T('รถคันนี้ออกเช่ากับการจองอื่นอยู่'), bike_in_repair: T('รถคันนี้อยู่ระหว่างซ่อม'),
  insurance_expired: T('พ.ร.บ. ของรถคันนี้หมดแล้ว'), tax_expired: T('ภาษีของรถคันนี้หมดแล้ว'), no_handover: T('การจองนี้ไม่มีบันทึกส่งมอบ'),
  deposit_back_too_much: T('คืนมัดจำเกินยอดที่เก็บไว้'), deposit_over_booking: T('เก็บมัดจำได้ไม่เกินยอดมัดจำในการจอง'),
  deposit_kept_without_charge: T('หักมัดจำได้ไม่เกินค่าน้ำมัน ค่าคืนช้า และค่าเสียหายที่บันทึก ใส่ค่าใช้จ่ายให้ครบ หรือคืนมัดจำเพิ่ม'), odometer_back: T('เลขไมล์ตอนคืนน้อยกว่าตอนส่งมอบ'),
  wrong_model: T('รถคันนี้คนละรุ่นกับที่ลูกค้าจอง เลือกรถรุ่นที่จอง'), too_early_for_pickup: T('ยังไม่ถึงวันรับรถ ส่งมอบได้ตั้งแต่ 24 ชั่วโมงก่อนเวลารับรถ'),
  return_record_needed: T('การจองนี้มีบันทึกส่งมอบรถ ต้องบันทึกการคืนรถด้วย'),
  not_an_image: T('ไฟล์นี้ไม่ใช่รูป JPG หรือ PNG'), not_a_document: T('ไฟล์นี้ไม่ใช่รูป JPG หรือ PNG'), empty_file: T('ไฟล์นี้ว่างเปล่า เลือกรูปใหม่'),
  conflict: T('รูปด้านนี้เพิ่งถูกส่งไปแล้ว โหลดหน้าใหม่เพื่อดูรูปล่าสุด'), file_too_large: T('รูปใหญ่เกิน 10 MB'), wrong_status: T('สถานะการจองเปลี่ยนไปแล้ว'),
};
export const handSay = (e) => SAY[e.code] || null;

/* blob URLs of the photos shown, let go when the page is drawn again */
let urls = [];
const freeUrls = () => { urls.forEach((u) => URL.revokeObjectURL(u)); urls = []; };
const shopId = () => store.me()?.shops?.[0]?.shopId;

/** a phone photo made small enough to send (longest side 1600 px, JPEG); the original when the browser cannot read it */
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const cv = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.85));
    return blob ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}
/* whose hand-over it is: a booking, or a rental at the counter (b.walkIn with its own b.base, ../walk-ins.js) */
const baseOf = (b) => b.base ?? `/partner/bookings/${encodeURIComponent(b.id)}`;
const photoUrl = async (b, id) => {
  const r = await fetch(`/api${baseOf(b)}/photos/${id}`, { credentials: 'same-origin', headers: { 'x-shop-id': shopId() } });
  if (!r.ok) throw new Error('photo');
  const u = URL.createObjectURL(await r.blob());
  urls.push(u);
  return u;
};

/* the bikes booked, one slot each, in the order of the booking's lines */
const slotsOf = (b) => (b.walkIn ? Array(b.bikeCount).fill(b.lines[0].model) : b.lines.flatMap((l) => Array.from({ length: l.qty }, () => l.model)));

const tile = (slot, side, label) => `<div class="cn-hand__tile" data-tile="${slot}-${side}">
  <label class="cn-hand__shot"><input type="file" accept="image/jpeg,image/png,image/*" capture="environment" data-shot data-slot="${slot}" data-side="${side}" hidden>
    <span class="cn-hand__ph">${icon('image')}<small>${label}</small></span></label>
  <button type="button" class="cn-hand__see" data-see hidden aria-label="${T('ดูรูปด้าน{side}', { side: esc(label) })}">${icon('eye')}</button>
</div>`;

const bikeOptions = (model, bikes) => {
  const opt = (k) => `<option value="${esc(k.id)}" ${k.why ? 'disabled' : ''}>${esc(k.plateNo)} ${esc(k.plateProvince)}${k.model !== model ? ` · ${esc(k.modelName)}` : ''}${k.why ? ` (${WHY[k.why] || k.why})` : ''}</option>`;
  const same = bikes.filter((k) => k.model === model), other = bikes.filter((k) => k.model !== model);
  return `<option value="">${bikes.length ? T('เลือกคัน') : T('ยังไม่ได้เพิ่มรถรายคัน')}</option>${same.map(opt).join('')}${other.length ? `<optgroup label="${T('รุ่นอื่น')}">${other.map(opt).join('')}</optgroup>` : ''}`;
};

const outSlot = (b, model, slot, bikes, many) => `<fieldset class="cn-hand__bike" data-slot="${slot}">
  ${many ? `<legend class="cn-h4">${T('คันที่ {n}', { n: slot + 1 })} · ${esc(MODELS[model]?.name ?? model)}</legend>` : ''}
  <div class="cn-hand__row">
    ${C.field(T('รถคันที่ให้'), `<select class="gk-input" name="bike">${bikeOptions(model, bikes)}</select>`)}
    ${C.field(T('เลขไมล์ (กม.)'), `<input class="gk-input" name="odometer" type="number" inputmode="numeric" min="0" max="2000000" required>`)}
  </div>
  <div class="gk-field"><span>${T('น้ำมัน')}</span>${C.seg(`fuel-${slot}`, FUEL, '4', { size: 'sm' })}</div>
  <div class="gk-field"><span>${T('รูปรถ 4 ด้าน')} <small class="cn-muted">${T('จำเป็น')}</small></span><div class="cn-hand__tiles">${SIDES.map(([s, l]) => tile(slot, s, l)).join('')}</div></div>
  ${C.field(T('รอยเดิมที่เห็น'), `<input class="gk-input" name="marks" maxlength="300" placeholder="${T('ถ้ามี เช่น รอยขีดข่วนบังลมซ้าย')}">`)}
</fieldset>`;

const docsFor = (g) => (g.licence === 'th' ? ['id_card', 'licence_th'] : g.licence === 'idp' ? ['passport', 'licence_intl'] : []);

/** the hand-over form: per bike, then the papers and the deposit */
const outForm = (b, bikes) => {
  const slots = slotsOf(b);
  return `${(b.lines || []).some((l) => l.big || bigBike(MODELS[l.model] ?? {})) ? `<p class="cn-warnline" data-bigbike>${icon('alert')}<span>${T('รถที่จองมีรุ่นที่ต้องใช้ใบขับขี่บิ๊กไบค์ ตรวจใบขับขี่ก่อนส่งมอบ')}</span></p>` : ''}${slots.map((m, i) => outSlot(b, m, i, bikes, slots.length > 1)).join('')}
  ${bikes.length ? '' : `<p class="cn-muted cn-small">${icon('info')} ${T('เพิ่มทะเบียนรถที่')} <a href="#/fleet">${T('รุ่นรถและราคา › รถแต่ละคัน')}</a> ${T('เพื่อเลือกคันและเตือน พ.ร.บ./ภาษี')}</p>`}
  <div class="gk-field"><span>${T('ตรวจเอกสาร')}</span>${C.chips(choicePairs('handover_doc', LANG), docsFor(b.guest || {}), { name: 'docs', multi: true })}</div>
  <div class="cn-hand__row">
    ${C.field(T('มัดจำ'), C.select(b.deposit > 0 || b.walkIn ? DEPOSIT : DEPOSIT.filter(([k]) => ['passport', 'none'].includes(k)), b.deposit > 0 ? 'cash' : 'none', 'name="depositMethod"'), b.deposit > 0 || b.walkIn ? T('ไม่แนะนำให้ยึดพาสปอร์ต') : `${PAY[LANG].noneShop} · ${T('ไม่แนะนำให้ยึดพาสปอร์ต')}`)}
    ${b.walkIn ? C.field(T('ยอดมัดจำ (บาท)'), `<input class="gk-input" name="depositAmount" type="number" inputmode="numeric" min="0" max="1000000" value="${b.deposit || 0}">`) : !(b.deposit > 0) ? '<input type="hidden" name="depositAmount" value="0">' : C.field(T('ยอดมัดจำ (บาท)'), `<input class="gk-input" name="depositAmount" type="number" inputmode="numeric" min="0" max="${b.deposit || 0}" value="${b.deposit || 0}">`, T('ไม่เกินมัดจำในการจอง {amount}', { amount: bahtSum(b.deposit || 0) }))}
  </div>`;
};

const thumbs = (photos, stage, slot) => {
  const order = SIDES.map(([k]) => k);
  const mine = photos.filter((p) => p.stage === stage && p.slot === slot).sort((a, z) => order.indexOf(a.side) - order.indexOf(z.side));
  return mine.length ? `<div class="cn-hand__thumbs">${mine.map((p) => `<button type="button" class="cn-hand__thumb" data-photo="${esc(p.id)}" data-gallery="${stage}-${slot}" aria-label="${T('รูปด้าน{side}', { side: esc(word(SIDES, p.side)) })}"><span></span></button>`).join('')}</div>` : '';
};

/** what was written at hand-over, for one bike */
const outLine = (x) => `${T('ส่งมอบ')} ${km(x.outKm)} ${T('กม.')} · ${T('น้ำมัน')} ${fuelWord(x.outFuel)}${x.outMarks ? ` · ${T('รอยเดิม: {marks}', { marks: esc(x.outMarks) })}` : ''}`;

const inForm = (b, h, photos) => {
  const min = Math.floor((Date.now() - new Date(`${b.to}T${b.drop || '10:00'}:00+07:00`)) / 6e4), late = Math.floor(min / 60);
  /* at the counter the bikes may come back one at a time: the ones that did are chosen, and what is left of the deposit is what can go back */
  const bikes = h.bikes.filter((x) => x.inFuel == null), many = b.walkIn && bikes.length > 1, held = (h.depositAmount - (b.returned || 0)) / 100;
  return `${bikes.map((x) => `<fieldset class="cn-hand__bike" data-slot="${x.slot}" data-out-km="${x.outKm}">
    <legend class="cn-h4">${esc(x.plate || T('คันที่ {n}', { n: x.slot + 1 }))}${x.model ? ` · ${esc(x.model)}` : ''}</legend>
    ${many ? `<label class="cn-hand__back"><input type="checkbox" data-back checked><span>${T('คันนี้คืนแล้ว')}</span></label>` : ''}<p class="cn-muted cn-small">${outLine(x)}</p>
    ${thumbs(photos, 'out', x.slot)}
    <div class="cn-hand__row">
      ${C.field(T('เลขไมล์ตอนคืน (กม.)'), `<input class="gk-input" name="odometer" type="number" inputmode="numeric" min="${x.outKm}" max="2000000" required value="${x.outKm}">`, `<span data-diff>+0 ${T('กม.')}</span>`)}
      <div class="gk-field"><span>${T('น้ำมัน')}</span>${C.seg(`fuel-${x.slot}`, FUEL, String(x.outFuel), { size: 'sm' })}</div>
    </div>
    ${C.field(T('ความเสียหายใหม่'), `<input class="gk-input" name="damage" maxlength="300" placeholder="${T('ถ้ามี เช่น กระจกข้างแตก')}">`)}
  </fieldset>`).join('')}
  <div class="cn-hand__money">
    ${C.field(T('ค่าน้ำมัน (บาท)'), `<input class="gk-input" name="fuelCharge" type="number" inputmode="numeric" min="0" value="0">`, '<span class="cn-hand__auto" data-why="fuel"></span>')}
    ${C.field(T('ค่าคืนช้า (บาท)'), `<input class="gk-input" name="lateCharge" type="number" inputmode="numeric" min="0" value="0">`,
      `${late > 0 ? (min % 60 ? T('เกินเวลาคืน {n} ชม. {m} นาที', { n: Number(late), m: Number(min % 60) }) : T('เกินเวลาคืน {n} ชม.', { n: Number(late) })) : ''} <span class="cn-hand__auto" data-why="late"></span>`)}
    ${C.field(T('ค่าเสียหาย (บาท)'), `<input class="gk-input" name="damageCharge" type="number" inputmode="numeric" min="0" value="0">`)}
    ${!h.depositAmount ? '<input type="hidden" name="depositReturned" value="0">' : C.field(T('คืนมัดจำ (บาท)'), `<input class="gk-input" name="depositReturned" type="number" inputmode="numeric" min="0" max="${held}" value="${held}">`,
      `${T('มัดจำที่เก็บไว้')} ${bahtSum(held)} · ${esc(word(DEPOSIT, h.depositMethod))}`)}
  </div>
  ${b.walkIn ? C.field(T('บันทึกของร้าน (ไม่บังคับ)'), '<input class="gk-input" name="note" maxlength="500">') : C.field(T('หมายเหตุถึงลูกค้า'), `<input class="gk-input" name="note" maxlength="500" placeholder="${T('ถ้ามี จะอยู่ในอีเมลสรุปถึงลูกค้า')}">`)}`;
};

/** who recorded the return when it was not the shop, and why (0087) */
const teamSays = (r) => (r ? `<p class="cn-busy cn-busy--info">${icon('info')}<span><b>${T('ทีมงานกดคืนรถแทนร้าน')}</b> · ${dTime(r.at)}<br>${T('เหตุผล: {reason}', { reason: esc(r.reason) })}</span></p>` : '');

/** the record once the bike is back (or out, on a booking that is done some other way) */
export const handoverSummary = (h, photos) => {
  const none = `<span class="cn-muted">${T('ไม่ได้บันทึก')}</span>`;   // the team recorded the return: nobody wrote the figures down (0087)
  const charges = [[T('ค่าน้ำมัน'), h.fuelCharge], [T('ค่าคืนช้า'), h.lateCharge], [T('ค่าเสียหาย'), h.damageCharge]].filter(([, v]) => v > 0);
  return `<dl class="cn-kv">
    <div><dt>${T('ส่งมอบ')}</dt><dd>${dTime(h.outAt)}${h.outBy ? ` · ${esc(h.outBy)}` : ''}</dd></div>
    ${h.inAt ? `<div><dt>${T('รับคืน')}</dt><dd>${dTime(h.inAt)}${h.inBy ? ` · ${esc(h.inBy)}` : ''}</dd></div>` : ''}
    <div><dt>${T('เอกสาร')}</dt><dd>${h.docsChecked.map((d) => esc(docName(d))).join(', ')}</dd></div>
    <div><dt>${T('มัดจำ')}</dt><dd>${esc(word(DEPOSIT, h.depositMethod))}${h.depositAmount ? ` ${bahtSum(h.depositAmount / 100)}` : ''}</dd></div>
  </dl>
  ${h.bikes.map((x) => `<div class="cn-hand__sum">
    <b>${esc(x.plate || T('คันที่ {n}', { n: x.slot + 1 }))}${x.model ? ` · ${esc(x.model)}` : ''}</b>
    <small>${outLine(x)}</small>
    ${x.inKm != null ? `<small>${T('คืน')} ${km(x.inKm)} ${T('กม.')} (+${km(x.inKm - x.outKm)}) · ${T('น้ำมัน')} ${fuelWord(x.inFuel)}${x.inDamage ? ` · <b class="cn-pbk__warn">${T('เสียหาย: {what}', { what: esc(x.inDamage) })}</b>` : ''}</small>` : ''}
    ${h.closedAt ? `<small>${T('เลขไมล์และน้ำมันตอนคืน')}: ${none}</small>` : ''}
    ${thumbs(photos, 'out', x.slot)}
  </div>`).join('')}
  ${h.closedAt ? `<dl class="cn-kv cn-hand__charges"><div><dt>${T('ค่าใช้จ่ายเพิ่ม')}</dt><dd>${none}</dd></div>${h.depositAmount ? `<div><dt>${T('คืนมัดจำ')}</dt><dd>${none}</dd></div>` : ''}</dl>` : ''}
  ${h.inAt ? `<dl class="cn-kv cn-hand__charges">
    ${charges.map(([l, v]) => `<div><dt>${l}</dt><dd>${bahtSum(v / 100)}</dd></div>`).join('') || `<div><dt>${T('ค่าใช้จ่ายเพิ่ม')}</dt><dd>${T('ไม่มี')}</dd></div>`}
    ${h.depositAmount ? `<div><dt>${T('คืนมัดจำ')}</dt><dd><b>${bahtSum(h.depositReturned / 100)}</b></dd></div>` : ''}
  </dl>${h.returnNote ? `<p class="cn-p">${esc(h.returnNote)}</p>` : ''}` : ''}`;
};

/**
 * Fill box with the form for this booking's step and wire it. Returns { collect } where collect() gives the record to send
 * with the step, null when there is nothing to record (a bike out before 0054), or false when something is missing
 * (the field is shown and focused).
 */
export function mountHandover(box, b) {
  freeUrls();
  let data = null;
  const shots = new Map();   // `${slot}-${side}` → photo id ('out' stage)

  const fillThumbs = () => box.querySelectorAll('[data-photo]').forEach(async (btn) => {
    try {
      const u = await photoUrl(b, btn.dataset.photo);
      btn.querySelector('span').style.backgroundImage = `url("${u}")`;
      btn.dataset.src = u;
    } catch { /* the button stays blank */ }
  });
  box.addEventListener('click', (e) => {
    const t = e.target.closest('[data-photo]');
    if (!t?.dataset.src) return;
    const all = [...box.querySelectorAll(`[data-gallery="${t.dataset.gallery}"]`)].filter((x) => x.dataset.src);
    lightbox(all.map((x) => ({ src: x.dataset.src, alt: x.getAttribute('aria-label'), caption: x.getAttribute('aria-label'), from: x })), { start: all.indexOf(t) });
  });

  const showShot = (slot, side, url) => {
    const t = box.querySelector(`[data-tile="${slot}-${side}"]`);
    if (!t) return;
    t.classList.add('is-done'); t.classList.remove('is-missing');
    t.querySelector('.cn-hand__ph').style.backgroundImage = `url("${url}")`;
    const see = t.querySelector('[data-see]');
    see.hidden = false; see.dataset.src = url;
  };

  const drawOut = () => {
    box.innerHTML = outForm(b, data.bikes);
    C.bindSeg(box); C.bindChips(box);
    for (const p of data.photos.filter((x) => x.stage === 'out')) {
      shots.set(`${p.slot}-${p.side}`, p.id);
      photoUrl(b, p.id).then((u) => showShot(p.slot, p.side, u)).catch(() => {});
    }
    box.querySelectorAll('select[name="bike"]').forEach((sel) => sel.addEventListener('change', () => {
      const k = data.bikes.find((x) => x.id === sel.value), odo = sel.closest('fieldset').querySelector('[name="odometer"]');
      if (k) { odo.value = k.km; odo.min = k.km; } else odo.min = 0;
    }));
    const method = box.querySelector('[name="depositMethod"]'), amount = box.querySelector('[name="depositAmount"]');
    const lock = () => { const none = ['passport', 'none'].includes(method.value); amount.disabled = none; if (none) amount.value = 0; else if (!Number(amount.value)) amount.value = b.deposit || 0; };
    method.addEventListener('change', lock); lock();
    box.querySelectorAll('[data-see]').forEach((btn) => btn.addEventListener('click', () => lightbox([{ src: btn.dataset.src, alt: '', from: btn }])));
    box.querySelectorAll('[data-shot]').forEach((input) => input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.value = '';
      if (!file) return;
      const { slot, side } = input.dataset, t = input.closest('[data-tile]');
      t.classList.add('is-busy');
      try {
        const f = await shrink(file), fd = new FormData();
        fd.append('file', f); fd.append('stage', 'out'); fd.append('slot', slot); fd.append('side', side);
        const r = await api(`${baseOf(b)}/photos`, { method: 'POST', body: fd, shop: shopId() });
        shots.set(`${slot}-${side}`, r.photo.id);
        const u = URL.createObjectURL(f); urls.push(u);
        showShot(slot, side, u);
      } catch (e) { toast(SAY[e.code] || errorText(e) || T('ส่งรูปไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); } finally { t.classList.remove('is-busy'); }
    }));
  };

  const drawIn = () => {
    const h = data.handover;
    box.innerHTML = inForm(b, h, data.photos);
    C.bindSeg(box); fillThumbs();
    const f = (n) => box.querySelector(`[name="${n}"]`);
    let touched = false;
    const chosen = () => [...box.querySelectorAll('fieldset[data-out-km]')].filter((fs) => fs.querySelector('[data-back]')?.checked !== false);
    const settle = () => {
      if (touched) return;
      const open = h.bikes.filter((x) => x.inFuel == null).length, held = (h.depositAmount - (b.returned || 0)) / 100, share = b.walkIn ? Math.floor(held * chosen().length / open) : held;   // some of the bikes: their share of it
      const left = share - ['fuelCharge', 'lateCharge', 'damageCharge'].reduce((s, n) => s + Number(f(n).value || 0), 0);
      f('depositReturned').value = Math.max(0, left);
    };
    ['fuelCharge', 'lateCharge', 'damageCharge'].forEach((n) => f(n).addEventListener('input', settle));
    f('depositReturned').addEventListener('input', () => { touched = true; });
    /* the shop's rules (กฎและแพ็กเกจของร้าน, 0064) price the fuel short and the late return; staff can change either */
    const typed = new Set();
    ['fuelCharge', 'lateCharge'].forEach((n) => f(n).addEventListener('input', () => typed.add(n)));
    let rules = null;
    const lateMin = Math.max(0, Math.floor((Date.now() - new Date(`${b.to}T${b.drop || '10:00'}:00+07:00`)) / 6e4));
    const oneDay = (b.lines || []).reduce((t, l) => t + (Number(l.perDay) || 0) * (l.qty || 1), 0);
    const price = () => {
      if (!rules) return;
      const dayPrice = oneDay * (b.walkIn ? chosen().length : 1), back = new Set(chosen().map((fs) => Number(fs.dataset.slot)));
      const short = h.bikes.filter((x) => back.has(x.slot)).reduce((t, x) => t + Math.max(0, Number(x.outFuel) - Number(box.querySelector(`[data-seg="fuel-${x.slot}"] [aria-pressed="true"]`)?.dataset.v ?? x.outFuel)), 0);
      for (const [n, c] of [['fuelCharge', fuelCharge(rules, short)], ['lateCharge', lateCharge(rules, lateMin, dayPrice)]]) {
        box.querySelector(`[data-why="${n === 'fuelCharge' ? 'fuel' : 'late'}"]`).textContent = c.why ? `${c.why}${typed.has(n) ? '' : ` · ${T(b.rulesAsBooked ? 'คิดให้จากกฎร้านตอนจอง แก้ได้' : 'คิดให้จากกฎร้าน แก้ได้')}`}` : '';
        if (!typed.has(n)) f(n).value = c.amount;
      }
      settle();
    };
    box.addEventListener('click', (e) => { if (e.target.closest('[data-seg^="fuel-"]')) queueMicrotask(price); });
    box.querySelectorAll('[data-back]').forEach((x) => x.addEventListener('change', () => {
      const fs = x.closest('fieldset'); fs.classList.toggle('is-out', !x.checked);
      fs.querySelectorAll('.gk-input, .gk-seg button').forEach((f2) => { f2.disabled = !x.checked; });
      price(); settle();
    }));
    /* the rules this booking was made under (0065: later changes by the shop leave it as it is); older bookings and the demo: the shop's rules today */
    if (b.rules) { rules = { ...RULE_DEFAULTS, ...b.rules }; price(); }
    else store.shopRules().then((p) => { rules = p.rules; price(); }).catch(() => {});
    box.querySelectorAll('fieldset[data-out-km]').forEach((fs) => {
      const odo = fs.querySelector('[name="odometer"]'), diff = fs.querySelector('[data-diff]');
      odo.addEventListener('input', () => { const d = Number(odo.value || 0) - Number(fs.dataset.outKm); diff.textContent = `${d >= 0 ? '+' : ''}${km(d)} ${T('กม.')}`; diff.classList.toggle('cn-bikes__late', d < 0); });
    });
  };

  const ready = api(b.walkIn ? baseOf(b) : `${baseOf(b)}/handover`, { shop: shopId() }).then((d) => {
    data = d;
    if (b.status === 'confirmed') drawOut();
    else if (b.status === 'riding' && d.handover) drawIn();
    else if (d.handover) { box.innerHTML = teamSays(d.teamReturn) + handoverSummary(d.handover, d.photos); fillThumbs(); } else box.innerHTML = teamSays(d.teamReturn);
    return d;
  }).catch(() => { box.innerHTML = `<p class="cn-muted">${T('โหลดบันทึกส่งมอบไม่สำเร็จ')}</p>`; return null; });

  const miss = (el, msg) => { toast(msg, { warn: true }); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); M.shake(el); el.focus?.(); return false; };

  const collectOut = () => {
    const bikes = [];
    for (const fs of box.querySelectorAll('fieldset[data-slot]')) {
      const slot = Number(fs.dataset.slot), odo = fs.querySelector('[name="odometer"]');
      if (odo.value === '' || !odo.checkValidity()) return miss(odo, T('ใส่เลขไมล์ของรถคันที่ {n}', { n: slot + 1 }));
      const gone = SIDES.filter(([s]) => !shots.has(`${slot}-${s}`));
      if (gone.length) {
        gone.forEach(([s]) => box.querySelector(`[data-tile="${slot}-${s}"]`)?.classList.add('is-missing'));
        return miss(box.querySelector(`[data-tile="${slot}-${gone[0][0]}"]`), T('ถ่ายรูปรถด้าน{sides}ก่อน', { sides: gone.map(([, l]) => l).join(', ') }));
      }
      const bike = fs.querySelector('[name="bike"]').value || null;
      bikes.push({ slot, bikeId: bike, odometerKm: Number(odo.value), fuel: Number(fs.querySelector('.gk-seg [aria-pressed="true"]')?.dataset.v ?? 4), marks: fs.querySelector('[name="marks"]').value.trim() || null });
    }
    const ids = bikes.map((x) => x.bikeId).filter(Boolean);
    if (new Set(ids).size !== ids.length) return miss(box.querySelector('[name="bike"]'), SAY.same_bike_twice);
    const docs = [...box.querySelectorAll('[data-chips="docs"] [aria-pressed="true"]')].map((x) => x.dataset.v);
    if (!docs.length) return miss(box.querySelector('[data-chips="docs"]'), T('เลือกเอกสารที่ตรวจแล้วอย่างน้อย 1 อย่าง'));
    const method = box.querySelector('[name="depositMethod"]').value;
    return { docs, depositMethod: method, depositAmount: ['passport', 'none'].includes(method) ? 0 : satang(box.querySelector('[name="depositAmount"]').value), bikes };
  };

  const collectIn = () => {
    const bikes = [];
    for (const fs of box.querySelectorAll('fieldset[data-slot]')) {
      if (fs.querySelector('[data-back]')?.checked === false) continue;   // still with the customer
      const odo = fs.querySelector('[name="odometer"]');
      if (odo.value === '' || !odo.checkValidity()) return miss(odo, Number(odo.value) < Number(odo.min) ? SAY.odometer_back : T('ใส่เลขไมล์ตอนคืน'));
      bikes.push({ slot: Number(fs.dataset.slot), odometerKm: Number(odo.value), fuel: Number(fs.querySelector('.gk-seg [aria-pressed="true"]')?.dataset.v ?? 0), damage: fs.querySelector('[name="damage"]').value.trim() || null });
    }
    if (!bikes.length) return miss(box.querySelector('[data-back]'), T('เลือกคันที่คืนอย่างน้อย 1 คัน'));
    const v = (n) => box.querySelector(`[name="${n}"]`);
    for (const n of ['fuelCharge', 'lateCharge', 'damageCharge', 'depositReturned']) if (!v(n).checkValidity()) return miss(v(n), n === 'depositReturned' ? SAY.deposit_back_too_much : T('ใส่ยอดเป็นตัวเลข'));
    return { bikes, fuelCharge: satang(v('fuelCharge').value), lateCharge: satang(v('lateCharge').value), damageCharge: satang(v('damageCharge').value),
      depositReturned: satang(v('depositReturned').value), note: v('note').value.trim() || null };
  };

  return {
    ready,
    collect: () => {
      if (!data) return false;
      if (b.status === 'confirmed') return collectOut();
      if (b.status === 'riding') return data.handover ? collectIn() : null;
      return null;
    },
    /** show the server's photos_missing on the tiles */
    missing: (list) => (list || []).forEach(({ slot, side }) => box.querySelector(`[data-tile="${slot}-${side}"]`)?.classList.add('is-missing')),
  };
}
