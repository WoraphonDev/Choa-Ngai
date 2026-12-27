/* กฎและแพ็กเกจของร้าน (เฟส 4, mockup B in output/design/shop-rules): the packages travellers pick from and the rules
   they read before renting, in one page, with what travellers will see beside it (it follows every change at once).
   One save for all of it (PUT /api/partner/rules: shop.shop_rules + shop.rate_plans, 0064). Owner or manager edits;
   other staff read. In the demo it is kept in this browser (store.shopRules / saveShopRules). */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { store, MY_SHOP } from '../../../store.js';
import { MODELS, PLANS, insurancePerDay, cityOf } from '../../../data/catalog.js';
import { FUEL_POLICIES, PAY_METHODS, LANGUAGES, BIG_BIKE_CC, ruleLines } from '../../../data/rules.js';
import { icon, esc, baht } from '../../../ui.js';
import { LANG, T } from '../../../i18n.js';
import { PAY } from '../../../pay-words.js';
import { quiet } from '../../../remote.js';
import { errorText } from '../../../error-words.js';

const SAY = { owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้านแก้ได้'), changed: T('มีคนแก้หน้านี้ไปก่อน โหลดค่าล่าสุดแล้ว ลองบันทึกอีกครั้ง'),
  age_order: T('อายุสำหรับรถ {cc} cc ขึ้นไปต้องไม่น้อยกว่าอายุขั้นต่ำ', { cc: BIG_BIKE_CC }), late_day_needs_hourly: T('ใส่ค่าคืนช้าต่อชั่วโมงก่อน แล้วจึงตั้งว่าเกินกี่ชั่วโมงคิด 1 วัน'),
  invalid: T('มีช่องที่ใส่ค่าไม่ถูก ตรวจตัวเลขอีกครั้ง') };
const EG_DAYS = 3;

const num = (v, unit, attrs) => `<span class="cn-rl__num"><input class="gk-input" type="number" inputmode="numeric" ${attrs} value="${v ?? ''}">${unit ? `<small>${unit}</small>` : ''}</span>`;
const row = (label, body, hint = '') => `<div class="cn-rl__row"><span class="cn-rl__label">${label}</span><div class="cn-rl__ctl">${body}${hint ? `<small class="cn-muted">${hint}</small>` : ''}</div></div>`;
const section = (ic, title, sub, body) => `<section class="cn-rl__sec"><header><span class="cn-rl__ic">${icon(ic)}</span><div><h3>${title}</h3>${sub ? `<p class="cn-muted">${sub}</p>` : ''}</div></header>${body}</section>`;

/** the shop's cheapest bike, for the worked price example (its first line if it has none on sale) */
const egLine = (sh) => [...sh.fleet].filter((l) => MODELS[l.model]).sort((a, b) => a.price - b.price)[0];

