/* หลังบ้าน › รายงาน (A11; mockup output/design/reports, A with B's cancellations as a tab): how many bookings each month
   and in each city, what they were worth, and how many were cancelled and by whom. GET /api/admin/reports (admin/reports.js).
   The range, the city and the tab change in place; CSV saves what the page shows. */
import * as C from '@gecko-ui-kit/components';
import { adm, note, problem } from '../lib.js';
import { esc, icon } from '../../../ui.js';

const RANGES = [['3', '3 เดือน'], ['6', '6 เดือน'], ['12', '12 เดือน'], ['year', 'ปีนี้']];
const TABS = [['all', 'ภาพรวม'], ['cancel', 'การยกเลิก']];
/* who cancelled, in the order of the bar; four hues of the default categorical set (blue, orange, aqua, yellow) */
const WHO = [['guest', 'ลูกค้ายกเลิกเอง', '#257de0', 'ก่อนวันรับรถ ตามเงื่อนไขของร้าน'], ['shop', 'ร้านยกเลิก', '#f47230', 'รถเสีย รถไม่ว่าง หรือยกเลิกใน PMS'],
  ['moved', 'ย้ายไปร้านอื่น', '#00b894', 'ร้านจัดรถให้ไม่ได้ ลูกค้าย้ายไปจองร้านอื่น'], ['team', 'ทีมงานยกเลิก', '#f2a600', 'ยกเลิกจากหลังบ้าน หรือร้านปิด']];
