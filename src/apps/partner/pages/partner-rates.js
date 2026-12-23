/* รุ่นรถและราคา › ราคาตามวัน (S6, mockup B in output/design/daily-prices-admin-bookings): every model × 14 or 30 days
   in one table (server/routes/partner-rates.js). Each cell: that day's price, bikes left, ปิดขาย, เช่าขั้นต่ำ; the shop's
   closed days greyed. Drag over cells (or tap the first then the last on a touch screen) to pick models × days, then
   one action for all of them from the bar: ตั้งราคา, ปรับ %, ขั้นต่ำ, ปิดขาย. Each opens in place, next to its button. */
import * as C from '@gecko-ui-kit/components';
import { toast, popover, menu } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { api } from '../../../remote.js';
import { icon, esc, LOCALE } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';

const shopId = () => store.me()?.shops?.[0]?.shopId;
const call = (path, opts = {}) => api(`/partner${path}`, { ...opts, shop: shopId() });
const mayEdit = () => ['owner', 'manager'].includes(store.me()?.shops?.[0]?.role);
const todayIso = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
const plus = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const at = (d) => new Date(`${d}T12:00:00+07:00`);
const fmt = (d, o) => at(d).toLocaleDateString(LOCALE, { timeZone: 'Asia/Bangkok', ...o });
const range = (a, b) => (a === b ? fmt(a, { day: 'numeric', month: 'short' }) : `${fmt(a, { day: 'numeric', month: 'short' })} – ${fmt(b, { day: 'numeric', month: 'short' })}`);
const thb = (satang) => `฿${Math.round(Number(satang) / 100).toLocaleString(LOCALE)}`;
/** the same rounding as the server (movedPrice): to ten baht, never under ten */
const moved = (base, pct) => Math.max(1000, Math.round((base * (100 + pct)) / 100 / 1000) * 1000);
const SAY = { owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้านตั้งราคาได้'), past_date: T('วันที่เลือกผ่านไปแล้ว'), unknown_model: T('ไม่พบรุ่นนี้ในร้าน') };
const problem = (e) => SAY[e.code] || errorText(e) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง');

export function ratesPane(el) {
  let from = todayIso(), span = 14, data = null, gone = false;
  let sel = null;            // { r0, r1, c0, c1 }: rows are models, columns days (inclusive)
  let anchor = null, dragging = false, waitingEnd = false;
  const edit = mayEdit();

  const box = (s) => s && { r0: Math.min(s.ar, s.br), r1: Math.max(s.ar, s.br), c0: Math.min(s.ac, s.bc), c1: Math.max(s.ac, s.bc) };
  const picked = () => (sel ? data.lines.slice(sel.r0, sel.r1 + 1) : []);
  const pickedDays = () => (sel ? data.days.slice(sel.c0, sel.c1 + 1) : []);
  const openDays = () => pickedDays().filter((d) => !d.closed).length;

  const legend = `<div class="cn-rates__legend">
    <span><i class="is-hi"></i>${T('ราคาพิเศษ')}</span><span><i class="is-stop"></i>${T('ปิดขาย')}</span>
    <span><i class="is-shut"></i>${T('ร้านปิด (เวลาเปิดปิด)')}</span><span><b>3+</b> ${T('เช่าขั้นต่ำ')}</span></div>`;

  const cell = (l, c, r, i) => {
    const day = data.days[i];
    if (day.closed) return `<td class="is-shut" data-r="${r}" data-c="${i}">${T('ร้านปิด')}</td>`;
    const price = c.price ?? l.basePrice, hi = c.price != null && c.price !== l.basePrice;
    const on = sel && r >= sel.r0 && r <= sel.r1 && i >= sel.c0 && i <= sel.c1;
    const cls = [hi && 'is-hi', c.stopSell && 'is-stop', on && 'is-sel', c.minDays > 1 && 'is-min'].filter(Boolean).join(' ');
    return `<td class="${cls}" data-r="${r}" data-c="${i}" ${c.minDays > 1 ? `data-min="${esc(T('ขั้นต่ำ {n}', { n: c.minDays }))}"` : ''}>
      <span class="cn-rates__p">${c.stopSell ? T('ปิดขาย') : thb(price)}</span><span class="cn-rates__l">${c.stopSell ? (hi ? thb(price) : '—') : c.left ? T('เหลือ {n}', { n: c.left }) : T('เต็ม')}</span></td>`;
  };

  const table = () => `<div class="cn-rates__wrap" data-wrap><table class="cn-rates__grid ${edit ? 'is-edit' : ''}">
    <thead><tr><th scope="col">${T('รุ่น · ราคาปกติ')}</th>${data.days.map((d, i) => `<th scope="col" class="${d.closed ? 'is-shut' : ''}" data-col="${i}" ${d.closed?.reason ? `title="${esc(d.closed.reason)}"` : ''}>
      ${fmt(d.day, { weekday: 'narrow' })}<b>${fmt(d.day, { day: 'numeric' })}</b>${fmt(d.day, { month: 'short' })}</th>`).join('')}</tr></thead>
    <tbody>${data.lines.map((l, r) => `<tr class="${l.onSale ? '' : 'is-off'}"><th scope="row" data-row="${r}"><b>${esc(l.name)}</b>
      <small>${l.onSale ? `${T('{price}/วัน', { price: thb(l.basePrice) })} · ${T('{n} คัน', { n: l.units })}` : T('ปิดการขายทั้งรุ่น')}</small></th>
      ${l.cells.map((c, i) => cell(l, c, r, i)).join('')}</tr>`).join('')}</tbody></table></div>`;

  const bar = () => {
    if (!edit) return '';
    if (!sel) return `<p class="cn-rates__hint cn-muted">${icon('info')} ${T('ลากบนตารางเพื่อเลือกหลายรุ่นหลายวัน หรือแตะช่องแรกแล้วช่องสุดท้าย · แตะชื่อรุ่นหรือวันเพื่อเลือกทั้งแถว')}</p>`;
    const stopped = picked().every((l) => l.cells.slice(sel.c0, sel.c1 + 1).every((c, k) => c.stopSell || data.days[sel.c0 + k].closed));
    return `<div class="cn-rates__bar" data-bar role="toolbar" aria-label="${esc(T('จัดการช่องที่เลือก'))}">
      <b>${T('เลือก {m} รุ่น × {d} วัน', { m: picked().length, d: esc(openDays()) })}${openDays() < pickedDays().length ? ` <small class="cn-muted">${T('(ไม่นับวันร้านปิด)')}</small>` : ''}</b>
      <span class="cn-rates__more">${C.btn(T('ตั้งราคา'), { icon: 'edit', size: 'sm', attrs: 'data-act="set"' })}</span>
      ${C.btn(T('ปรับ %'), { size: 'sm', variant: 'primary', attrs: 'data-act="pct"' })}
      <span class="cn-rates__more">${C.btn(T('ขั้นต่ำ'), { size: 'sm', attrs: 'data-act="min"' })}${C.btn(stopped ? T('เปิดขาย') : T('ปิดขาย'), { size: 'sm', attrs: `data-act="${stopped ? 'open' : 'stop'}"` })}${C.btn(T('ล้าง'), { size: 'sm', icon: 'close', attrs: 'data-act="clear"' })}</span>
      <span class="cn-rates__less">${C.btn(T('อื่นๆ'), { size: 'sm', icon: 'dots', attrs: `data-act="menu" data-stopped="${stopped ? 1 : 0}"` })}</span></div>`;
  };

  const draw = () => {
    const last = plus(from, span - 1), scroll = el.querySelector('[data-wrap]')?.scrollLeft || 0;
    el.innerHTML = `<div class="gk-card cn-rates">
      <div class="cn-rates__head">
        <div class="cn-rates__nav">${C.btn('', { icon: 'chevL', size: 'sm', attrs: `data-move="-1" aria-label="${esc(T('ก่อนหน้า'))}" ${from <= todayIso() ? 'disabled' : ''}` })}
          <b>${fmt(from, { day: 'numeric', month: 'short', year: 'numeric' })} – ${fmt(last, { day: 'numeric', month: 'short', year: 'numeric' })}</b>
          ${C.btn('', { icon: 'chevR', size: 'sm', attrs: `data-move="1" aria-label="${esc(T('ถัดไป'))}"` })}
          ${C.seg('span', [['14', T('14 วัน')], ['30', T('30 วัน')]], String(span), { size: 'sm' })}</div>
        ${legend}</div>
      ${edit ? '' : `<p class="cn-busy cn-busy--info">${icon('info')}<span>${T('ดูได้อย่างเดียว เฉพาะเจ้าของหรือผู้จัดการร้านตั้งราคาตามวันได้')}</span></p>`}
      ${!data ? `<p class="cn-loading">${T('กำลังโหลด…')}</p>` : !data.lines.length ? C.empty('moto', T('ยังไม่มีรุ่นรถ'), T('เพิ่มรุ่นรถก่อน แล้วจึงตั้งราคาตามวัน')) : table()}
      ${data?.lines.length ? bar() : ''}
      <p class="cn-busy cn-busy--info">${icon('info')}<span>${T('ราคาใหม่ใช้กับการจองใหม่ การจองเดิมไม่เปลี่ยน · ปิดขายแล้วการจองที่มีอยู่ยังอยู่ครบ')}</span></p></div>`;
    const wrap = el.querySelector('[data-wrap]');
    if (wrap) wrap.scrollLeft = scroll;
    C.bindSeg(el.querySelector('.cn-rates__nav'), (_, v) => { span = Number(v); sel = null; load(); });
  };

  const load = async () => {
    const want = `${from}|${span}`;
    try {
      const d = await call(`/rates?from=${from}&to=${plus(from, span - 1)}`);
      if (gone || want !== `${from}|${span}`) return;
      data = d;
    } catch { if (!gone) toast(T('โหลดราคาตามวันไม่สำเร็จ'), { warn: true }); return; }
    draw();
  };

  /* ---------- picking cells: drag with a mouse; tap first then last on a touch screen ---------- */
  const paint = () => {
    el.querySelectorAll('td[data-c]').forEach((td) => {
      const r = +td.dataset.r, i = +td.dataset.c;
      td.classList.toggle('is-sel', !!sel && !td.classList.contains('is-shut') && r >= sel.r0 && r <= sel.r1 && i >= sel.c0 && i <= sel.c1);
    });
    const old = el.querySelector('[data-bar], .cn-rates__hint');
    if (old) old.outerHTML = bar();
  };
  const pick = (ar, ac, br, bc) => { sel = box({ ar, ac, br, bc }); paint(); };
  const td = (e) => e.target.closest?.('td[data-c]');

  const onDown = (e) => {
    if (!edit || !data) return;
    const t = td(e);
    if (!t) return;
    const r = +t.dataset.r, c = +t.dataset.c;
    if (e.pointerType === 'mouse') {
      e.preventDefault();
      anchor = e.shiftKey && anchor ? anchor : { r, c };
      dragging = true;
      pick(anchor.r, anchor.c, r, c);
    }
  };
  const onMove = (e) => {
    if (!dragging) return;
    const t = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('td[data-c]');
    if (t && el.contains(t)) pick(anchor.r, anchor.c, +t.dataset.r, +t.dataset.c);
  };
  const onUp = () => { dragging = false; };
  const onClick = (e) => {
    if (!edit || !data) return;
    const head = e.target.closest('[data-row], [data-col]');
    if (head) {
      const last = data.days.length - 1, rows = data.lines.length - 1;
      if (head.dataset.row != null) { const r = +head.dataset.row; anchor = { r, c: 0 }; pick(r, 0, r, last); }
      else { const c = +head.dataset.col; anchor = { r: 0, c }; pick(0, c, rows, c); }
      waitingEnd = false;
      return;
    }
    const t = td(e);
    if (!t || e.pointerType === 'mouse') return;   // a mouse picked on pointerdown
    const r = +t.dataset.r, c = +t.dataset.c;
    if (waitingEnd && anchor) { pick(anchor.r, anchor.c, r, c); waitingEnd = false; }
    else { anchor = { r, c }; pick(r, c, r, c); waitingEnd = true; }
  };

  /* ---------- one change for every picked cell ---------- */
  const save = async (change, said) => {
    const days = pickedDays();
    try {
      const what = T('{m} รุ่น × {d} วัน', { m: picked().length, d: openDays() });
      await call('/rates', { method: 'POST', body: { from: days[0].day, to: days.at(-1).day, models: picked().map((l) => l.model), ...change } });
      toast(`${said} · ${what}`, { icon: 'check' });
      await load();
      return true;
    } catch (e) { toast(problem(e), { warn: true }); return false; }
  };
  const title = (what) => `<h3 class="cn-h3">${what}</h3><p class="cn-muted">${T('{m} รุ่น · {days}', { m: picked().length, days: esc(range(pickedDays()[0].day, pickedDays().at(-1).day)) })}</p>`;
  const acts = (ok) => `<div class="cn-rates__acts">${C.btn(T('ยกเลิก'), { size: 'sm', attrs: 'data-x' })}${ok}</div>`;
  const pop = (btn, html, wire) => popover(btn, C.raw(html), { align: 'end', className: 'cn-rates__pop', bind: false, label: T('ราคาตามวัน'), onMount: (p, close) => {
    p.querySelector('[data-x]')?.addEventListener('click', close);
    wire(p, close);
    p.querySelector('input')?.focus();
  } });

  const pctPop = (btn) => pop(btn, `${title(T('ปรับราคา'))}
    <div class="cn-rates__row"><input class="gk-input cn-rates__num" inputmode="numeric" maxlength="3" value="10" aria-label="${esc(T('เปอร์เซ็นต์'))}"><span class="cn-muted">${T('% จากราคาปกติ')}</span>
      ${C.seg('dir', [['up', T('เพิ่ม')], ['down', T('ลด')]], 'up', { size: 'sm' })}</div>
    <div class="cn-rates__preview" data-preview></div>
    ${acts(C.btn(T('ใช้ราคานี้'), { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-ok' }))}`, (p, close) => {
    let dir = 'up';
    const inp = p.querySelector('input');
    const pct = () => { const n = parseInt(inp.value, 10); return Number.isFinite(n) && n > 0 && n <= (dir === 'up' ? 300 : 90) ? (dir === 'up' ? n : -n) : null; };
    const show = () => { const v = pct(); p.querySelector('[data-preview]').innerHTML = v == null ? `<span class="cn-bad">${T('ใส่ 1–300 สำหรับเพิ่ม หรือ 1–90 สำหรับลด')}</span>`
      : picked().map((l) => `<span>${esc(l.name)}</span><s>${thb(l.basePrice)}</s><b>${thb(moved(l.basePrice, v))}</b>`).join(''); };
    C.bindSeg(p, (_, v) => { dir = v; show(); });
    inp.addEventListener('input', show);
    show();
    p.querySelector('[data-ok]').addEventListener('click', async () => { const v = pct(); if (v == null) return inp.focus(); if (await save({ price: { mode: 'pct', value: v } }, T('ปรับราคา {pct}%', { pct: v > 0 ? `+${v}` : v }))) close(); });
  });

  const setPop = (btn) => pop(btn, `${title(T('ตั้งราคาต่อวัน'))}
    <div class="cn-rates__row"><span class="cn-rates__baht">฿</span><input class="gk-input cn-rates__num" inputmode="numeric" maxlength="5" value="${Math.round((picked()[0]?.basePrice || 0) / 100)}" aria-label="${esc(T('ราคาต่อวัน'))}"><span class="cn-muted">${T('ต่อวัน ทุกรุ่นที่เลือก')}</span></div>
    <p class="cn-bad" data-err hidden>${T('ใส่ราคาเป็นตัวเลข 10 บาทขึ้นไป')}</p>
    <div class="cn-rates__acts">${C.btn(T('ใช้ราคาปกติ'), { size: 'sm', variant: 'ghost', attrs: 'data-base' })}<span></span>${C.btn(T('ยกเลิก'), { size: 'sm', attrs: 'data-x' })}${C.btn(T('ตั้งราคา'), { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-ok' })}</div>`, (p, close) => {
    const inp = p.querySelector('input');
    p.querySelector('[data-ok]').addEventListener('click', async () => {
      const v = /^\d{2,5}$/.test(inp.value.trim()) ? Number(inp.value) : 0;
      p.querySelector('[data-err]').hidden = v >= 10;
      if (v < 10) return inp.focus();
      if (await save({ price: { mode: 'set', value: v * 100 } }, T('ตั้งราคา ฿{n}', { n: v.toLocaleString(LOCALE) }))) close();
    });
    p.querySelector('[data-base]').addEventListener('click', async () => { if (await save({ price: { mode: 'base' } }, T('กลับเป็นราคาปกติ'))) close(); });
  });

  const minPop = (btn) => pop(btn, `${title(T('เช่าขั้นต่ำ'))}
    <div class="cn-rates__row"><input class="gk-input cn-rates__num" inputmode="numeric" maxlength="2" value="2" aria-label="${esc(T('จำนวนวันขั้นต่ำ'))}"><span class="cn-muted">${T('วัน · ใช้กับการจองที่เริ่มในวันเหล่านี้')}</span></div>
    <p class="cn-bad" data-err hidden>${T('ใส่ 1–60 วัน')}</p>
    <div class="cn-rates__acts">${C.btn(T('ไม่มีขั้นต่ำ'), { size: 'sm', variant: 'ghost', attrs: 'data-none' })}<span></span>${C.btn(T('ยกเลิก'), { size: 'sm', attrs: 'data-x' })}${C.btn(T('ตั้งขั้นต่ำ'), { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-ok' })}</div>`, (p, close) => {
    const inp = p.querySelector('input');
    p.querySelector('[data-ok]').addEventListener('click', async () => {
      const n = parseInt(inp.value, 10), ok = n >= 1 && n <= 60;
      p.querySelector('[data-err]').hidden = ok;
      if (!ok) return inp.focus();
      if (await save({ minRentalDays: n === 1 ? null : n }, n === 1 ? T('ไม่มีขั้นต่ำ') : T('ขั้นต่ำ {n} วัน', { n }))) close();
    });
    p.querySelector('[data-none]').addEventListener('click', async () => { if (await save({ minRentalDays: null }, T('ไม่มีขั้นต่ำ'))) close(); });
  });

  const run = (act, btn) => {
    if (act === 'pct') pctPop(btn);
    else if (act === 'set') setPop(btn);
    else if (act === 'min') minPop(btn);
    else if (act === 'stop') save({ stopSell: true }, T('ปิดขายแล้ว การจองที่มีอยู่ยังอยู่ครบ'));
    else if (act === 'open') save({ stopSell: false }, T('เปิดขายแล้ว'));
    else if (act === 'clear') { sel = null; anchor = null; waitingEnd = false; paint(); }
    else if (act === 'menu') {
      const stopped = btn.dataset.stopped === '1';
      menu(btn, [
        { label: T('ตั้งราคา'), icon: 'edit', run: () => setPop(btn) },
        { label: T('ขั้นต่ำ'), icon: 'calendar', run: () => minPop(btn) },
        { label: stopped ? T('เปิดขาย') : T('ปิดขาย'), icon: stopped ? 'check' : 'lock', run: () => run(stopped ? 'open' : 'stop', btn) },
        '-',
        { label: T('ล้างที่เลือก'), icon: 'close', run: () => run('clear', btn) },
      ], { align: 'end' });
    }
  };

  const onBar = (e) => {
    const b = e.target.closest('[data-act]');
    if (b && el.contains(b)) { run(b.dataset.act, b); return; }
    const m = e.target.closest('[data-move]');
    if (m && !m.disabled) {
      const next = plus(from, Number(m.dataset.move) * span);
      from = next < todayIso() ? todayIso() : next;
      sel = null; anchor = null; data = null;
      draw(); load();
    }
  };
  const onKey = (e) => { if (e.key === 'Escape' && sel && !document.querySelector('.cn-rates__pop')) run('clear'); };

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('click', onClick);
  el.addEventListener('click', onBar);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  document.addEventListener('keydown', onKey);
  draw();
  load();
  return () => {
    gone = true;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    document.removeEventListener('keydown', onKey);
  };
}