function formHTML(cur, { online, pctRange, canEdit }) {
  const r = cur.rules, p = cur.plans, sh = store.shop(MY_SHOP), lock = canEdit ? '' : 'disabled';
  const plan = (code, ic, sub, extra = '') => `<div class="cn-rl__plan" data-plan="${code}">
      <span class="cn-rl__ic">${icon(ic)}</span>
      <div><b>${esc(PLANS[code].name)}</b> <small class="cn-muted">· ${code === 'nonref' ? T('จ่ายตอนจอง') : T('จ่ายที่ร้าน')}</small><p class="cn-muted">${sub}</p></div>
      ${code === 'flex' ? C.tag(T('เปิดเสมอ'), 'plain', false) : C.sw(p[code], T('เปิดขาย {plan}', { plan: PLANS[code].name }), `data-on="${code}" ${lock}`)}
      ${extra}</div>`;
  const l = egLine(sh);
  return `<div class="cn-rl__form">
    <h2 class="cn-rl__h">${T('แพ็กเกจ')}</h2>
    <div class="gk-card cn-rl__card">
      ${plan('flex', 'calendar', T('ยกเลิกตามเงื่อนไขการยกเลิกของร้าน'))}
      ${!store.planOpen('full') ? '' : plan('full', 'lock', T('บวกค่าประกันต่อวันตามขนาดรถ (ทีมงาน {brand} ตั้ง){eg}', { eg: l ? ` · ${esc(MODELS[l.model].name)} +${baht(insurancePerDay(MODELS[l.model]))}${T('/วัน')}` : '' }))}
      ${!store.planOpen('nonref') ? '' : plan('nonref', 'tag', T('ลูกค้าจ่ายออนไลน์ตอนจอง ยกเลิกแล้วไม่คืนเงิน'), `<div class="cn-rl__ex">
          <label class="cn-rl__inline"><span class="cn-muted">${T('ลดจากราคาปกติ')}</span>${num(p.nonrefPct, '%', `name="nonrefPct" min="${pctRange[0]}" max="${pctRange[1]}" step="1" ${lock}`)}<small class="cn-muted">(${pctRange[0]}–${pctRange[1]}%)</small></label>
          <span class="cn-muted" data-eg></span>
          ${online ? '' : `<p class="cn-busy cn-busy--info">${icon('info')}<span>${T('ตอนนี้เว็บยังไม่รับชำระเงินออนไลน์ แพ็กเกจนี้จึงยังไม่แสดงให้ลูกค้า ตั้งไว้ก่อนได้ จะขายเองเมื่อเปิดรับชำระ')}</span></p>`}
        </div>`)}
    </div>

    <h2 class="cn-rl__h">${T('กฎของร้าน')}</h2>
    <div class="gk-card cn-rl__card">
      ${section('droplet', T('น้ำมัน'), T('ลูกค้าเห็นในหน้าร้านและตอนจอง'), `
        ${row(T('น้ำมัน'), C.seg('fuelPolicy', FUEL_POLICIES(), r.fuelPolicy, { size: 'sm' }))}
        <div data-fuelprice ${r.fuelPolicy === 'none' ? 'hidden' : ''}>${row(T('คืนขาด คิดค่าน้ำมัน'), num(r.fuelPricePerQuarter == null ? '' : r.fuelPricePerQuarter / 100, T('บาท ต่อ 1/4 ถัง'), `name="fuelPrice" min="0" max="1000" placeholder="—" ${lock}`),
          T('ว่างไว้ = ตกลงกับลูกค้าที่ร้าน · ใส่แล้วระบบคิดให้ตอนรับรถคืน แก้ได้'))}</div>`)}
      ${section('pin', T('ระยะทางและพื้นที่'), '', `
        ${row(T('ระยะทาง'), `${C.seg('km', [['free', T('ไม่จำกัด')], ['cap', T('จำกัดต่อวัน')]], r.kmPerDay ? 'cap' : 'free', { size: 'sm' })}
          <span data-kmcap ${r.kmPerDay ? '' : 'hidden'}>${num(r.kmPerDay ?? 200, T('กม. ต่อวัน'), `name="kmPerDay" min="50" max="2000" step="10" ${lock}`)}</span>`)}
        ${row(T('ออกต่างจังหวัด'), `<label class="cn-rl__inline">${C.sw(r.mayLeaveProvince, T('ออกต่างจังหวัดได้'), `data-on="leave" ${lock}`)}<span data-leave-word></span></label>`)}`)}
      ${section('user', T('ผู้เช่า'), '', `
        ${row(T('อายุขั้นต่ำ'), `<span class="cn-rl__inline"><span>${T('รถต่ำกว่า {cc} cc', { cc: BIG_BIKE_CC })}</span>${num(r.minAge, T('ปี'), `name="minAge" min="15" max="30" ${lock}`)}</span>
          <span class="cn-rl__inline"><span>${T('{cc} cc ขึ้นไป', { cc: BIG_BIKE_CC })}</span>${num(r.minAgeBigBike, T('ปี'), `name="minAgeBigBike" min="15" max="30" ${lock}`)}</span>`)}
        ${row(T('ใบขับขี่'), `<span class="cn-muted">${T('ใบขับขี่รถจักรยานยนต์ ไทยหรือสากล (ตามกฎหมาย ร้านแก้ไม่ได้)')}</span>`)}`)}
      ${section('clock', T('การคืนรถช้า'), T('ใช้คิดค่าคืนช้าให้ตอนรับรถคืน พนักงานแก้ตัวเลขได้เสมอ'), `
        ${row(T('ผ่อนผัน'), num(r.lateGraceMinutes, T('นาที'), `name="lateGrace" min="0" max="240" step="15" ${lock}`))}
        ${row(T('หลังจากนั้น'), num(r.lateFeePerHour == null ? '' : r.lateFeePerHour / 100, T('บาท ต่อชั่วโมง'), `name="lateFee" min="0" max="10000" placeholder="—" ${lock}`),
          T('ว่างไว้ = คิดค่าเช่าเพิ่มตามจำนวนวันที่ช้า นับทุก 24 ชม.'))}
        <div data-fullday ${r.lateFeePerHour == null ? 'hidden' : ''}>${row(T('คิดเป็น 1 วันเมื่อช้าเกิน'), num(r.lateFullDayHours ?? '', T('ชั่วโมง'), `name="lateDay" min="1" max="24" placeholder="—" ${lock}`),
          T('ช้าหลายวัน คิดวันละ 1 วัน เศษที่เหลือคิดรายชั่วโมง · ว่างไว้ = คิดรายชั่วโมงตลอด'))}</div>`)}
      ${section('wallet', T('การชำระเงินและภาษา'), T('บัตรเครดิตและภาษาอังกฤษตรงกับ "บริการของร้าน" ที่ลูกค้าใช้กรองค้นหา'), `
        ${row(T('รับเงินที่ร้าน'), C.chips(PAY_METHODS(), r.payMethods, { name: 'pay', multi: true }))}
        ${row(T('ภาษาที่พูดได้'), C.chips(LANGUAGES, r.languages, { name: 'lang', multi: true }))}`)}
    </div>
    <div class="gk-card cn-rl__bar">
      <span class="cn-muted">${canEdit ? T('บันทึกแล้วมีผลกับหน้าร้านทันที · การจองเดิมไม่เปลี่ยน · ทุกการแก้เก็บประวัติ') : T('เฉพาะเจ้าของหรือผู้จัดการร้านแก้ได้')}</span>
      ${canEdit ? `<span class="cn-rl__acts">${C.btn(T('ยกเลิกการแก้'), { attrs: 'data-reset' })}${C.btn(T('บันทึกทั้งหมด'), { variant: 'primary', attrs: 'data-save' })}</span>` : ''}
    </div>
  </div>`;
}

