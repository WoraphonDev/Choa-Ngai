/* ส่วนลดเช่านาน: rent N days or more and the price per day drops X%. The shop sets up to 3 tiers for all its models
   (shop.long_stay_discounts, PUT /api/partner/long-stay). Shown as a strip over รุ่นรถและราคา; edited in a dialog in place. */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import * as M from '@gecko-ui-kit/motion';
import { DEALS, MODELS, quote } from '../../../data/catalog.js';
import { store } from '../../../store.js';
import { baht, icon } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';

const MAX = 3;
export const dealsOf = (shop) => [...(shop.deals || DEALS)].sort((a, b) => a.minDays - b.minDays);

/** what a traveller pays per day on each tier, for the "ลูกค้าเห็น" column: "7 วันขึ้นไป ฿225 · 28 วันขึ้นไป ฿190" */
export const tiersText = (shop, line) => dealsOf(shop).map((d) => T('{n} วัน+ {price}', { n: d.minDays, price: baht(quote(line, 'flex', d.minDays, dealsOf(shop)).perDay) })).join(' · ');

/** the strip over the models table */
export function dealsStrip(shop, canEdit) {
  const ds = dealsOf(shop);
  return `<div class="gk-card cn-deals" data-deals>
    <b class="cn-deals__title">${T('ส่วนลดเช่านาน')}</b>
    ${ds.length ? `<span class="cn-deals__pills">${ds.map((d) => `<span class="cn-deals__pill">${T('{n} วันขึ้นไป', { n: d.minDays })} <em>−${d.pct}%</em></span>`).join('')}</span>
      <span class="cn-muted cn-deals__note">${T('ใช้กับทุกรุ่น ลูกค้าเห็นในราคาค้นหา')}</span>`
    : `<span class="cn-muted cn-deals__note">${T('ยังไม่มีส่วนลด ลูกค้าจ่ายราคาต่อวันเท่ากันทุกจำนวนวัน')}</span>`}
    ${canEdit ? C.btn(ds.length ? T('แก้ส่วนลด') : T('ตั้งส่วนลด'), { icon: 'edit', size: 'sm', attrs: 'data-deals-edit' }) : ''}
  </div>`;
}

/** the same checks as the server's (server/routes/partner.js LongStayIn) → an error message or '' */
const check = (ds) => {
  if (ds.some((d) => !Number.isInteger(d.minDays) || d.minDays < 2 || d.minDays > 90)) return T('จำนวนวันต้องเป็น 2–90 วัน');
  if (ds.some((d) => !Number.isInteger(d.pct) || d.pct < 1 || d.pct > 50)) return T('ส่วนลดต้องเป็น 1–50%');
  const s = [...ds].sort((a, b) => a.minDays - b.minDays);
  if (new Set(s.map((d) => d.minDays)).size !== s.length) return T('มีจำนวนวันซ้ำกัน');
  if (s.some((d, i) => i && d.pct <= s[i - 1].pct)) return T('ขั้นที่เช่านานกว่าต้องลดมากกว่า');
  return '';
};
const SAY = { longer_must_save_more: T('ขั้นที่เช่านานกว่าต้องลดมากกว่า'), same_days_twice: T('มีจำนวนวันซ้ำกัน'), forbidden: T('เฉพาะเจ้าของหรือผู้จัดการร้านแก้ส่วนลดได้') };

