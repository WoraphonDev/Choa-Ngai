/* การแจ้งเตือน (S10 A, 0060): each person on the team picks, event by event, what comes by email and what shows in the bell.
   LINE is a column already, switched off until it is connected. The overbooking and the team's notices cannot be turned
   off by the owner and managers: the shop has to act in time. The shop's email language (shop-wide, owner or manager) moved
   here from ข้อมูลร้าน. GET/PUT /partner/notify, POST /partner/notify/test, PUT /partner/language. */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { api } from '../../../remote.js';
import { icon, esc } from '../../../ui.js';
import { T } from '../../../i18n.js';

const shopId = () => store.me()?.shops?.[0]?.shopId;
const call = (path, opts = {}) => api(`/partner${path}`, { ...opts, shop: shopId() });

const SECTIONS = () => [
  [T('การจอง·nav'), ['booking_new', 'booking_cancelled', 'booking_dates', 'booking_extension', 'booking_addons', 'return_overdue', 'tax_invoice', ...(store.pmsOpen() ? ['overbooking'] : [])]],
  [T('ทริปและกิจกรรม'), ['tour_booked', 'tour_cancelled']],
  [T('ลูกค้า'), ['message', 'review', 'question']],
  [T('รถและร้าน'), ['bike_papers', 'change_result', 'team_notice']],
];
const EVENT = () => ({
  booking_new: [T('การจองใหม่'), T('ลูกค้าจองรถกับร้าน')],
  booking_cancelled: [T('การจองถูกยกเลิก'), T('โดยลูกค้า ร้าน หรือทีมงาน')],
  booking_dates: [T('เปลี่ยนวันเช่า'), T('วันรับหรือคืนรถเปลี่ยน')],
  booking_extension: [T('ขอเช่าต่อ'), T('ลูกค้าขอเพิ่มวันหลังรับรถ และเมื่อวันคืนรถเปลี่ยน')],
  booking_addons: [T('ลูกค้าเพิ่มส่วนเสริม'), T('หมวก กล่อง ประกัน หลังจองแล้ว')],
  tax_invoice: [T('คำขอใบกำกับภาษี'), T('ลูกค้าขอหลังจอง หรือแก้ข้อมูลตามที่ร้านแจ้ง')],
  return_overdue: [T('ยังไม่ได้กดคืนรถ'), T('เลยเวลาคืน 1 วัน หรือทีมงานกดแทน')],
  overbooking: [T('จองซ้อน'), T('PMS ไม่มีรถว่าง ร้านต้องจัดการภายในเวลาที่กำหนด')],
  tour_booked: [T('จองทริปใหม่'), ''],
  tour_cancelled: [T('ยกเลิกทริป'), ''],
  message: [T('ข้อความใหม่'), T('อีเมลเมื่อบทสนทนานั้นยังไม่มีข้อความที่รออ่าน')],
  review: [T('รีวิวใหม่'), ''],
  question: [T('คำถามในหน้าร้าน'), ''],
  bike_papers: [T('ภาษีหรือ พ.ร.บ. รถใกล้หมด'), T('30 วันก่อนหมด')],
  change_result: [T('ผลตรวจการแก้ข้อมูลร้าน'), T('ชื่อ ที่อยู่ ตำแหน่ง')],
  team_notice: [T('เรื่องจากทีมงานเช่าง่าย'), T('ค่าคอม ระงับ หรือปิดร้าน')],
});
const NO_BELL = ['bike_papers'];          // an email only: nothing rings for it
const NO_COUNT = ['bike_papers', 'team_notice'];
const ROLE = () => ({ owner: T('เจ้าของ'), manager: T('ผู้จัดการ'), staff: T('พนักงาน') });
const LANGS = () => [['th', 'ไทย'], ['en', 'English']];