/** what travellers will see, drawn from the form as it is now */
function previewHTML(v, online) {
  const sh = { ...store.shop(MY_SHOP), rules: v.rules }, l = egLine(sh), m = l && MODELS[l.model];
  const bigBikes = sh.fleet.some((x) => (MODELS[x.model]?.cc || 0) >= BIG_BIKE_CC);
  const lines = ruleLines(sh, { city: cityOf(sh.city)?.name || '', bigBikes });
  const deposit = ['wallet', T('เงินมัดจำ'), sh.deposit ? T('{amount} ต่อคัน คืนเต็มจำนวนเมื่อคืนรถในสภาพเดิม', { amount: baht(sh.deposit) }) : PAY[LANG].noneShop];
  const base = l ? l.price * EG_DAYS : 0;
  const plans = [['flex', base, T('จ่ายที่ร้าน')], ...(v.plans.full ? [['full', m ? base + insurancePerDay(m) * EG_DAYS : 0, T('จ่ายที่ร้าน · รวมประกัน')]] : []),
    ...(v.plans.nonref ? [['nonref', Math.round(base * (1 - v.plans.nonrefPct / 100)), online ? T('จ่ายตอนจอง · ถูกกว่า {pct}%', { pct: v.plans.nonrefPct }) : T('ยังไม่แสดง (รอเปิดรับชำระออนไลน์)')]] : [])];
  return `<section class="gk-card cn-rl__pv">
      <header><h3>${T('ลูกค้าเห็นแบบนี้')}</h3>${C.tag(T('หน้าร้าน'), 'plain', false)}</header>
      <dl class="cn-rules">${[deposit, ...lines].map(([ic, t, d]) => `<div><dt>${icon(ic)}${t}</dt><dd>${esc(d)}</dd></div>`).join('')}</dl>
    </section>
    ${l ? `<section class="gk-card cn-rl__pv">
      <header><h3>${T('ตอนเลือกแพ็กเกจ')}</h3>${C.tag(T('หน้าจอง'), 'plain', false)}</header>
      <p class="cn-muted">${T('ตัวอย่าง {model} {n} วัน', { model: esc(m.name), n: EG_DAYS })}</p>
      <div class="cn-rl__plans">${plans.map(([code, total, sub]) => `<div class="cn-rl__pp${code === 'nonref' && !online ? ' is-off' : ''}"><span><b>${esc(PLANS[code].name)}</b><small>${sub}</small></span><b>${baht(total)}</b></div>`).join('')}</div>
    </section>` : ''}`;
}