const N = (n) => Math.round(Number(n) || 0).toLocaleString('th-TH');
const B = (n) => `฿${N(n)}`;
const big = (n) => (n >= 1e6 ? `฿${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)} ล้าน` : B(n));
const pct = (a, b) => (b ? `${(100 * a / b).toFixed(1)}%` : '—');
const monthOf = (m, opts = { month: 'short' }) => new Date(`${m}-01T00:00:00`).toLocaleDateString('th-TH-u-ca-gregory', opts);
/* "▲ 18% จากช่วงก่อน" in good or bad ink; for a rate, the change in points */
const change = (now, before, { points = false, worseUp = false } = {}) => {
  if (!points && !before) return '<span class="cn-muted">ช่วงก่อนยังไม่มีการจอง</span>';
  const d = points ? now - before : 100 * (now - before) / before;
  if (Math.abs(d) < 0.05) return '<span class="cn-muted">เท่าช่วงก่อน</span>';
  const bad = worseUp ? d > 0 : d < 0;
  return `<span class="${bad ? 'cn-rep__bad' : 'cn-rep__good'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(points ? 1 : 0)}${points ? ' จุด' : '%'}</span> <span class="cn-muted">จากช่วงก่อน</span>`;
};
const kpi = (label, value, sub) => `<div class="gk-card cn-rep__kpi"><small>${label}</small><b>${value}</b><span>${sub}</span></div>`;
/* a round top for the y axis: 1, 2, 2.5 or 5 × 10ⁿ, four steps */
const niceTop = (max) => {
  if (max <= 0) return 4;
  const step = max / 4, p = 10 ** Math.floor(Math.log10(step));
  return 4 * ([1, 2, 2.5, 5, 10].find((m) => m * p >= step) * p);
};

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'รายงาน', sub: 'การจองรายเดือน รายเมือง และการยกเลิกของทุกร้าน นับตามวันที่จอง' }),
  body: () => `<div class="cn-rep" data-rep>
      <div class="cn-rep__tabs" data-tabs>${C.tabs(TABS, 'all', { name: 'reptab' })}</div>
      <div class="cn-rep__filters">${C.seg('range', RANGES, '12', { size: 'sm' })}<span data-cities>${C.select([['', 'ทุกเมือง']], '', 'data-city aria-label="เมือง"')}</span>
        <span class="cn-rep__push">${C.btn('ส่งออก CSV', { icon: 'download', size: 'sm', attrs: 'data-csv disabled' })}</span></div>
      <div data-body><p class="cn-loading">กำลังโหลด…</p></div></div>`,
  mount(el) {
    const box = el.querySelector('[data-rep]'), body = box.querySelector('[data-body]');
    let d = null, tab = 'all', range = '12', city = '', gone = false, seq = 0;

    /* ---------- ภาพรวม ---------- */
    const bars = () => {
      const top = niceTop(Math.max(...d.months.map((m) => m.bookings))), last = d.months.length - 1;
      const peak = d.months.reduce((p, m, i) => (m.bookings > d.months[p].bookings ? i : p), 0);
      const today = new Date(d.range.to).toLocaleDateString('th-TH-u-ca-gregory', { day: 'numeric', month: 'short' });
      const y = (v) => `${(100 * v / top).toFixed(2)}%`;
      return `<div class="cn-rep__bars" role="img" aria-label="จำนวนการจองรายเดือน">
        <div class="cn-rep__y">${[0, 1, 2, 3, 4].map((k) => `<span style="bottom:${k * 25}%">${N(top * k / 4)}</span>`).join('')}</div>
        <div class="cn-rep__plot">${[1, 2, 3, 4].map((k) => `<span class="cn-rep__grid" style="bottom:${k * 25}%"></span>`).join('')}
          ${d.months.map((m, i) => `<div class="cn-rep__bar ${i === last ? 'is-part' : ''}" tabindex="0" style="--y:${y(m.bookings)}">
            <i style="height:${y(m.bookings)}"></i>${(i === peak || i === last) && m.bookings ? `<b>${N(m.bookings)}</b>` : ''}
            <span class="cn-rep__tip ${i > last - 2 ? 'is-left' : ''}"><b>${monthOf(m.month, { month: 'long', year: 'numeric' })}${i === last ? ` (ถึง ${today})` : ''}</b>
              <span>${N(m.bookings)} การจอง · มูลค่า ${B(m.value)}</span><span>ยกเลิก ${N(m.cancelled)} (${pct(m.cancelled, m.bookings)})</span></span></div>`).join('')}</div>
        <div class="cn-rep__x">${d.months.map((m) => `<span>${monthOf(m.month)}</span>`).join('')}</div></div>
        <div class="cn-rep__legend"><span><i class="cn-rep__sw"></i>ทั้งเดือน</span><span><i class="cn-rep__sw is-part"></i>เดือนนี้ ถึง ${today}</span></div>`;
    };
    const cityHTML = () => {
      const cities = d.byCity.filter((c) => c.bookings);   // one with only money in these months is in the fee's table
      const t = d.totals, rate = t.bookings ? t.cancelled / t.bookings : 0, most = Math.max(1, ...cities.map((c) => c.bookings));
      const hi = (c) => c.bookings >= 10 && c.cancelled / c.bookings >= rate * 1.5;   // half as many again as the average, on enough bookings
      const flag = (c) => (hi(c) ? `<span class="cn-rep__flag">${icon('flag')}${pct(c.cancelled, c.bookings)}</span>` : pct(c.cancelled, c.bookings));
      return `<table class="cn-rep__tbl cn-rep__wide"><thead><tr><th>เมือง</th><th>ร้านที่เปิด</th><th>การจอง</th><th>สัดส่วน</th><th>ค่าเช่า</th><th>ยกเลิก</th></tr></thead>
        <tbody>${cities.map((c) => `<tr><td><b>${esc(c.nameTh)}</b></td><td>${N(c.shops)}</td><td>${N(c.bookings)}</td>
          <td><span class="cn-rep__share"><span class="cn-rep__track"><i style="width:${(100 * c.bookings / most).toFixed(1)}%"></i></span><span>${pct(c.bookings, t.bookings)}</span></span></td>
          <td>${B(c.value)}</td><td>${flag(c)}</td></tr>`).join('')}</tbody>
        ${cities.length > 1 ? `<tfoot><tr><td>รวม ${cities.length} เมือง</td><td>${N(cities.reduce((a, c) => a + c.shops, 0))}</td><td>${N(t.bookings)}</td><td></td><td>${B(t.value)}</td><td>${pct(t.cancelled, t.bookings)}</td></tr></tfoot>` : ''}</table>
        <div class="cn-rep__cards">${cities.map((c) => `<div><b>${esc(c.nameTh)}</b><b>${N(c.bookings)} การจอง</b>
          <small>${N(c.shops)} ร้านที่เปิด · ${B(c.value)}</small><small>${hi(c) ? flag(c) : `ยกเลิก ${pct(c.cancelled, c.bookings)}`}</small>
          <span class="cn-rep__share"><span class="cn-rep__track"><i style="width:${(100 * c.bookings / most).toFixed(1)}%"></i></span><span>${pct(c.bookings, t.bookings)}</span></span></div>`).join('')}</div>`;
    };
    /* the booking fee, apart from the rent: what came in, what is owed back and what is left (KickRent 3.4) */
    const backOf = (f) => `${f.refunds ? `−${B(f.refunds)}` : B(0)}${f.pulled ? `<br><small class="cn-muted" data-pulled>รวมที่ธนาคารดึงกลับ ${B(f.pulled)}</small>` : ''}`;
    const feeRows = (rows, name) => `<div class="gk-table-wrap"><table class="cn-rep__tbl"><thead><tr><th>${name}</th><th>ค่าเช่า</th><th>เก็บได้</th><th>ต้องคืน</th><th>สุทธิ</th></tr></thead>
      <tbody>${rows.map(([label, value, f]) => `<tr><td><b>${label}</b></td><td>${B(value)}</td><td>${B(f.collected)}</td><td>${backOf(f)}</td><td><b>${B(f.net)}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td>รวม</td><td>${B(d.totals.value)}</td><td>${B(d.totals.fees.collected)}</td><td>${backOf(d.totals.fees)}</td><td>${B(d.totals.fees.net)}</td></tr></tfoot></table></div>`;
    const feesHTML = () => `<section class="gk-card cn-rep__card" data-fees><header><h2 class="cn-h3">ค่าจองที่ลูกค้าจ่ายให้เว็บ</h2>
        <p class="cn-muted">เก็บได้ ต้องคืน และสุทธิเป็นค่าจอง แยกจากค่าเช่าที่ลูกค้าจ่ายร้าน · ค่าจองนับวันที่จ่าย ส่วนต่างจากการเปลี่ยนวันนับวันที่จ่ายส่วนต่าง ต้องคืนนับวันที่บันทึกว่าต้องคืน คืนนอกกติกานับวันที่คืนสำเร็จ ธนาคารดึงกลับนับวันที่เรารู้ เดือนที่จบแล้วจึงไม่เปลี่ยน · ค่าเช่านับตามวันที่จอง · การจองที่ย้ายร้านนับเงินครั้งเดียว ที่เมืองของร้านตอนจ่าย · การจองก่อนมีค่าจองนับเป็น 0</p></header>
        ${feeRows(d.months.map((m) => [monthOf(m.month, { month: 'short', year: 'numeric' }), m.value, m.fees]), 'เดือน')}
        ${feeRows(d.byCity.map((x) => [esc(x.nameTh), x.value, x.fees]), 'เมือง')}</section>`;
    const overview = () => {
      const t = d.totals, p = d.previous;
      return `<div class="cn-rep__kpis">
          ${kpi('การจอง', N(t.bookings), change(t.bookings, p.bookings))}
          ${kpi('ค่าเช่า (มูลค่าการจอง)', big(t.value), change(t.value, p.value))}
          ${kpi('อัตรายกเลิก', pct(t.cancelled, t.bookings), p.bookings ? change(100 * t.cancelled / (t.bookings || 1), 100 * p.cancelled / p.bookings, { points: true, worseUp: true }) : '<span class="cn-muted">ช่วงก่อนยังไม่มีการจอง</span>')}
          ${kpi('ค่าคอมมิชชัน', big(t.commission), `<span class="cn-muted">${pct(t.commission, t.value)} ของมูลค่า</span>`)}</div>
        <section class="gk-card cn-rep__card"><header><h2 class="cn-h3">การจองรายเดือน</h2><p class="cn-muted">นับตามวันที่จอง รวมที่ยกเลิกภายหลัง · ชี้ที่แท่งเพื่อดูมูลค่าและการยกเลิก</p></header>${bars()}</section>
        ${feesHTML()}
        <section class="gk-card cn-rep__card"><header><h2 class="cn-h3">รายเมือง</h2><p class="cn-muted">เรียงตามจำนวนการจอง · ${icon('flag')} ยกเลิกมากกว่าค่าเฉลี่ยครึ่งเท่าขึ้นไป</p></header>${cityHTML()}</section>`;
    };

    /* ---------- การยกเลิก ---------- */
    const rateLine = () => {
      const W = Math.max(260, Math.round(body.querySelector('[data-line]')?.clientWidth || 560)), H = 220, L = 36, R = 12, T = 22, Bm = 24;
      const r = d.months.map((m) => (m.bookings ? 100 * m.cancelled / m.bookings : null));
      const hi = Math.max(4, ...r.filter((v) => v != null)), top = niceTop(hi), avg = d.totals.bookings ? 100 * d.totals.cancelled / d.totals.bookings : 0;
      const x = (i) => L + (d.months.length === 1 ? (W - L - R) / 2 : i * (W - L - R) / (d.months.length - 1)), y = (v) => T + (H - T - Bm) * (1 - v / top);
      const pts = r.map((v, i) => (v == null ? null : [x(i), y(v)])).filter(Boolean);
      const peak = r.reduce((p, v, i) => (v != null && (p < 0 || v > r[p]) ? i : p), -1);
      const every = W < 480 && d.months.length > 6 ? 2 : 1;
      return `<svg class="cn-rep__line" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="อัตรายกเลิกรายเดือน">
        ${[0, 1, 2, 3, 4].map((k) => `<line x1="${L}" x2="${W - R}" y1="${y(top * k / 4)}" y2="${y(top * k / 4)}" class="cn-rep__gl"/><text x="0" y="${y(top * k / 4) + 4}">${N(top * k / 4)}%</text>`).join('')}
        <line x1="${L}" x2="${W - R}" y1="${y(avg)}" y2="${y(avg)}" class="cn-rep__avg"/><text x="${L + 4}" y="${y(avg) - 6}">เฉลี่ย ${avg.toFixed(1)}%</text>
        <polyline points="${pts.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ')}" class="cn-rep__pl"/>
        ${r.map((v, i) => (v == null ? '' : `<circle cx="${x(i)}" cy="${y(v)}" r="${i === peak ? 5 : 3.5}" class="cn-rep__dot"><title>${monthOf(d.months[i].month, { month: 'long', year: 'numeric' })}: ยกเลิก ${N(d.months[i].cancelled)} จาก ${N(d.months[i].bookings)} (${v.toFixed(1)}%)</title></circle>`)).join('')}
        ${peak >= 0 ? `<text x="${x(peak)}" y="${y(r[peak]) - 10}" text-anchor="${peak === d.months.length - 1 ? 'end' : peak === 0 ? 'start' : 'middle'}" class="cn-rep__peak">${monthOf(d.months[peak].month)} ${r[peak].toFixed(1)}%</text>` : ''}
        ${d.months.map((m, i) => (i % every ? '' : `<text x="${x(i)}" y="${H - 4}" text-anchor="middle">${monthOf(m.month)}</text>`)).join('')}</svg>`;
    };
    const cancelTab = () => {
      const t = d.totals, p = d.previous, w = d.cancel.who, all = WHO.reduce((a, [k]) => a + w[k], 0);
      return `<div class="cn-rep__kpis">
          ${kpi('อัตรายกเลิก', pct(t.cancelled, t.bookings), p.bookings ? change(100 * t.cancelled / (t.bookings || 1), 100 * p.cancelled / p.bookings, { points: true, worseUp: true }) : '<span class="cn-muted">ช่วงก่อนยังไม่มีการจอง</span>')}
          ${kpi('ยกเลิกทั้งหมด', N(t.cancelled), `<span class="cn-muted">จาก ${N(t.bookings)} การจอง</span>`)}
          ${kpi('ร้านเป็นคนยกเลิก', pct(w.shop, all), `<span class="cn-muted">${N(w.shop)} ครั้ง · ลูกค้าเจอปัญหาจริง</span>`)}
          ${kpi('ลูกค้ายกเลิกล่วงหน้า', d.cancel.noticeDays == null ? '—' : `${d.cancel.noticeDays.toFixed(1)} วัน`, '<span class="cn-muted">เฉลี่ย ก่อนวันรับรถ</span>')}</div>
        <div class="cn-rep__two">
          <section class="gk-card cn-rep__card"><header><h2 class="cn-h3">อัตรายกเลิกรายเดือน</h2><p class="cn-muted">ยกเลิก ÷ การจองที่ทำในเดือนนั้น · ชี้ที่จุดเพื่อดูตัวเลข</p></header><div data-line></div></section>
          <section class="gk-card cn-rep__card"><header><h2 class="cn-h3">ใครยกเลิก</h2><p class="cn-muted">${N(all)} ครั้ง</p></header>
            ${all ? `<div class="cn-rep__stack">${WHO.filter(([k]) => w[k]).map(([k, label, col]) => `<i style="flex:${w[k]};background:${col}" title="${label} ${N(w[k])}"></i>`).join('')}</div>` : ''}
            <div class="cn-rep__who">${WHO.map(([k, label, col, sub]) => `<div><i class="cn-rep__sw" style="background:${col}"></i><span>${label}<small>${sub}</small></span><b>${N(w[k])}</b><span class="cn-muted">${pct(w[k], all)}</span></div>`).join('')}</div>
            <p class="cn-muted cn-rep__ns">${icon('info')}<span>ไม่มารับรถ ${N(d.cancel.noShow)} ครั้ง ไม่นับเป็นการยกเลิก (ร้านคิดค่าเช่าตามเงื่อนไข)</span></p></section>
        </div>
        <section class="gk-card cn-rep__card"><header><h2 class="cn-h3">ร้านที่ยกเลิกเองบ่อย</h2><p class="cn-muted">ร้านเป็นคนยกเลิกในช่วงนี้ · กดชื่อร้านเพื่อเปิดหน้าร้านในหลังบ้าน</p></header>
          ${d.cancel.shops.length ? `<table class="cn-rep__tbl"><thead><tr><th>ร้าน</th><th>ยกเลิกเอง</th><th>ของการจองร้าน</th></tr></thead>
            <tbody>${d.cancel.shops.map((s) => `<tr><td><a href="#/shops/${s.id}"><b>${esc(s.nameTh)}</b></a><small>${esc(s.city || '—')}</small></td><td>${N(s.cancelled)} ครั้ง</td>
              <td>${s.cancelled / s.bookings >= 0.05 ? `<span class="cn-rep__flag">${icon('flag')}${pct(s.cancelled, s.bookings)}</span>` : pct(s.cancelled, s.bookings)}</td></tr>`).join('')}</tbody></table>`
            : '<p class="cn-muted">ไม่มีร้านยกเลิกการจองเองในช่วงนี้</p>'}</section>`;
    };

    const draw = () => {
      if (!d) return;
      const some = d.totals.bookings || d.totals.fees.collected || d.totals.fees.refunds;   // money may come in for older bookings
      box.querySelector('[data-csv]').disabled = !some;
      body.innerHTML = !some
        ? C.empty('calendar', 'ยังไม่มีการจองในช่วงนี้', city ? 'ลองเลือกทุกเมือง หรือช่วงเวลาที่ยาวขึ้น' : 'ลองเลือกช่วงเวลาที่ยาวขึ้น')
        : tab === 'cancel' ? cancelTab() : overview();
      const l = body.querySelector('[data-line]');
      if (l) l.innerHTML = rateLine();
    };
    const cities = () => {
      const span = box.querySelector('[data-cities]');
      span.innerHTML = C.select([['', 'ทุกเมือง'], ...d.cities.map((c) => [c.id, c.nameTh])], city, 'data-city aria-label="เมือง"');
    };
    const load = async () => {
      const mine = ++seq;
      body.classList.add('is-busy');
      try {
        const r = await adm(`/reports?range=${range}${city ? `&city=${city}` : ''}`);
        if (gone || mine !== seq) return;
        const first = !d;
        d = r;
        if (first) cities();
        draw();
      } catch (e) { if (!gone && mine === seq) body.innerHTML = note(`โหลดรายงานไม่ได้: ${problem(e)}`, 'warn'); }
      body.classList.remove('is-busy');
    };

    /* CSV of what the report shows: the months, then the cities, then who cancelled (UTF-8 with a BOM, so Excel reads Thai) */
    const csv = () => {
      const FEE_COLS = ['ค่าจองที่เก็บได้ (บาท นับวันที่จ่าย)', 'ค่าจองที่ต้องคืน (บาท นับวันที่บันทึก)', 'ค่าจองสุทธิ (บาท)'], feeCells = (f) => [f.collected, f.refunds, f.net];
      const q = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
      const lines = [['เดือน', 'การจอง', 'ยกเลิก', 'ค่าเช่า (บาท)', ...FEE_COLS], ...d.months.map((m) => [m.month, m.bookings, m.cancelled, Math.round(m.value), ...feeCells(m.fees)]), [],
        ['เมือง', 'ร้านที่เปิด', 'การจอง', 'ยกเลิก', 'ค่าเช่า (บาท)', ...FEE_COLS], ...d.byCity.map((c) => [c.nameTh, c.shops, c.bookings, c.cancelled, Math.round(c.value), ...feeCells(c.fees)]), [],
        ['ใครยกเลิก', 'ครั้ง'], ...WHO.map(([k, label]) => [label, d.cancel.who[k]]), ['ไม่มารับรถ (ไม่นับเป็นการยกเลิก)', d.cancel.noShow]];
      const blob = new Blob([`﻿${lines.map((l) => l.map(q).join(',')).join('\n')}`], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `รายงาน-${d.months[0]?.month || ''}-ถึง-${d.months.at(-1)?.month || ''}${city ? `-${d.cities.find((c) => c.id === city)?.nameTh || ''}` : ''}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };

    C.bindTabs(box.querySelector('[data-tabs]'), (n, v) => { tab = v; draw(); });
    C.bindSeg(box.querySelector('.cn-rep__filters'), (n, v) => { if (n === 'range') { range = v; load(); } });
    box.addEventListener('change', (e) => { if (e.target.matches('[data-city]')) { city = e.target.value; load(); } });
    box.querySelector('[data-csv]').addEventListener('click', () => d && csv());
    /* the line is drawn to the card's width: again when the page is resized */
    let t = 0;
    const onResize = () => { clearTimeout(t); t = setTimeout(() => { const l = body.querySelector('[data-line]'); if (l && d) l.innerHTML = rateLine(); }, 150); };
    addEventListener('resize', onResize);
    load();
    return () => { gone = true; removeEventListener('resize', onResize); };
  },
};