export default {
  head: () => ({ eyebrow: T('ร้านของคุณ'), title: T('การแจ้งเตือน'), sub: T('เลือกเองว่าจะรับเรื่องไหน ทางไหน การตั้งค่านี้เป็นของคุณคนเดียว คนอื่นในทีมตั้งของตัวเอง') }),
  body: () => (store.remote ? `<div class="cn-ntf" data-notify><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`
    : C.empty('bell', T('ใช้ได้เมื่อต่อกับเซิร์ฟเวอร์'), T('หน้านี้แก้การตั้งค่าจริงในฐานข้อมูล'))),
  mount(el) {
    const box = el.querySelector('[data-notify]'); if (!box) return;
    let d = null, now = new Map(), busy = false, gone = false;
    const lock = (why) => `<span class="cn-ntf__lock">${icon('lock')}${why === 'owner_only' ? T('เฉพาะเจ้าของ') : T('ต้องรับ')}</span>`;
    const cell = (r, ch, label) => {
      if (ch === 'bell' && NO_BELL.includes(r.event)) return `<span class="cn-ntf__cell cn-ntf__na"><i class="cn-ntf__lbl">${label}</i>—</span>`;
      const why = ch === 'email' ? r.lockEmail : r.lockBell, on = now.get(r.event)[ch];
      return `<span class="cn-ntf__cell"><i class="cn-ntf__lbl">${label}</i>${C.chk(on, `${EVENT()[r.event][0]} · ${label}`, `data-ev="${r.event}" data-ch="${ch}" ${why ? 'disabled' : ''}`)}</span>`;
    };
    const rowHTML = (r) => {
      const [name, sub] = EVENT()[r.event], why = r.lockEmail || r.lockBell;
      return `<div class="cn-ntf__row" role="row">
        <span class="cn-ntf__name" role="rowheader"><b>${name}</b>${why ? lock(r.lockEmail === 'owner_only' && !r.lockBell ? 'owner_only' : why) : ''}${sub ? `<small>${sub}</small>` : ''}</span>
        ${cell(r, 'email', T('อีเมล'))}${cell(r, 'bell', T('กระดิ่ง'))}
        <span class="cn-ntf__cell cn-ntf__soon"><i class="cn-ntf__lbl">LINE</i>${C.chk(false, `${name} · LINE`, 'disabled')}</span>
        <span class="cn-ntf__n">${NO_COUNT.includes(r.event) ? '—' : T('{n} ครั้ง', { n: (d.counts[r.event] || 0).toLocaleString() })}</span>
      </div>`;
    };
    const dirty = () => d.rows.filter((r) => { const x = now.get(r.event); return x.email !== r.email || x.bell !== r.bell; });
    const paintBar = () => {
      const n = dirty().length, save = box.querySelector('[data-save]');
      save.disabled = !n;
      box.querySelector('[data-dirty]').textContent = n ? T('เปลี่ยน {n} เรื่อง ยังไม่บันทึก', { n }) : '';
    };
    const paint = () => {
      const name = store.me()?.user?.displayName || d.me.email || '';
      const rows = new Map(d.rows.map((r) => [r.event, r]));
      box.innerHTML = `
        <section class="cn-ntf__who">
          <span class="cn-ntf__av">${esc([...(name || '?')][0])}</span>
          <span class="cn-ntf__me"><b>${esc(name)} · ${ROLE()[d.me.role] || ''}</b><small>${d.me.email ? T('อีเมลไปที่ {email}', { email: esc(d.me.email) }) : T('บัญชีนี้ยังไม่มีอีเมล')}</small></span>
          <span class="cn-ntf__lang"><small>${T('ภาษาของอีเมลร้าน (ทั้งร้าน)')}</small>${d.canSetLanguage ? C.seg('mailLang', LANGS(), d.language, { size: 'sm' }) : `<b>${d.language === 'en' ? 'English' : 'ไทย'}</b>`}</span>
        </section>
        ${d.shopEmail ? `<p class="cn-ntf__shopmail">${icon('store')}<span>${d.shopEmailIsMine
          ? T('อีเมลร้านเป็นอีเมลเดียวกับของคุณ การตั้งค่านี้จึงใช้กับอีเมลร้านด้วย')
          : T('อีเมลร้าน {email} ได้รับเรื่องการจอง ทริป และภาษีรถเสมอ เปลี่ยนหรือเอาออกได้ที่', { email: `<b>${esc(d.shopEmail)}</b>` })}${d.shopEmailIsMine ? '' : ` <a href="#/details">${T('ข้อมูลร้าน')}</a>`}</span></p>` : ''}
        <section class="gk-card cn-ntf__card">
          <div class="cn-ntf__table" role="table" aria-label="${T('การแจ้งเตือน')}">
            <div class="cn-ntf__row cn-ntf__headrow" role="row"><span role="columnheader">${T('เรื่อง')}</span>
              <span role="columnheader">${icon('mail')}${T('อีเมล')}</span><span role="columnheader">${icon('bell')}${T('กระดิ่ง')}</span>
              <span role="columnheader" class="cn-ntf__soon">${icon('chat')}LINE<small>${T('เร็วๆ นี้')}</small></span><span role="columnheader">${T('30 วัน')}</span></div>
            ${SECTIONS().map(([title, evs]) => {
              const list = evs.filter((e) => rows.has(e));
              return list.length ? `<div class="cn-ntf__sec" role="row"><span role="cell">${title}</span></div>${list.map((e) => rowHTML(rows.get(e))).join('')}` : '';
            }).join('')}
          </div>
          <p class="cn-ntf__note">${icon('lock')}<span>${d.me.role === 'staff'
            ? T('เรื่องจากทีมงานขึ้นที่กระดิ่งของทุกคน อีเมลส่งถึงเจ้าของร้าน')
            : T('จองซ้อน และเรื่องจากทีมงานปิดไม่ได้ เพราะร้านต้องทำอะไรบางอย่างภายในเวลาที่กำหนด')}</span></p>
          <p class="cn-ntf__note">${icon('chat')}<span>${T('LINE ยังไม่ได้เชื่อม จะเลือกได้เมื่อเปิดใช้')}</span></p>
        </section>
        <div class="cn-ntf__acts"><small class="cn-muted" data-dirty></small>
          ${C.btn(T('ส่งอีเมลทดสอบ'), { icon: 'send', attrs: `data-test ${d.me.email ? '' : 'disabled'}` })}
          ${C.btn(T('บันทึก'), { variant: 'primary', icon: 'check', attrs: 'data-save disabled' })}</div>`;
      C.bindChecks(box, (btn, on) => {
        const { ev, ch } = btn.dataset; if (!ev) return;
        now.set(ev, { ...now.get(ev), [ch]: on });
        paintBar();
      });
      if (d.canSetLanguage) C.bindSeg(box, async (_, value) => {
        try { await call('/language', { method: 'PUT', body: { language: value } }); d.language = value; toast(T('เปลี่ยนภาษาของอีเมลร้านแล้ว'), { icon: 'check' }); }
        catch { toast(T('บันทึกภาษาไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
      });
      paintBar();
    };
    const take = (r) => { d = r; now = new Map(r.rows.map((x) => [x.event, { email: x.email, bell: x.bell }])); paint(); };
    box.addEventListener('click', async (e) => {
      const save = e.target.closest('[data-save]'), test = e.target.closest('[data-test]');
      if (save && !busy) {
        busy = true; save.disabled = true;
        try {
          take(await call('/notify', { method: 'PUT', body: { prefs: dirty().map((r) => ({ event: r.event, ...now.get(r.event) })) } }));
          toast(T('บันทึกการแจ้งเตือนแล้ว'), { icon: 'check' });
        } catch { toast(T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); paintBar(); }
        busy = false;
      }
      if (test && !test.disabled) {
        test.disabled = true;
        try { const r = await call('/notify/test', { method: 'POST' }); toast(T('ส่งอีเมลทดสอบไปที่ {email} แล้ว', { email: r.to }), { icon: 'check' }); }
        catch { toast(T('ส่งไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
        setTimeout(() => { if (!gone) test.disabled = false; }, 30000);   // one test at a time
      }
    });
    call('/notify').then(take).catch(() => { box.innerHTML = `<p class="cn-busy">${T('โหลดไม่ได้ ลองใหม่อีกครั้ง')}</p>`; });
    return () => { gone = true; };
  },
};
