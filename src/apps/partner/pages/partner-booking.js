/* การจองหนึ่งรายการ ฝั่งร้าน (/partner/#/bookings/<ref>) — what the shop needs on the day: who is coming and how to reach them,
   when and which bikes, the money to collect, and the hand-over itself (the traveller's PIN checked, the bike out, back, or a no-show).
   The shop emails link here. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { confirm, modal, toast } from '@gecko-ui-kit/overlays';
import { settleOverbooking } from '../../../api/pms.js';
import { quiet } from '../../../remote.js';
import { SETTINGS } from '../../../config.js';
import { MODELS, specLine, modelPhoto, iso, addDays } from '../../../data/catalog.js';
import { store, overbookingOf, riderName } from '../../../store.js';
import { BRAND, bahtSum, bahtSatang, icon, esc, dShort, dLong, dTime, daysText, bikesText, planWord } from '../../../ui.js';
import { STATUS, when } from '../../../booking-status.js';
import { cancelledLine } from '../../../page-words.js';
import { LANG, T } from '../../../i18n.js';
import { askAgain, keepAsking, lost } from '../../../lost.js';
import { PAY } from '../../../pay-words.js';
import { mountHandover, handSay } from './partner-handover.js';
import { errorText } from '../../../error-words.js';
import { payoutsOpen } from '../../../payouts.js';
import { vatDue } from '../../../shop-share.js';
import { openTaxRequest, taxTag } from './partner-tax-invoices.js';
import { thaiClock } from '../../../thai-time.js';
import { switchShop } from '../shop-switch.js';

const LICENCE = { th: T('ใบขับขี่ไทย'), idp: T('ใบขับขี่สากล (IDP)'), none: T('ไม่มีใบขับขี่') };
const tried = new Map();   // bookings already asked of the API, so a missing one is not asked again on every redraw: 'asking', 'none', 'lost' (no answer), or the shop of theirs it is at
store.live?.on((s) => { if (s.back) tried.forEach((x, id) => { if (x === 'lost') tried.delete(id); }); });   // the server is back: asked again

/* a PIN that did not pass: wrong (and how many tries are left), or locked after 5 wrong in a row (server/lib/pin.js) */
const pinWrong = (e) => {
  if (e.code === 'pin_locked') {
    const at = e.body?.retryAt ? thaiClock(e.body.retryAt) : '';
    return at ? T('กรอก PIN ผิดครบ 5 ครั้ง ลองใหม่ได้เวลา {time} น. หรือตรวจบัตรประชาชน/พาสปอร์ตแทน', { time: at }) : T('กรอก PIN ผิดครบ 5 ครั้ง รอ 15 นาที หรือตรวจบัตรประชาชน/พาสปอร์ตแทน');
  }
  const left = e.body?.triesLeft;
  return left == null ? T('PIN ไม่ตรงกับการจองนี้') : left === 0 ? T('PIN ไม่ตรงกับการจองนี้ · ล็อก 15 นาที') : T('PIN ไม่ตรงกับการจองนี้ · เหลืออีก {n} ครั้ง', { n: left });
};
/** days as they are read: runs of them, "27 ธ.ค. – 29 ธ.ค., 31 ธ.ค." */
const spans = (days) => { const runs = []; for (const d of days) { const last = runs.at(-1); if (last && iso(addDays(last[1], 1)) === d) last[1] = d; else runs.push([d, d]); } return runs.map(([a, z]) => (a === z ? dShort(a) : `${dShort(a)} – ${dShort(z)}`)).join(', '); };
const current = (route) => { const b = store.booking(route?.params?.id || ''); return b && store.canManage(b.shopId) ? b : null; };
const pickTime = (b) => new Date(`${b.from}T${b.pick || '10:00'}:00+07:00`);
/* who comes for the bike: the rider when the booking was made for someone else, else the person who booked */
const bookerName = (b) => `${b.guest?.first ?? ''} ${b.guest?.last ?? ''}`.trim() || T('ลูกค้า');
const guestName = (b) => riderName(b) || T('ลูกค้า');

/** the shop has no bike for this booking (0093): why, and what happens now, in a box over the page */
/* days past the free ones, which the customer books (0100): the same rental, so nothing to hand over and one return at the end */
const partsCard = (b) => { const wait = store.shopHolds().find((h) => h.partOf === b.id && h.status === 'awaiting_payment'); return b.parts?.length || wait ? `<h3 class="cn-h4">${T('วันที่ลูกค้าจองต่อ')}</h3><ul class="cn-plain" data-parts>
  ${b.parts.map((p) => `<li>${icon('calendar')}<span><b>${esc(p.id)}</b><br><small class="cn-muted">${dShort(p.from)} ${p.pick} – ${dShort(p.to)} ${p.drop} · ${daysText(p.days)}${p.unused ? ` · ${T('คืนรถก่อนเริ่ม ไม่เก็บค่าเช่าส่วนนี้')}` : ''}</small></span><b>${p.unused ? '' : bahtSatang(p.total)}</b></li>`).join('')}
  ${wait ? `<li>${icon('clock')}<span>${T('รอลูกค้าจ่ายค่าจองอีก {days} ถึง {day}', { days: daysText(wait.days), day: dShort(wait.to) })}<small class="cn-muted">${T('กันรถไว้ให้แล้ว วันคืนรถจะเปลี่ยนเมื่อจ่าย')}</small></span></li>` : ''}</ul>` : ''; };
