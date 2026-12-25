/* เช่าต่อ: more days while the traveller has the bikes (0099, server/routes/extensions.js). On the booking's page: the button, the
   request the shop has not answered, or how the last one ended; and the dialog that asks. What it would cost and how far it
   can go are the server's answers, never worked out here. b.ext: remote.js extOf. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { MODELS, addDays, iso } from '../../data/catalog.js';
import { errorText } from '../../error-words.js';
import { T } from '../../i18n.js';
import { store } from '../../store.js';
import { TIMES, baht, bahtExact, closedText, dShort, daysText, esc, icon } from '../../ui.js';

const over = (b) => new Date(`${b.to}T${b.drop}:00+07:00`) <= new Date();
const ENDED = { declined: () => T('ร้านไม่รับคำขอเช่าต่อ วันคืนรถเหมือนเดิม'), sold_out: () => T('รถไม่ว่างในวันที่ขอเช่าต่อ วันคืนรถเหมือนเดิม ลองขอจำนวนวันน้อยลงได้'), expired: () => T('ร้านไม่ได้ตอบคำขอเช่าต่อก่อนเวลาคืนรถ วันคืนรถเหมือนเดิม') };

/** for the card "จัดการการจอง" while the bikes are out */
export const extendBox = (b) => {
  if (!store.remote || b.status !== 'riding' || !b.ext) return '';
  const { waiting: w, last, freeLeft, usedDays } = b.ext;
  if (w) return `<section class="cn-datewait" data-extwait><b>${T('รอร้านยืนยันเช่าต่อ')}</b>
    <dl><div><dt>${T('ขอคืนรถ')}</dt><dd>${dShort(w.to)} ${w.drop} (+${daysText(w.days)})</dd></div><div><dt>${T('จ่ายที่ร้านเพิ่ม')}</dt><dd>${bahtExact(w.amount)}</dd></div><div><dt>${T('ค่าจองเพิ่ม')}</dt><dd>${baht(0)}</dd></div></dl>
    <p class="cn-small">${icon('clock')} ${T('ตอนนี้ยังต้องคืนรถ {day} {time} น. เหมือนเดิม ถ้าร้านไม่ตอบก่อนเวลานี้ คำขอหมดอายุ ระหว่างรอรถยังไม่ถูกกันไว้ให้', { day: dShort(b.to), time: b.drop })}</p>
    ${C.btn(T('ถอนคำขอ'), { variant: 'ghost', block: true, attrs: 'data-act="dropextend"' })}</section>`;
  const none = freeLeft < 1, say = usedDays ? T('ใช้วันต่อฟรีครบ {n} วันแล้ว ถ้าอยากเช่าต่ออีก จองใหม่ได้', { n: Number(usedDays) }) : T('การจองนี้ไม่มีวันต่อฟรี ถ้าอยากเช่าต่อ จองใหม่ได้');
  return `${last && ENDED[last.status] ? `<p class="cn-warnline" data-extlast>${icon('info')}<span>${ENDED[last.status]()}</span></p>` : ''}
    ${b.extendOpen && !over(b) ? `${C.btn(T('ขอเช่าต่อ'), { icon: 'calendar', variant: 'primary', block: true, attrs: `data-act="extend" aria-haspopup="dialog" ${none ? 'disabled aria-describedby="cn-noextend"' : ''}` })}
    ${none ? `<p class="cn-muted cn-small cn-manage__why" id="cn-noextend">${say}</p>` : ''}` : ''}`;
};