/** opens the editor from the strip's button; onSaved() redraws what shows the prices */
export function mountDeals(el, shop, onSaved) {
  el.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-deals-edit]');
    if (!btn) return;
    const s = shop();
    /* the example model: the one in the middle of the shop's prices */
    const open = s.fleet.filter((l) => !l.closed).sort((a, b) => a.price - b.price);
    const ex = open[Math.floor(open.length / 2)] || s.fleet[0];
    const row = (d) => `<div class="cn-tier" data-tier>
        <label class="cn-tier__g">${T('เช่า')} <input class="gk-input" type="number" inputmode="numeric" min="2" max="90" value="${d.minDays}" data-days aria-label="${T('จำนวนวันขั้นต่ำ')}"> ${T('วันขึ้นไป')}</label>
        <label class="cn-tier__g">${T('ลด')} <input class="gk-input" type="number" inputmode="numeric" min="1" max="50" value="${d.pct}" data-pct aria-label="${T('ส่วนลดเป็นเปอร์เซ็นต์')}"> %</label>
        <span class="cn-tier__ex" data-ex></span>
        ${C.iconBtn('trash', T('ลบขั้นนี้'), { size: 'sm', attrs: 'data-del' })}
      </div>`;
    modal({ title: T('แก้ส่วนลดเช่านาน'), sub: T('ใช้กับทุกรุ่นของร้าน'), anchor: btn,
      body: C.raw(`<div class="cn-tiers" data-tiers>${dealsOf(s).map(row).join('')}</div>
        <div class="cn-tiers__add">${C.btn(T('เพิ่มขั้น'), { icon: 'plus', size: 'sm', attrs: 'data-add' })}<small class="cn-muted">${T('ได้สูงสุด {n} ขั้น · ลดได้ 1–50%', { n: MAX })}</small></div>
        <p class="cn-busy cn-busy--warn" data-err role="alert" hidden></p>
        <p class="cn-muted cn-tiers__note">${icon('info')} <span>${T('มีผลกับการจองใหม่ทันที การจองเดิมไม่เปลี่ยนราคา')}${store.planOpen('nonref') && s.plans?.includes('nonref') ? ` · ${T('แพ็กเกจไม่คืนเงินลดต่ออีก {pct}%', { pct: Math.round(s.fleet.find((l) => l.planPct)?.planPct?.nonref ?? s.nonrefPct ?? 10) })}` : ''}</span></p>`),
      foot: C.raw(`<span class="cn-grow"></span>${C.btn(T('ยกเลิก'), { attrs: 'data-close' })}${C.btn(T('บันทึก'), { variant: 'primary', icon: 'check', attrs: 'data-save' })}`),
      onMount: (m, close) => {
        const box = m.querySelector('[data-tiers]'), err = m.querySelector('[data-err]'), add = m.querySelector('[data-add]');
        const read = () => [...box.querySelectorAll('[data-tier]')].map((r) => ({ minDays: Number(r.querySelector('[data-days]').value), pct: Number(r.querySelector('[data-pct]').value) }));
        const draw = () => {
          box.querySelectorAll('[data-tier]').forEach((r) => {
            const d = { minDays: Number(r.querySelector('[data-days]').value), pct: Number(r.querySelector('[data-pct]').value) };
            const ok = ex && d.minDays >= 2 && d.pct >= 1 && d.pct <= 50;
            r.querySelector('[data-ex]').textContent = ok ? `${MODELS[ex.model]?.name || ''} ${baht(ex.price)} → ${T('{price}/วัน', { price: baht(quote(ex, 'flex', d.minDays, [d]).perDay) })}` : '';
          });
          add.disabled = box.children.length >= MAX;
          if (!box.children.length) box.innerHTML = `<p class="cn-muted cn-tiers__none">${T('ไม่มีส่วนลด ลูกค้าจ่ายราคาต่อวันเท่ากันทุกจำนวนวัน')}</p>`;
          err.hidden = true;
        };
        box.addEventListener('input', draw);
        box.addEventListener('click', (e) => { const del = e.target.closest('[data-del]'); if (del) { del.closest('[data-tier]').remove(); draw(); } });
        add.addEventListener('click', () => {
          box.querySelector('.cn-tiers__none')?.remove();
          const last = read().sort((a, b) => a.minDays - b.minDays).pop();
          box.insertAdjacentHTML('beforeend', row(last ? { minDays: Math.min(90, last.minDays * 2), pct: Math.min(50, last.pct + 5) } : { minDays: 7, pct: 10 }));
          draw(); box.lastElementChild.querySelector('[data-days]').focus();
        });
        m.querySelector('[data-save]').addEventListener('click', async (e) => {
          const b = e.currentTarget, ds = read(), bad = check(ds);
          if (bad) { err.textContent = bad; err.hidden = false; M.shake(err); return; }
          b.disabled = true;
          try {
            await store.saveLongStay(ds.sort((x, y) => x.minDays - y.minDays));
            close(); onSaved();
            toast(ds.length ? T('บันทึกส่วนลดเช่านานแล้ว') : T('ปิดส่วนลดเช่านานแล้ว'), { icon: 'check' });
          } catch (x) {
            b.disabled = false;
            err.textContent = SAY[x.code] || errorText(x) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'); err.hidden = false;
          }
        });
        draw();
      } });
  });
}