const addedCut = (b) => b.parts.reduce((n, p) => n + (p.unused ? 0 : p.commission), 0), addedPlus = (b) => b.parts.reduce((n, p) => n + (p.unused ? 0 : p.plus), 0);

/* more days asked for, and the whole team answers (0099): what they come to, and what the shop collects with them */
const extAsk = (b) => { const w = b.ext.waiting; return `<section class="gk-card cn-pbk__hand" data-extask><h2 class="cn-h3">${T('ลูกค้าขอเช่าต่อ {days}', { days: daysText(w.days) })}</h2>
  <dl class="cn-sums"><div><dt>${T('กำหนดคืนตอนนี้')}</dt><dd>${dShort(b.to)} ${b.drop}</dd></div><div><dt>${T('ขอคืนรถ')}</dt><dd><b>${dShort(w.to)} ${w.drop}</b></dd></div>
    <div><dt>${T('ยอดเดิม')}</dt><dd>${bahtSatang(b.total + b.more)}</dd></div><div><dt>${T('ค่าเช่าส่วนต่อ เก็บที่ร้าน')}</dt><dd><b>${bahtSatang(w.amount)}</b></dd></div><div class="is-total"><dt>${T('รวมทั้งหมด')}</dt><dd>${bahtSatang(b.total + b.more + w.amount)}</dd></div></dl>
  ${w.over ? `<p class="cn-small">${icon('info')} ${T('ลูกค้าอยากต่อเกินวันฟรีอีก {days} ถึง {day} {time} น. ส่วนนี้ไม่ต้องตอบ ลูกค้าจองเองหลังร้านยืนยัน', { days: daysText(w.over.days), day: dShort(w.over.to), time: w.over.drop })}</p>` : ''}
  <p class="cn-muted cn-small">${T('ไม่คิดค่าคอมมิชชันจากวันที่ต่อ · รถยังไม่ถูกกันไว้จนกว่าจะยืนยัน · ถ้าไม่ตอบก่อน {day} {time} น. คำขอหมดอายุ', { day: dShort(b.to), time: b.drop })}</p>
  <div class="cn-pbk__acts">${C.btn(T('ยืนยันเช่าต่อ'), { variant: 'primary', icon: 'check', attrs: 'data-extend="yes"' })}${C.btn(T('ไม่รับ·extend'), { variant: 'ghost', attrs: 'data-extend="no"' })}</div></section>`; };

