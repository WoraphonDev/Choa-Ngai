/* เงื่อนไขการยกเลิก (ข้อ 8 แบบ B): four ready-made terms, one click each, or "กำหนดเอง" with the hours. Only until when
   it is free: late, the traveller loses the booking fee and owes the shop nothing (KickRent spec 3.3, 0093).
   They apply to the plans paid at the shop (ยืดหยุ่น, ยืดหยุ่น + ประกัน) and to new bookings only: a booking keeps the
   terms it was made on (0022_cancel_policy.sql). Works on the API and in the demo (store.cancelPolicy / saveCancelPolicy). */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { store, termsOf } from '../../../store.js';
import { icon } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { quiet } from '../../../remote.js';
import { errorText } from '../../../error-words.js';

const HOURS = [
  { value: '0', title: T('จนถึงเวลารับรถ') }, { value: '12', title: T('{h} ชม.', { h: 12 }) }, { value: '24', title: T('{h} ชม.', { h: 24 }) }, { value: '48', title: T('{h} ชม.', { h: 48 }) },
  { value: '72', title: T('{n} วัน', { n: 3 }) }, { value: '168', title: T('{n} วัน', { n: 7 }) }, { value: '336', title: T('{n} วัน', { n: 14 }) },
];
/* what the traveller sees, as two short sentences: "ยกเลิกฟรีก่อนรับรถ 24 ชม." and what comes after */
const freeWords = (h) => (h === 0 ? T('ยกเลิกฟรีจนถึงเวลารับรถ') : h >= 72 && h % 24 === 0 ? T('ยกเลิกฟรีก่อนรับรถ {n} วัน', { n: h / 24 }) : T('ยกเลิกฟรีก่อนรับรถ {h} ชม.', { h }));
const AFTER = T('หลังจากนั้นไม่คืนค่าจอง ไม่มีค่ายกเลิกอื่น');
const SAY = { owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้านเปลี่ยนเงื่อนไขได้'), custom_needs_terms: T('เลือกชั่วโมงก่อน') };

const PRESETS = [
  { value: 'free', title: T('ยกเลิกฟรีจนถึงเวลารับรถ'), desc: T('ลูกค้าชอบที่สุด ยอดจองมักสูงสุด'), badge: T('จองมากสุด') },
  { value: 'flex24', title: T('ยกเลิกฟรีก่อนรับรถ {h} ชม.', { h: 24 }), desc: T('ร้านมีเวลารับจองใหม่ 1 วัน'), badge: T('แนะนำ') },
  { value: 'mod48', title: T('ยกเลิกฟรีก่อนรับรถ {h} ชม.', { h: 48 }), desc: T('ร้านมีเวลารับจองใหม่ 2 วัน') },
  { value: 'strict7', title: T('ยกเลิกฟรีก่อนรับรถ {n} วัน', { n: 7 }), desc: T('เหมาะกับช่วงเทศกาล') },
  { value: 'custom', title: T('กำหนดเอง'), desc: T('เลือกชั่วโมงเอง') },
];

export default {
  head: () => ({ eyebrow: T('ร้านของคุณ'), title: T('เงื่อนไขการยกเลิก'), sub: T('ลูกค้ายกเลิกฟรีได้ถึงเมื่อไร ใช้กับแพ็กเกจที่จ่ายที่ร้าน') }),
  body: () => `<div class="cn-policy" data-policy><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`,
  mount(el) {
    const box = el.querySelector('[data-policy]');
    let gone = false, preset = null, hours = null;
    const read = () => {
      const policy = preset?.value || 'flex24';
      if (policy !== 'custom') return termsOf({ policy });
      return termsOf({ policy, hours: Number(hours?.value ?? 24) });
    };
    const show = () => {
      const t = read();
      box.querySelector('[data-custom]').hidden = t.policy !== 'custom';
      box.querySelector('[data-preview]').innerHTML = `<small>${T('ลูกค้าเห็นในหน้าร้านและหน้าจองว่า')}</small>
        <b>${icon('check')} ${freeWords(t.hours)}</b><span>${AFTER}</span>`;
    };
    const draw = (cur) => {
      const custom = cur.policy === 'custom';
      box.innerHTML = `<div class="cn-policy__cols">
        ${C.card({ title: T('เลือกเงื่อนไข'), sub: T('มีผลกับการจองใหม่เท่านั้น การจองเดิมใช้เงื่อนไขตอนที่ลูกค้าจอง'), body: `
          <div data-presets></div>
          <div class="cn-policy__custom" data-custom ${custom ? '' : 'hidden'}>
            <div data-hours></div>
          </div>` })}
        <aside class="cn-policy__side">
          <section class="gk-card cn-policy__seen"><div class="cn-policy__preview" data-preview aria-live="polite"></div></section>
          <p class="cn-busy cn-busy--info">${icon('info')}<span>${T('ร้านไม่มีค่ายกเลิกแล้ว การจองที่ทำไว้ก่อนหน้านี้ใช้เงื่อนไขเดิมตอนที่ลูกค้าจอง')}</span></p>
          <p class="cn-busy cn-busy--info">${icon('info')}<span>${T('การจองที่ย้ายมาจากร้านอื่นอาจมีเวลายกเลิกฟรีนานกว่าของร้าน เพราะลูกค้าได้เวลาที่ดีกว่า ดูเวลาจริงในหน้าการจอง')}</span></p>
          ${store.planOpen('nonref') ? `<p class="cn-busy cn-busy--info">${icon('info')}<span>${T('แพ็กเกจราคาพิเศษไม่คืนเงิน (จ่ายตอนจอง) ยังเปิดไม่ได้จนกว่าระบบรับชำระเงินออนไลน์จะพร้อม')}</span></p>` : ''}
        </aside>
        </div>
        <div class="gk-card cn-prev__acts cn-policy__bar"><span class="cn-muted">${T('บันทึกแล้วมีผลกับการจองใหม่ทันที · ทุกการเปลี่ยนเก็บประวัติไว้')}</span>${C.btn(T('บันทึกเงื่อนไข'), { variant: 'primary', icon: 'check', attrs: 'data-save' })}</div>`;
      preset = C.radioCards(box.querySelector('[data-presets]'), { label: T('เงื่อนไข'), hideLabel: true, value: cur.policy, options: PRESETS, onChange: show });
      const h = String(cur.hours ?? 24);
      hours = C.radioCards(box.querySelector('[data-hours]'), { label: T('ยกเลิกฟรีก่อนรับรถ'), layout: 'grid', min: 120,
        value: HOURS.some((o) => o.value === h) ? h : '24', options: HOURS, onChange: show });
      box.querySelector('[data-save]').addEventListener('click', async (e) => {
        const b = e.currentTarget; b.disabled = true;
        try { await store.saveCancelPolicy(read()); toast(T('บันทึกเงื่อนไขแล้ว ใช้กับการจองใหม่'), { icon: 'check' }); }
        catch (err) { if (!quiet(err)) toast(SAY[err.code] || errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
        b.disabled = false;
      });
      show();
    };
    store.cancelPolicy().then((cur) => { if (!gone) draw(cur); })
      .catch(() => { if (!gone) box.innerHTML = `<p class="cn-busy">${T('โหลดไม่ได้ ลองใหม่อีกครั้ง')}</p>`; });
    return () => { gone = true; preset?.destroy?.(); hours?.destroy?.(); };
  },
};