/** the dialog: a day and a time, and what it would be, before it is sent */
export async function askExtend(b, shop, anchor, done) {
  let far;
  anchor.disabled = true;
  try { far = await store.extendLook(b.id); } catch (e) { toast(errorText(e) || T('โหลดไม่ได้ ลองใหม่อีกครั้ง'), { warn: true }); await store.refreshBooking(b.id).catch(() => {}); done(); return; } finally { anchor.disabled = false; }
  const max = Number(far.maxDays), next = { to: iso(addDays(b.to, Math.min(1, max))), drop: b.drop };
  const dayOf = (n) => iso(addDays(b.to, n)), clocks = [...new Set([...TIMES, b.drop])].sort();
  const later = (n) => n > 0 || clocks.some((x) => x > b.drop);
  modal({
    title: T('ขอเช่าต่อ'), sub: `${shop.name} · ${b.lines.map((l) => `${l.qty} × ${MODELS[l.model]?.name ?? l.modelName}`).join(', ')}`, anchor,
    body: C.raw(`<div class="cn-redate cn-extend">
      <p><b>${T('วันต่อฟรีเหลือ {n} วัน', { n: Number(far.freeLeft) })}</b> <span class="cn-muted">${T('ไม่เสียค่าจองเพิ่ม จ่ายค่าเช่าส่วนต่อที่ร้าน')}</span></p>
      ${max < far.freeLeft ? `<p class="cn-warnline">${icon('info')}<span>${max ? T('ต่อได้สูงสุด {n} วัน หลังจากนั้นรถไม่ว่าง', { n: Number(max) }) : T('รถไม่ว่างแล้วตั้งแต่วันคืนรถ จึงต่อไม่ได้')}</span></p>` : ''}
      ${far.bikes > 1 ? `<p class="cn-muted cn-small">${T('ต่อได้พร้อมกันทั้ง {n} คันในการจองนี้ ถ้าอยากต่อแค่บางคัน ให้จองใหม่', { n: Number(far.bikes) })}</p>` : ''}
      <div class="cn-times"><label class="gk-field cn-times__col"><span>${T('วันคืนรถใหม่')}</span><select class="gk-input" data-to>${Array.from({ length: far.freeLeft + 1 }, (_, n) => (later(n) ? `<option value="${dayOf(n)}"${n > max || !max ? ' disabled' : ''}${dayOf(n) === next.to ? ' selected' : ''}>${dShort(dayOf(n))}${n > max || !max ? ` · ${T('ไม่ว่าง')}` : ''}</option>` : '')).join('')}</select></label>
        <label class="gk-field cn-times__col"><span>${T('เวลาคืนรถ')}</span><select class="gk-input" data-drop>${clocks.map((x) => `<option${x === next.drop ? ' selected' : ''}>${x}</option>`).join('')}</select></label></div>
      <div class="cn-redate__sum" aria-live="polite"></div></div>`),
    foot: C.raw(`${C.btn(T('ยกเลิก'), { attrs: 'data-close' })}${C.btn(T('ส่งคำขอให้ร้าน'), { variant: 'primary', attrs: 'data-ok disabled' })}`),
    onMount: (box, close) => {
      const sum = box.querySelector('.cn-redate__sum'), ok = box.querySelector('[data-ok]');
      let seq = 0, seen = null;
      const warn = (text) => `<p class="cn-warnline">${icon('alert')}<span>${text}</span></p>`;
      const paint = async () => {
        const mine = ++seq; ok.disabled = true;
        if (!max) { sum.innerHTML = ''; return; }
        let v;
        try { v = await store.extendLook(b.id, next); } catch (e) { if (mine === seq) sum.innerHTML = warn(errorText(e) || T('ตรวจวันใหม่ไม่ได้ ลองอีกครั้ง')); return; }
        if (mine !== seq) return;   // another day was chosen while asking
        seen = v;
        const bad = !v.later ? T('เลือกเวลาหลัง {day} {time} น. ซึ่งเป็นกำหนดคืนตอนนี้', { day: dShort(b.to), time: b.drop })
          : v.overFree ? T('ต่อถึงเวลานี้นับเป็น {days} วัน เกินวันต่อฟรีที่เหลือ {n} วัน', { days: Number(v.days), n: Number(v.freeLeft) })
            : v.short ? T('ต่อได้สูงสุด {n} วัน หลังจากนั้นรถไม่ว่าง', { n: Number(v.maxDays) }) : v.closed ? esc(closedText({ ...v.closed, at: 'drop' })) : '';
        if (bad) { sum.innerHTML = warn(bad); return; }
        ok.disabled = !v.open;
        sum.innerHTML = `<p><b>${T('คืนรถ {day} {time} น.', { day: dShort(next.to), time: next.drop })}</b> · ${T('ต่ออีก {days}', { days: daysText(v.days) })}</p>
          <dl class="cn-sums">${v.lines.length > 1 ? v.lines.map((l) => `<div class="is-sub"><dt>${l.kind === 'bike' ? `${Number(l.qty)} × ${esc(l.name)}` : esc(T(l.name))}</dt><dd>${bahtExact(l.amount)}</dd></div>`).join('') : ''}
            <div><dt>${T('ค่าเช่าเพิ่ม จ่ายที่ร้าน')}</dt><dd><b>${bahtExact(v.amount)}</b></dd></div><div><dt>${T('ค่าจองเพิ่ม')}</dt><dd>${baht(0)}</dd></div></dl>
          <p class="cn-muted cn-small">${T('เศษของวันนับเป็น 1 วัน · ร้านต้องยืนยันก่อน วันคืนรถจึงเปลี่ยน ระหว่างรอรถยังไม่ถูกกันไว้ให้')}</p>`;
      };
      box.querySelector('[data-to]').addEventListener('change', (e) => { next.to = e.target.value; paint(); });
      box.querySelector('[data-drop]').addEventListener('change', (e) => { next.drop = e.target.value; paint(); });
      paint();
      ok.addEventListener('click', async () => {
        ok.disabled = true; ok.classList.add('gk-is-busy');
        try { await store.askExtend(b.id, next, seen.terms); close(); toast(T('ส่งคำขอให้ร้านแล้ว ร้านตอบเมื่อไรจะแจ้งทันที'), { icon: 'calendar' }); done(); } catch (e) {
          ok.classList.remove('gk-is-busy'); M.shake(box.querySelector('.cn-extend')); toast(errorText(e) || T('ส่งคำขอไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
          if (['extension_waiting', 'extension_not_riding', 'extension_off', 'extension_too_late'].includes(e.code)) { close(); await store.refreshBooking(b.id).catch(() => {}); done(); return; }
          paint();
        }
      });
    },
  });
}