function cannotSupply(b, anchor, done) {
  modal({ title: T('จัดรถให้การจองนี้ไม่ได้'), sub: `${guestName(b)} · ${dShort(b.from)} – ${dShort(b.to)}`, anchor,
    body: C.raw(`<form class="cn-form" novalidate><ul class="cn-checks"><li>${icon('info')}<span>${T('ลูกค้าได้รับแจ้งทันที และเลือกย้ายไปร้านอื่นหรือยกเลิกได้เอง')}</span></li>
        <li>${icon('alert')}<span>${T('นับเป็นการยกเลิกของร้าน ไม่ว่าลูกค้าเลือกทางไหน')}</span></li><li>${icon('refresh')}<span>${T('ถอนได้ตราบที่ลูกค้ายังไม่เลือกและยังไม่ถึงเวลารับรถ')}</span></li></ul>
      ${C.field(T('เหตุผล (ลูกค้าเห็น)'), `<textarea class="gk-input" name="reason" rows="3" minlength="5" maxlength="300" required placeholder="${esc(T('เช่น รถเสีย ซ่อมไม่ทันวันรับ'))}"></textarea>`, T('อย่างน้อย 5 ตัวอักษร เบอร์โทรและช่องทางติดต่อจะถูกซ่อน'))}
      <p class="cn-bad" data-err role="alert" hidden></p></form>`),
    foot: C.raw(C.btn(T('แจ้งลูกค้า'), { variant: 'primary', icon: 'check', attrs: 'data-go' })),
    onMount: (root, close) => {
      const f = root.querySelector('form'), go = root.querySelector('[data-go]'), err = root.querySelector('[data-err]');
      const say = (m) => { err.textContent = m; err.hidden = !m; };
      const send = async () => {
        const reason = f.elements.reason.value.trim();
        if (reason.length < 5) { say(T('ใส่เหตุผลอย่างน้อย 5 ตัวอักษร')); f.elements.reason.focus(); return; }
        if (go.disabled) return;
        say(''); go.disabled = true;
        try { await store.cannotSupply(b.id, reason); } catch (e) { go.disabled = false; if (!quiet(e)) say(e.code === 'wrong_status' ? T('สถานะของการจองเปลี่ยนไปแล้ว โหลดหน้าใหม่') : e.code === 'owner_only' ? T('เฉพาะเจ้าของหรือผู้จัดการร้าน') : errorText(e) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง')); return; }
        close(); toast(T('แจ้งลูกค้าแล้ว รอลูกค้าเลือก'), { icon: 'check' }); done();
      };
      go.addEventListener('click', send); f.addEventListener('submit', (e) => { e.preventDefault(); send(); });
    } });
}

const subOf = (b) => `${esc(guestName(b))} · ${dShort(b.from)} – ${dShort(b.to)} · ${daysText(b.days)}`;   // under the heading

/** rate: the shop's commission rate, for bookings on sample data (the API keeps the amount itself) */
export default function bookingPage({ rate }) {
  const commission = (b) => b.commission ?? Math.round(b.total * rate());

  return {
    head: (s, app, route) => {
      const b = current(route);
      return { eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: b ? T('การจอง {id}', { id: b.id }) : T('การจอง'),
        sub: b ? subOf(b) : '',
        actions: `<a class="gk-btn" href="#/bookings">${icon('chevL')}<span>${T('การจองทั้งหมด')}</span></a>` };
    },

    body: (s, app, route) => {
      const b = current(route), id = route?.params?.id || '';
      if (!b) {
        return store.remote && (!tried.has(id) || tried.get(id) === 'asking')
          ? `<p class="cn-busy">${icon('clock')}<span>${T('กำลังโหลดการจอง {id}', { id: esc(id) })}</span></p>`
          : tried.get(id) === 'lost' ? C.empty('alert', T('โหลดการจองนี้ไม่ได้'), T('ตรวจการเชื่อมต่อแล้วลองอีกครั้ง'), C.btn(T('ลองอีกครั้ง'), { variant: 'primary', attrs: 'data-again' }))
          : tried.get(id)?.shopId ? C.empty('store', T('การจองนี้เป็นของร้าน {shop}', { shop: esc(tried.get(id).nameTh) }), T('ตอนนี้คุณกำลังดูร้าน {shop}', { shop: esc(store.me().shops[0].nameTh) }), C.btn(T('เปลี่ยนไปร้าน {shop}', { shop: esc(tried.get(id).nameTh) }), { variant: 'primary', attrs: 'data-toshop' }))
          : C.empty('search', T('ไม่พบการจองนี้ในร้านของคุณ'), T('หมายเลขการจองอาจพิมพ์ผิด หรือเป็นการจองของร้านอื่น'), `<a class="gk-btn gk-btn--primary" href="#/overview">${T('กลับภาพรวมร้าน')}</a>`);
      }
      const shop = store.shop(b.shopId), g = b.guest || {};
      const [label, tone] = STATUS[b.status] || [b.status, 'plain'];
      const from = new Date(pickTime(b).getTime() + SETTINGS['booking.no_show_hours'] * 36e5), late = b.status === 'confirmed' && from <= new Date();   // when a no-show may be recorded (0093)
      const cant = b.status === 'confirmed' && !!overbookingOf(b)?.cannotSupply, lead = ['owner', 'manager'].includes(store.me()?.shops?.[0]?.role);   // as partner.js mayEdit
      const cut = commission(b) + addedCut(b);
      return `
      <div class="cn-pbk__status" data-rise>${C.tag(label, tone)}<span>${esc(when(b) || (b.status === 'cancelled' && b.cancelledAt ? `${cancelledLine(b, dTime(b.cancelledAt), BRAND)}${b.movedTo ? ` · ${T('ลูกค้าย้ายไปร้านอื่น')}` : ''}` : ''))}</span>
        ${b.createdAt ? `<small class="cn-muted">${T('จองเมื่อ {time}', { time: dTime(b.createdAt) })}</small>` : ''}</div>
      <div class="cn-book cn-book--trip">
        <div class="cn-book__main">
          ${cant ? `<section class="gk-card cn-pbk__hand" data-cant><h2 class="cn-h3">${T('แจ้งลูกค้าแล้วว่าจัดรถให้ไม่ได้')}</h2>
            <p>${T('รอลูกค้าย้ายไปร้านอื่นหรือยกเลิก ถ้าไม่เลือกก่อนเวลารับรถ {time} ระบบจะยกเลิกให้และนับเป็นการยกเลิกของร้าน', { time: `${dShort(b.from)} ${b.pick}` })}</p>
            <p class="cn-muted">${T('เหตุผลที่แจ้ง: {reason}', { reason: esc(b.supplyReason) })}</p>
            <div class="cn-pbk__acts">${lead ? C.btn(T('จัดรถให้ได้แล้ว'), { variant: 'primary', icon: 'check', attrs: 'data-supplied' }) : `<p class="cn-muted">${T('เฉพาะเจ้าของหรือผู้จัดการร้านถอนได้')}</p>`}</div></section>` : ''}
          ${b.status === 'riding' && b.ext?.waiting ? extAsk(b) : ''}
          ${!cant && (b.status === 'confirmed' || b.status === 'riding') ? `<section class="gk-card cn-pbk__hand">
            <h2 class="cn-h3">${b.status === 'confirmed' ? T('ส่งมอบรถ') : T('รับรถคืน')}</h2>
            ${store.remote ? `<p class="cn-muted cn-small">${b.status === 'confirmed' ? T('กรอกตอนลูกค้ามารับ ลูกค้าเห็นสรุปในอีเมล') : T('กรอกตอนลูกค้านำรถมาคืน ลูกค้าได้สรุปค่าใช้จ่ายและมัดจำที่คืนทางอีเมล')}</p>` : ''}
            ${b.status === 'confirmed' ? `
            <ul class="cn-checks">
              <li>${icon('card')}<span>${T('ดูบัตรประชาชนหรือพาสปอร์ต และใบขับขี่ตัวจริง ชื่อตรงกับ <b>{name}</b>', { name: esc(guestName(b)) })}${g.rider ? ` ${T('({name} จองให้)', { name: esc(bookerName(b)) })}` : ''}</span></li>
              ${g.licence === 'none' ? `<li class="is-warn">${icon('alert')}<span>${T('ลูกค้าแจ้งตอนจองว่าไม่มีใบขับขี่ ตรวจให้แน่ใจก่อนส่งมอบรถ')}</span></li>` : ''}
              <li>${icon('wallet')}<span>${!b.deposit ? [b.payAtShop ? T('เก็บค่าเช่า <b>{rent}</b>', { rent: bahtSum(b.payAtShop) }) : '', PAY[LANG].noneShop].filter(Boolean).join(' · ') : b.payAtShop ? T('เก็บค่าเช่า <b>{rent}</b> และมัดจำ <b>{deposit}</b>', { rent: bahtSum(b.payAtShop), deposit: bahtSum(b.deposit) }) : T('เก็บมัดจำ <b>{deposit}</b>', { deposit: bahtSum(b.deposit) })}</span></li>
              ${store.remote ? '' : `<li>${icon('image')}<span>${T('ถ่ายรูปสภาพรถรอบคันร่วมกับลูกค้าก่อนออกจากร้าน')}</span></li>`}
            </ul>
            <form class="cn-pbk__pin" novalidate>
              ${C.field(T('PIN ที่ลูกค้าแจ้ง'), C.input({ a: 'name="pin" inputmode="numeric" autocomplete="off" pattern="[0-9]{4,8}" maxlength="8" placeholder="0000" aria-describedby="cn-pinhint"' }))}
              ${C.btn(T('ตรวจ PIN'), { icon: 'key', type: 'submit' })}
              <small id="cn-pinhint" class="cn-muted">${T('PIN 4 หลักอยู่ในอีเมลยืนยันการจองของลูกค้า ถ้าลูกค้าไม่มี PIN ให้ตรวจบัตรแทน')}</small>
              <p class="cn-pbk__pinsay" role="status" aria-live="polite"></p>
            </form>
            ${store.remote ? `<div class="cn-hand" data-hand><p class="cn-busy">${icon('clock')}<span>${T('กำลังโหลด…')}</span></p></div>` : ''}
            <div class="cn-pbk__acts">
              ${C.btn(store.remote ? T('บันทึกและส่งมอบรถ') : T('ส่งมอบรถแล้ว'), { variant: 'primary', icon: 'check', attrs: 'data-step="pickup"' })}
              ${late ? C.btn(T('ลูกค้าไม่มารับรถ'), { variant: 'ghost', attrs: 'data-step="no-show"' }) : ''}
              ${store.remote && lead && pickTime(b) > new Date() ? C.btn(T('จัดรถให้ไม่ได้'), { variant: 'ghost', attrs: 'data-cannot aria-haspopup="dialog"' }) : ''}
            </div>
            ${!late && pickTime(b) <= new Date() ? `<p class="cn-muted cn-small">${T('กดไม่มารับรถได้ตั้งแต่ {time} น.', { time: dTime(from) })}</p>` : ''}` : `
            <ul class="cn-checks">
              <li>${icon('image')}<span>${T('ตรวจสภาพรถเทียบกับรูปตอนส่งมอบ น้ำมัน และอุปกรณ์ที่ให้ไป')}</span></li>
              ${b.deposit ? `<li>${icon('wallet')}<span>${T('คืนมัดจำ <b>{deposit}</b> ถ้ารถไม่มีความเสียหาย', { deposit: bahtSum(b.deposit) })}</span></li>` : ''}
            </ul>
            ${store.remote ? `<div class="cn-hand" data-hand><p class="cn-busy">${icon('clock')}<span>${T('กำลังโหลด…')}</span></p></div>` : ''}
            <p class="cn-warnline" data-opens hidden></p>
            <div class="cn-pbk__acts">${C.btn(store.remote ? T('บันทึกรับรถคืน') : T('รับรถคืนแล้ว'), { variant: 'primary', icon: 'check', attrs: 'data-step="return"' })}</div>`}
          </section>` : ''}

          ${store.remote && b.status === 'done' ? `<section class="gk-card cn-pbk__record" hidden><h2 class="cn-h3">${T('บันทึกส่งมอบและรับคืน')}</h2><div class="cn-hand" data-hand></div></section>` : ''}

          <section class="gk-card">
            <h2 class="cn-h3">${T('ลูกค้า')}</h2>
            <dl class="cn-kv">
              ${g.rider ? `<div><dt>${T('ผู้ขับขี่ (มารับรถ)')}</dt><dd><b>${esc(guestName(b))}</b></dd></div><div><dt>${T('จองโดย')}</dt><dd>${esc(bookerName(b))}</dd></div>`
                : `<div><dt>${T('ชื่อ·full')}</dt><dd><b>${esc(guestName(b))}</b></dd></div>`}
              ${g.hidden ? `<div><dt>${T('ติดต่อ')}</dt><dd class="cn-muted">${g.hiddenWhy === 'status' ? T('ซ่อนแล้ว การจองนี้ถูกยกเลิกหรือลูกค้าไม่มารับรถ') : T('ซ่อนแล้ว การจองจบเกิน 7 วัน')}</dd></div>` : `<div><dt>${T('โทรศัพท์')}</dt><dd>${g.phone ? `<a href="tel:${esc(g.phone)}">${esc(g.phone)}</a>` : '—'}</dd></div>
              <div><dt>${T('อีเมล')}</dt><dd>${g.email ? `<a href="mailto:${esc(g.email)}">${esc(g.email)}</a>` : '—'}</dd></div>`}
              <div><dt>${T('ใบขับขี่')}</dt><dd>${g.licence === 'none' ? `<b class="cn-pbk__warn">${LICENCE.none}</b>` : esc(LICENCE[g.licence] || g.licence || '—')}${g.country ? ` · ${esc(g.country)}` : ''}</dd></div>
            </dl>
            <div class="cn-pbk__acts">
              ${g.phone ? `<a class="gk-btn" href="tel:${esc(g.phone)}">${icon('phone')}<span>${T('โทรหาลูกค้า')}</span></a>` : ''}
              <a class="gk-btn" href="#/inbox?b=${esc(b.id)}">${icon('chat')}<span>${T('ข้อความ')}</span></a>
            </div>
          </section>

          <section class="gk-card">
            <h2 class="cn-h3">${T('วันและรถ')}</h2>
            <div class="cn-bsum__dates"><div><small>${T('รับรถ')}</small><b>${dLong(b.from)}</b><span>${T('{time} น.', { time: b.pick })} · ${b.stay ? T('ส่งที่ {place}', { place: esc(b.stay) }) : T('ที่ร้าน')}</span></div>
              <div><small>${T('คืนรถ')}</small><b>${dLong(b.to)}</b><span>${T('{time} น.', { time: b.drop })} · ${daysText(b.days)}</span>${b.ext?.was ? `<small class="cn-muted">${T('เดิม {day} {time} น. · เช่าต่อ {days}', { day: dShort(b.ext.was[0]), time: esc(b.ext.was[1]), days: daysText(b.ext.usedDays) })}</small>` : ''}</div></div>
            ${b.status === 'confirmed' && b.freeCancelUntil ? `<p class="cn-muted cn-small" data-freeuntil>${new Date(b.freeCancelUntil) >= new Date() ? T('ลูกค้ายกเลิกฟรีได้ถึง {time} น.', { time: dTime(b.freeCancelUntil) }) : T('เลยเวลายกเลิกฟรีของลูกค้าแล้ว ({time} น.)', { time: dTime(b.freeCancelUntil) })}</p>` : ''}
            ${b.stay && b.arrival ? `<p class="cn-muted cn-small">${icon('plane')} ${T('ลูกค้ามาถึงโดย {what}', { what: esc(b.arrival) })}</p>` : ''}
            ${partsCard(b)}
            <h3 class="cn-h4">${T('รถ')}</h3>
            <div class="cn-blines">${b.lines.map((l) => { const m = MODELS[l.model]; return `<div class="cn-bline cn-bline--lg"><img src="${modelPhoto(m, shop)}" alt=""><span><b>${l.qty} × ${esc(m?.name ?? l.model)}</b><small>${m ? esc(specLine(m)) : ''}</small>${planWord(l.plan) ? `<small>${esc(planWord(l.plan))}</small>` : ''}</span><b>${bahtSum(l.total)}</b></div>`; }).join('')}</div>
            ${b.addons.length ? `<h3 class="cn-h4">${T('บริการเสริม')}</h3><ul class="cn-plain">${b.addons.map((a) => `<li>${icon('check')}<span>${esc(a.label)}</span><b>${a.total ? bahtSum(a.total) : T('ฟรี')}</b></li>`).join('')}</ul>` : ''}
            ${b.note ? `<h3 class="cn-h4">${T('คำขอพิเศษ')}</h3><p class="cn-p">${esc(b.note)}</p>` : ''}
          </section>
          ${b.taxInvoice ? /* never for its staff: the server leaves it out (0082) */ `<section class="gk-card cn-txcard">
            <div class="cn-rowhead"><h2 class="cn-h3">${T('ใบกำกับภาษี')}</h2>${taxTag(b.taxInvoice)}</div>
            <p class="cn-muted">${b.taxInvoice.docNo ? T('เลขที่ {no} · {date}', { no: esc(b.taxInvoice.docNo), date: dShort(b.taxInvoice.issuedOn) }) : T('ขอเมื่อ {date}', { date: dShort(b.taxInvoice.requestedAt) })}</p>
            ${C.btn(b.taxInvoice.state === 'todo' ? T('ออกเอกสาร') : T('ดูคำขอ'), { variant: b.taxInvoice.state === 'todo' ? 'primary' : '', icon: 'file', attrs: 'data-taxrequest aria-haspopup="dialog"' })}
          </section>` : ''}
        </div>

        <aside class="cn-book__side">
          <div class="gk-card cn-money">
            <b class="cn-bsum__title">${b.status === 'cancelled' ? T('เงิน') : T('เงินที่ต้องเก็บ')}</b>
            ${b.status === 'cancelled' ? `<dl class="cn-money__when"><div><dt>${T('ยอดการจองเดิม')}</dt><dd>${bahtSum(b.total)}</dd></div><div><dt>${T('ค่ายกเลิก')}</dt><dd>${b.fee ? bahtSum(b.fee) : T('ไม่มี')}</dd></div></dl>`
              : `<div class="cn-money__total"><span><b>${T('ยอดการจอง')}</b><small>${daysText(b.bookedDays ?? b.days)} · ${bikesText(b.bikes || b.lines.reduce((n, l) => n + l.qty, 0))}</small></span><b>${bahtSum(b.total)}</b></div>
            <dl class="cn-money__when">
              ${b.payNow ? `<div><dt>${T('ลูกค้าชำระแล้วตอนจอง')}</dt><dd>${bahtSum(b.payNow)}</dd></div>` : ''}
              ${b.customerPaid ? `<div><dt>${T('ค่าจอง (ลูกค้าจ่ายให้ {brand})', { brand: BRAND })}</dt><dd>${T('จ่ายแล้ว')}</dd></div>` : ''}
              <div class="is-total"><dt>${T('เก็บที่ร้านตอนรับรถ')}</dt><dd>${bahtSum(b.payAtShop)}</dd></div>
              ${b.ext?.usedDays ? `<div><dt>${T('ค่าเช่าส่วนต่อ {days}', { days: daysText(b.ext.usedDays) })}</dt><dd>${bahtSatang(b.ext.amount)}</dd></div>` : ''}${b.added?.days ? `<div><dt>${T('วันที่ลูกค้าจองต่อ {days}', { days: daysText(b.added.days) })}</dt><dd>${bahtSatang(b.added.amount)}</dd></div>` : ''}${b.more ? `<div class="is-total"><dt>${T('รวมที่ร้านต้องเก็บ')}</dt><dd>${bahtSatang(b.payAtShop + b.more)}</dd></div>` : ''}
              ${b.deposit ? `<div><dt>${T('มัดจำ (คืนตอนคืนรถ)')}</dt><dd>${bahtSum(b.deposit)}</dd></div>` : ''}
              ${cut ? `<div><dt>${T('ค่าคอมมิชชันแพลตฟอร์ม')}</dt><dd>−${bahtSum(cut)}</dd></div>` : ''}
              <div><dt>${T('ร้านได้รับ')}</dt><dd><b>${bahtSum(b.total + (b.more || 0) - cut)}</b></dd></div>
              ${b.plus ? `<div><dt>${T('ค่าร้านแนะนำพลัส {p}', { p: `${+(b.plus.rate * 100).toFixed(2)}%` })}</dt><dd>${bahtSatang(b.plus.amount + addedPlus(b))}</dd></div>` : ''}
              ${store.vatDeclared() ? `<div><dt>${T('VAT ที่ร้านต้องนำส่ง')}</dt><dd>${bahtSatang(vatDue(b.total + (b.more || 0), cut))}</dd></div>` : ''}
            </dl>
            ${b.plus ? `<p class="cn-muted">${T('ค่าพลัสไม่หักจากยอดนี้ เก็บในใบแจ้งหนี้รายเดือนหลังคืนรถ')}</p>` : ''}
            ${b.payNow && !payoutsOpen() ? '' : `<p class="cn-muted">${b.payNow ? T('ยอดที่ลูกค้าชำระแล้วโอนให้ร้านในรอบจ่ายวันจันทร์ หักค่าคอมมิชชันแล้ว') : cut ? T('ร้านเก็บเงินเต็มจำนวนที่ร้าน แล้วเราเรียกเก็บค่าคอมมิชชันปลายเดือน') : T('ร้านเก็บค่าเช่าเต็มจำนวนที่ร้าน ไม่มีค่าคอมมิชชัน')}</p>`}`}
          </div>
        </aside>
      </div>`;
    },

    mount(el, s, app, route) {
      const b = current(route), id = route?.params?.id || '';
      if (!b) {
        if (store.remote && !tried.has(id)) {
          tried.set(id, 'asking');
          store.shopBooking(id).then(() => 'none', (e) => (lost(e) ? 'lost' : store.otherShopOf(id).then((x) => x || 'none', () => 'lost')))
            .then((x) => { tried.set(id, x); app.refresh({ swap: true }); });
        }
        el.querySelector('[data-again]')?.addEventListener('click', () => { tried.delete(id); app.refresh({ swap: true }); });
        el.querySelector('[data-toshop]')?.addEventListener('click', (e) => switchShop(tried.get(id), { anchor: e.currentTarget, to: location.hash }));
        return;
      }
      if (b.partOf) { app.go(`bookings/${b.partOf.id}`); return; }   // a part of a rental: its first booking has all of it (0100)
      /* opened straight from an email, the breadcrumb is drawn before the shop's bookings have loaded */
      const crumb = document.querySelector('.gk-crumbs > b:last-child');
      if (crumb) crumb.textContent = T('การจอง {id}', { id: b.id });
      /* the line under the heading has the days, and the shell draws it only when the page is opened: kept with the booking here */
      const text = document.querySelector('.page > .gk-phead .gk-phead__text'), h1 = text?.querySelector('h1');
      if (h1) {
        const now = T('การจอง {id}', { id: b.id }); if (h1.dataset.text !== now) { document.title = document.title.replace(h1.dataset.text, () => now); h1.dataset.text = now; h1.textContent = now; }
        (text.querySelector(':scope > p') || text.appendChild(document.createElement('p'))).innerHTML = subOf(b);   // none yet: the page was opened before the booking was known
      }
      const redraw = () => app.refresh({ swap: true });
      el.querySelector('[data-taxrequest]')?.addEventListener('click', (e) => openTaxRequest(b.taxInvoice.id, { anchor: e.currentTarget,
        onChange: () => store.shopBooking(b.id).catch(() => null).finally(() => { redraw(); store.syncOverview().then(() => app.refreshCounts?.()); }) }));
      const handBox = el.querySelector('[data-hand]');
      const hand = handBox ? mountHandover(handBox, b) : null;
      /* back before its time: the days that are for others to book the moment this is pressed (0114) */
      if (hand && b.status === 'riding') hand.ready.then((d) => { const p = el.querySelector('[data-opens]'); if (p && d?.opens?.length) { p.innerHTML = `${icon('alert')}<span>${T('กดแล้ว {days} เปิดให้คนอื่นจองทันที ตรวจว่ารถกลับมาครบแล้วก่อนกด', { days: esc(spans(d.opens)) })}</span>`; p.hidden = false; } });
      if (hand && b.status === 'done') hand.ready.then((d) => { if (d?.handover || d?.teamReturn) handBox.closest('section').hidden = false; });
      const form = el.querySelector('.cn-pbk__pin'), say = el.querySelector('.cn-pbk__pinsay');
      const pinOf = () => form?.elements.pin.value.trim() || '';
      const bad = () => { M.shake(form.elements.pin); form.elements.pin.focus(); };

      form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const pin = pinOf();
        if (!/^\d{4,8}$/.test(pin)) { say.className = 'cn-pbk__pinsay is-bad'; say.textContent = T('PIN เป็นตัวเลข 4–8 หลัก'); bad(); return; }
        let v;
        try { v = await store.checkPin(b.id, pin); } catch (err) {
          if (err.code !== 'pin_locked') { toast(T('ตรวจ PIN ไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); return; }
          v = { ok: false, locked: err.body?.retryAt };
        }
        say.className = `cn-pbk__pinsay ${v.ok ? 'is-good' : 'is-bad'}`;
        say.innerHTML = v.ok ? `${icon('check')} ${T('PIN ถูกต้อง ส่งมอบรถได้')}` : `${icon('alert')} ${pinWrong(v.locked ? { code: 'pin_locked', body: { retryAt: v.locked } } : { body: v })}`;
        if (!v.ok) bad();
      });

      el.querySelectorAll('[data-extend]').forEach((btn) => btn.addEventListener('click', async () => {
        const yes = btn.dataset.extend === 'yes', w = b.ext.waiting, both = [...el.querySelectorAll('[data-extend]')];
        if (!(await confirm(yes ? { title: T('ให้ลูกค้าเช่าต่อ?'), anchor: btn, ok: T('ยืนยันเช่าต่อ'), cancel: T('ยังก่อน'), body: T('คืนรถ {day} {time} น. เก็บที่ร้านเพิ่ม {amount} วันคืนรถเปลี่ยนทันที', { day: dShort(w.to), time: w.drop, amount: bahtSatang(w.amount) }) }
          : { title: T('ไม่ให้เช่าต่อ?'), anchor: btn, danger: true, ok: T('ไม่รับ·extend'), cancel: T('ยังก่อน'), body: T('ลูกค้าได้รับแจ้งทันที และต้องคืนรถ {day} {time} น. เหมือนเดิม', { day: dShort(b.to), time: b.drop }) }))) return;
        both.forEach((x) => { x.disabled = true; });
        try { await store.answerExtend(b.id, w.id, yes); toast(yes ? T('ยืนยันแล้ว วันคืนรถใหม่ {day} {time} น.', { day: dShort(w.to), time: w.drop }) : T('แจ้งลูกค้าแล้วว่าไม่รับคำขอเช่าต่อ'), { icon: 'check' }); }
        catch (e) { if (!quiet(e)) toast(e.code === 'shop_closed' || e.code === 'outside_hours' ? T('ร้านปิดในเวลาที่ลูกค้าขอคืนรถ แก้เวลาเปิดร้านก่อน หรือไม่รับคำขอ') : errorText(e) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); await store.shopBooking(b.id).catch(() => null); }
        redraw(); app.refreshCounts?.();
      }));
      el.querySelector('[data-cannot]')?.addEventListener('click', (e) => cannotSupply(b, e.currentTarget, () => { redraw(); app.refreshCounts?.(); }));
      el.querySelector('[data-supplied]')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        if (!(await confirm({ title: T('จัดรถให้ได้แล้ว?'), anchor: btn, ok: T('จัดรถให้ได้แล้ว'), cancel: T('ยังก่อน'), body: T('การจองเป็นไปตามเดิม และลูกค้าได้รับแจ้งทันที') }))) return;
        btn.disabled = true;
        try { await settleOverbooking(b.id, 'replaced'); toast(T('บันทึกแล้ว การจองยังเป็นของลูกค้าตามเดิม'), { icon: 'check' }); }
        catch (err) { if (!quiet(err)) toast(err.code === 'not_overbooked' ? T('ลูกค้าเลือกไปแล้ว การจองนี้จบแล้ว') : errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); await store.shopBooking(b.id).catch(() => null); }
        redraw(); app.refreshCounts?.();
      });

      el.querySelectorAll('[data-step]').forEach((btn) => btn.addEventListener('click', async () => {
        const step = btn.dataset.step, pin = step === 'pickup' ? pinOf() : '';
        if (step === 'pickup' && pin && !/^\d{4,8}$/.test(pin)) { bad(); return; }
        /* the hand-over or return record goes with the step; false = something is missing (already shown) */
        const record = step !== 'no-show' && hand ? hand.collect() : null;
        if (record === false) return;
        if (step === 'pickup' && !pin && !(await confirm({ title: T('ส่งมอบรถโดยไม่ตรวจ PIN?'), anchor: btn, ok: T('ตรวจบัตรแล้ว ส่งมอบรถ'), cancel: T('กลับไปใส่ PIN'),
          body: T('ตรวจบัตรประชาชนหรือพาสปอร์ตแล้วว่าเป็น {name} ตัวจริง', { name: guestName(b) }) }))) return;
        if (step === 'no-show' && !(await confirm({ title: T('ลูกค้าไม่มารับรถ?'), anchor: btn, danger: true, ok: T('บันทึกว่าไม่มารับรถ'), cancel: T('ยังก่อน'),
          body: T('รถของการจองนี้จะกลับมาว่างในปฏิทินทันที ร้านแก้กลับเองไม่ได้ ควรโทรหาลูกค้าก่อน') }))) return;
        if (step === 'pickup' && pin && !store.remote && !(await store.checkPin(b.id, pin)).ok) { toast(T('PIN ไม่ตรงกับการจองนี้'), { warn: true }); bad(); return; }
        btn.disabled = true;
        try { await store.shopStep(b.id, step, pin || undefined, record || undefined); } catch (err) {
          /* no answer: it may be recorded already, so the booking is asked for before anything is said */
          const e = !store.remote || !lost(err) ? err : await askAgain(b.id, (x) => x.status === { pickup: 'riding', return: 'done', 'no-show': 'noshow' }[step], store.shopBooking).then(({ now, done }) => (done ? null : now ? err : { unsure: true }));
          if (e?.unsure) {
            keepAsking(b.id, (now) => {
              /* the server never had it: the form stays as it was filled in, to be sent again */
              if (now && now.status === b.status && btn.isConnected) { btn.disabled = false; toast(T('ยังไม่ได้บันทึก ข้อมูลที่กรอกยังอยู่ กดอีกครั้งได้เลย'), { warn: true }); return; }
              if (now && now.status !== b.status) toast(T('บันทึกแล้ว'), { icon: 'check' });
              redraw(); app.refreshCounts?.();
            }, store.shopBooking);
            return;
          }
          if (!e) { toast(T('บันทึกแล้ว'), { icon: 'check' }); redraw(); app.refreshCounts?.(); return; }
          btn.disabled = false;
          const handErr = handSay(e);
          toast(e.code === 'wrong_pin' || e.code === 'pin_locked' ? pinWrong(e) : e.code === 'pickup_time_not_reached' ? (e.body?.from ? T('กดไม่มารับรถได้ตั้งแต่ {time} น.', { time: dTime(e.body.from) }) : T('ยังไม่ถึงเวลารับรถ')) : handErr || errorText(e) || T('บันทึกไม่สำเร็จ'), { warn: true });
          if (e.code === 'photos_missing') hand?.missing(e.body?.missing);
          if (e.code === 'wrong_pin' || e.code === 'pin_locked') bad(); else if (e.code === 'wrong_status') redraw();
          return;
        }
        toast({ pickup: record ? T('บันทึกการส่งมอบรถแล้ว ส่งสรุปให้ลูกค้าทางอีเมลแล้ว') : T('บันทึกการส่งมอบรถแล้ว'), return: record ? T('บันทึกการคืนรถแล้ว ส่งสรุปให้ลูกค้าทางอีเมลแล้ว') : T('บันทึกการคืนรถแล้ว'), 'no-show': T('บันทึกว่าลูกค้าไม่มารับรถ รถกลับมาว่างแล้ว') }[step], { icon: 'check' });
        redraw(); app.refreshCounts?.();
      }));
    },
  };
}
