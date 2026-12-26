/* "โหลดข้อมูลล่าสุดไม่ได้" (รล-14): one bar under the top bar of every page of the shop site while the shop's data cannot be loaded:
   why, what time the data on the screen is of, and "try again". It goes by itself when the server answers, and the page is drawn
   with what is new; a page with something typed in it is left alone, and the bar offers the new data instead. */
import * as C from '@gecko-ui-kit/components';
import { store } from '../../store.js';
import { T } from '../../i18n.js';
import { thaiClock, thaiDate, thaiDay } from '../../thai-time.js';
import { hasUnsaved, watchUnsaved } from '../../unsaved.js';

const TITLE = { offline: () => T('อุปกรณ์นี้ไม่ได้ต่ออินเทอร์เน็ต'), server: () => T('ระบบขัดข้องชั่วคราว'), unreachable: () => T('เชื่อมต่อระบบไม่ได้ในตอนนี้'), failed: () => T('โหลดข้อมูลล่าสุดไม่ได้'), signin: () => T('หมดเวลาเข้าสู่ระบบ') };
const asOf = (at) => (thaiDay(at) === thaiDay(Date.now()) ? T('ข้อมูลที่เห็นเป็นของเวลา {time} น.', { time: thaiClock(at) })
  : T('ข้อมูลที่เห็นเป็นของ {day} เวลา {time} น.', { day: thaiDate(at, { day: 'numeric', month: 'short' }), time: thaiClock(at) }));
const busyPage = () => hasUnsaved() || !!document.querySelector('.gk-modal, .gk-drawer');

export function liveBar(app) {
  if (!store.live) return;
  watchUnsaved();
  let box = null, sawAt = store.live.now().at;   // sawAt: of when the page on the screen is
  const away = () => { box?.remove(); box = null; };
  const draw = (tone, icon, title, body, btn) => {
    away();
    const top = document.querySelector('.gk-t-main > .gk-top'); if (!top) return;
    box = document.createElement('div');
    box.className = 'cn-suspended cn-livebar';
    box.style.top = `${top.offsetHeight}px`;
    top.after(box);
    C.alert(box, { tone, icon, look: 'banner', title, body: `${body} ${btn}` });
  };
  const show = (s) => {
    if (s.back) {
      if (!busyPage()) { away(); sawAt = s.at; app.refresh(); return; }
      draw('good', 'check', T('เชื่อมต่อได้แล้ว'), T('หน้านี้ยังเป็นข้อมูลเดิม เพราะมีข้อมูลที่กรอกค้างไว้'), C.btn(T('แสดงข้อมูลล่าสุด'), { size: 'sm', attrs: 'data-fresh' }));
      return;
    }
    if (!s.why) return;
    if (s.at) sawAt = s.at;
    draw('warn', 'alert', TITLE[s.why](), `${s.why === 'failed' || s.why === 'signin' ? '' : `${T('โหลดข้อมูลล่าสุดไม่ได้')} · `}${sawAt ? asOf(sawAt) : ''}`,
      s.why === 'signin' ? C.btn(T('เข้าสู่ระบบ'), { size: 'sm', variant: 'primary', attrs: 'data-login' }) : C.btn(T('ลองอีกครั้ง'), { size: 'sm', variant: 'primary', attrs: 'data-retry' }));
  };
  store.live.on(show);
  document.addEventListener('click', async (e) => {
    const again = e.target.closest('.cn-livebar [data-retry]');
    if (again) { again.disabled = true; again.classList.add('gk-is-busy'); await store.sync('partner', 'bookings', 'shopBell'); again.disabled = false; again.classList.remove('gk-is-busy'); }
    if (e.target.closest('.cn-livebar [data-fresh]')) { away(); app.refresh(); }
  });
  /* leaving the page the bar was kept for: the next one is drawn new */
  app.on('route', () => { if (box && !store.live.now().why) away(); store.pulse(); });
  addEventListener('resize', () => { if (box) box.style.top = `${document.querySelector('.gk-t-main > .gk-top').offsetHeight}px`; });
  setInterval(() => { if (!document.hidden && !store.live.now().why) store.pulse(); }, 60_000);   // a page left open
  show(store.live.now());
}
