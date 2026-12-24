/* MOCKUP, not part of the product: which of the layouts is shown. A opens the detail on a tap, B shows it all on the page.
   Decided 23 Dec 2026: B for the shop's business page, the shop's prices and the words beside a customer's price; A+B (short
   like A, amounts like B) for how to pay. So nothing is left to switch.
   To look back: ?look=a|b|ab|old puts the whole side in that layout, with a small switch that stays on the screen. */
import * as C from '@gecko-ui-kit/components';

const SHOP = location.pathname.endsWith('shop.html'), subs = [];
const NAMES = { old: 'เดิม', a: 'A', b: 'B', ab: 'A+B' }, SAY = { old: 'แบบก่อนปรับ', a: 'สั้น กดดูรายละเอียด', b: 'เห็นครบในหน้า', ab: 'สั้น เห็นยอดครบ' };
const asked = new URLSearchParams(location.search).get('look'), all = ['old', 'a', 'b', ...(SHOP ? [] : ['ab'])], back = all.includes(asked);
let now = back ? asked : SHOP ? 'b' : 'ab';
/** the layout of everything but the ways of paying */
export const look = () => (now === 'ab' ? 'b' : now);
export const payLook = () => now;
export const onLook = (f) => subs.push(f);

const set = (v) => {
  if (v === now) return;
  now = v; document.documentElement.dataset.look = v;
  const q = new URLSearchParams(location.search); q.set('look', v);
  history.replaceState(history.state, '', `${location.pathname}?${q}${location.hash}`);
  pill.querySelector('small').textContent = SAY[v]; subs.forEach((f) => f());
};
const pill = document.createElement('div');
pill.className = 'lk-pill';
document.documentElement.dataset.look = now;
if (back) {
  pill.innerHTML = `<b>MOCKUP</b>${C.seg('look', all.map((k) => [k, NAMES[k]]), now, { size: 'sm' })}<small>${SAY[now]}</small>`;
  C.bindSeg(pill, (n, v) => { if (n === 'look') set(v); }); document.body.append(pill);
}