export default {
  head: () => ({ eyebrow: T('ร้านของคุณ'), title: T('กฎและแพ็กเกจของร้าน'), sub: T('ทุกอย่างที่ลูกค้าต้องรู้ก่อนเช่าในหน้าเดียว ด้านข้างคือสิ่งที่ลูกค้าเห็น เปลี่ยนตามที่แก้ทันที') }),
  body: () => `<div class="cn-rl" data-rules><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`,
  mount(el) {
    const box = el.querySelector('[data-rules]');
    let gone = false, page = null;
    const q = (s) => box.querySelector(s);
    const val = (name) => { const x = q(`[name="${name}"]`); return !x || x.value === '' ? null : Number(x.value); };
    const on = (k) => q(`[data-on="${k}"]`)?.getAttribute('aria-checked') === 'true';
    const segOf = (k) => q(`[data-seg="${k}"] [aria-pressed="true"]`)?.dataset.v;
    const chipsOf = (k) => [...box.querySelectorAll(`[data-chips="${k}"] [aria-pressed="true"]`)].map((b) => b.dataset.v);
    /* the form as the API takes it (money in satang) */
    const read = () => {
      const fee = val('lateFee'), fuel = val('fuelPrice');
      return {
        fuelPolicy: segOf('fuelPolicy'), fuelPricePerQuarter: fuel == null ? null : Math.round(fuel * 100),
        kmPerDay: segOf('km') === 'cap' ? val('kmPerDay') : null, mayLeaveProvince: on('leave'),
        minAge: val('minAge'), minAgeBigBike: val('minAgeBigBike'), lateGraceMinutes: val('lateGrace') ?? 0,
        lateFeePerHour: fee == null ? null : Math.round(fee * 100), lateFullDayHours: fee == null ? null : val('lateDay'),
        payMethods: chipsOf('pay'), languages: chipsOf('lang'),
        plans: { full: on('full'), nonref: on('nonref'), nonrefPct: val('nonrefPct') ?? page.plans.nonrefPct },
        rowVersion: page.rules.rowVersion,
      };
    };
    const show = () => {
      const v = read();
      q('[data-fuelprice]').hidden = v.fuelPolicy === 'none';
      q('[data-kmcap]').hidden = segOf('km') !== 'cap';
      q('[data-fullday]').hidden = v.lateFeePerHour == null;
      q('[data-leave-word]').textContent = v.mayLeaveProvince ? T('ได้ แจ้งร้านก่อน') : T('ไม่ได้ ใช้ในจังหวัดเท่านั้น');
      const sh = store.shop(MY_SHOP), l = egLine(sh);
      if (q('[data-plan="nonref"]')) {   // not there while the plan is closed for every shop
        q('[data-eg]').innerHTML = l ? T('ตัวอย่าง {model} {n} วัน {was} → {now}', { model: esc(MODELS[l.model].name), n: EG_DAYS,
          was: `<s>${baht(l.price * EG_DAYS)}</s>`, now: `<b class="cn-rl__now">${baht(Math.round(l.price * EG_DAYS * (1 - (v.plans.nonrefPct || 0) / 100)))}</b>` }) : '';
        q('[data-plan="nonref"] .cn-rl__ex').hidden = !v.plans.nonref;
      }
      box.querySelector('[data-preview]').innerHTML = previewHTML({ rules: { ...page.rules, ...v, payMethods: v.payMethods.length ? v.payMethods : page.rules.payMethods,
        languages: v.languages.length ? v.languages : page.rules.languages, minAge: v.minAge ?? page.rules.minAge, minAgeBigBike: v.minAgeBigBike ?? page.rules.minAgeBigBike }, plans: v.plans }, page.online);
    };
    const draw = (cur) => {
      page = cur;
      box.innerHTML = `<div class="cn-rl__cols">${formHTML(cur, cur)}<aside class="cn-rl__side" data-preview aria-live="polite"></aside></div>`;
      /* each number field gets a name a screen reader can say: its row's label, the part of the row it is for ("400 cc
         ขึ้นไป") and its unit, since the words beside it are not a <label> (FIX-40) */
      box.querySelectorAll('.cn-rl__row input[type="number"]:not([aria-label])').forEach((i) => {
        const of = i.closest('.cn-rl__row')?.querySelector('.cn-rl__label')?.textContent.trim();
        const part = i.closest('.cn-rl__inline')?.querySelector(':scope > span:not(.cn-rl__num)')?.textContent.trim();
        const unit = i.closest('.cn-rl__num')?.querySelector('small')?.textContent.trim();
        i.setAttribute('aria-label', [of, part, unit && `(${unit})`].filter(Boolean).join(' '));
      });
      if (cur.canEdit) { C.bindSwitches(box, show); C.bindSeg(box, show); C.bindChips(box, show); }
      else box.querySelectorAll('.gk-seg button, .gk-chip').forEach((b) => { b.disabled = true; });
      box.querySelectorAll('input').forEach((i) => i.addEventListener('input', show));
      q('[data-reset]')?.addEventListener('click', () => draw(page));
      q('[data-save]')?.addEventListener('click', async (e) => {
        const b = e.currentTarget, v = read();
        if (!v.payMethods.length || !v.languages.length) return toast(T('เลือกวิธีรับเงินและภาษาอย่างน้อยอย่างละ 1'), { warn: true });
        const bad = [...box.querySelectorAll('input')].find((i) => !i.closest('[hidden]') && !i.checkValidity());
        if (bad || v.minAge == null || v.minAgeBigBike == null) { (bad || q('[name="minAge"]')).focus({ preventScroll: true }); return toast(SAY.invalid, { warn: true }); }
        if (v.minAgeBigBike < v.minAge) return toast(SAY.age_order, { warn: true });
        b.disabled = true;
        try { draw(await store.saveShopRules(v)); toast(T('บันทึกกฎและแพ็กเกจแล้ว หน้าร้านเปลี่ยนทันที'), { icon: 'check' }); }
        catch (err) {
          if (err.code === 'changed') { toast(SAY.changed, { warn: true }); draw(await store.shopRules()); return; }
          if (!quiet(err)) toast(SAY[err.code] || errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
          b.disabled = false;
        }
      });
      show();
    };
    store.shopRules().then((cur) => { if (!gone) draw(cur); })
      .catch(() => { if (!gone) box.innerHTML = `<p class="cn-busy">${T('โหลดไม่ได้ ลองใหม่อีกครั้ง')}</p>`; });
    return () => { gone = true; };
  },
};
