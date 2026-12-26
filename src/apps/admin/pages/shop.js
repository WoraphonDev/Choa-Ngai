/* หลังบ้าน › ร้านเช่า › หน้าร้าน (#/shops/<id>, 0058, docs/CONTENT-AUDIT.md A5 A6, mockups A5 B and A6 C in
   output/design/shop-page-commission-reject). The shop on the left (who, how to reach them, the commission, what the
   team does to it), the tabs on the right: ภาพรวม (30 days in numbers, what waits, the latest history), ข้อมูลร้าน,
   รถ, ธุรกิจและภาษี, การจอง, การเงิน (the base commission and a promo for some days that goes back by itself), บันทึก.
   On a phone the card comes first, then the tabs. Buttons open in place: a drawer, a complaint's drawer, or the tab;
   only real links (a booking, the shop's public page) go somewhere else. Server: server/admin/shop-page.js. */
import * as C from '@gecko-ui-kit/components';
import { toast, drawer, modal } from '@gecko-ui-kit/overlays';
import { adm, satang, when, day, tagOf, SHOP, BOOKING, problem, askReason, who, note } from '../lib.js';
import { linkTo } from '../../shell.js';
import { esc, icon } from '../../../ui.js';
import { payoutsOpen } from '../../../payouts.js';
import { twoDecimals } from '../../../percent.js';
import { reviewHTML, businessBody, bindBusiness, partsWaiting, kv } from './shops.js';
import { criteriaHTML, lateHTML } from '../../../badge-view.js';
import { didText, failText } from './badges.js';
import { openCase, STATUS as CASE } from './cases.js';
import { T } from '../../../i18n.js';
import { choiceName, choicePairs } from '../../../data/choices.js';

/* contact channels: catalog.choices 'contact_channel' (0062, หลังบ้าน › รายการตัวเลือก); an old note keeps its channel's name */
const CH = new Proxy({}, { get: (_, k) => choiceName('contact_channel', k) });
const firstChannel = () => choicePairs('contact_channel')[0]?.[0] || 'note';
const pct = (r) => `${+(Number(r) * 100).toFixed(2)}%`;
const onDay = (iso) => day(`${iso}T12:00:00+07:00`);
const isAdmin = () => who.role === 'admin';
/* the history: what the team did to the shop, besides its own contact notes */
const ACTION = {
  'shop.create': ['สร้างร้านจากใบสมัคร', 'สถานะ'], 'shop.open': ['เปิดร้าน', 'สถานะ', 'good'], 'shop.return': ['ส่งกลับให้แก้ก่อนเปิด', 'สถานะ'],
  'shop.signal_talk': ['คุยกับร้านเรื่องสัญญาณ', 'สัญญาณ'], 'shop.signal_warn': ['เตือนร้าน', 'สัญญาณ', 'warn'],
  'shop.badge_given': ['ได้ป้ายร้านแนะนำ', 'ป้าย', 'good'], 'shop.badge_warned': [(h) => `เตือนเรื่องป้าย ยังไม่ผ่าน: ${failText(h.after?.failing)} · จะถอด ${onDay(h.after?.endsOn)}`, 'ป้าย', 'warn'],
  'shop.badge_cleared': ['กลับมาผ่านเกณฑ์ ล้างคำเตือน', 'ป้าย', 'good'], 'shop.badge_ended': [(h) => `ถอดป้ายตามเกณฑ์ ยังไม่ผ่าน: ${failText(h.after?.failing)}`, 'ป้าย', 'bad'],
  'shop.badge_removed': ['ทีมงานถอดป้าย', 'ป้าย', 'bad'], 'shop.badge_allowed': ['ยกเลิกการถอดป้าย', 'ป้าย', 'good'],
  'shop.suspend': ['ระงับร้าน', 'สถานะ', 'bad'], 'shop.reinstate': ['เปิดร้านอีกครั้ง', 'สถานะ', 'good'], 'shop.archive': ['ยกเลิกร้าน', 'สถานะ', 'bad'],
  'shop.commission': [(h) => `ค่าคอม ${h.before?.rate}% → ${h.after?.rate}%`, 'ค่าคอม'],
  'shop.commission_deal': [(h) => `ค่าคอมโปร ${h.after?.rate}% ${onDay(h.after?.startsOn)} – ${onDay(h.after?.endsOn)} แล้วกลับเป็น ${h.after?.base}%`, 'ค่าคอม'],
  'shop.commission_deal_cancel': [(h) => `ยกเลิกค่าคอมโปร ${h.before?.rate}%`, 'ค่าคอม'],
  'business.approve': ['อนุมัติบัญชีรับเงิน', 'บัญชีรับเงิน', 'good'], 'business.reject': ['ส่งบัญชีรับเงินกลับให้แก้', 'บัญชีรับเงิน'],
  'business.identity.approve': ['อนุมัติผู้ประกอบการ', 'ธุรกิจ', 'good'], 'business.identity.reject': ['ส่งข้อมูลผู้ประกอบการกลับให้แก้', 'ธุรกิจ'],
  'business.vat.approve': ['อนุมัติทะเบียน VAT', 'ธุรกิจ', 'good'], 'business.vat.reject': ['ส่งทะเบียน VAT กลับให้แก้', 'ธุรกิจ'],
  'photo.hide': ['ซ่อนรูปร้าน', 'รูป'],
  'shop.closing': [(h) => `หยุดรับจองใหม่ ปิดร้าน ${onDay(h.after?.closesOn)}`, 'สถานะ', 'bad'], 'shop.closing_cancel': ['ยกเลิกการปิดร้าน', 'สถานะ', 'good'],
  'shop.close': [(h) => `ปิดร้านถาวร${h.after?.cancelled ? ` ยกเลิก ${h.after.cancelled} การจอง` : ''}${h.after?.by === 'last_booking_over' ? ' (การจองสุดท้ายจบแล้ว)' : ''}`, 'สถานะ', 'bad'],
  'shop.reopen': ['เปิดร้านที่ปิดแล้วอีกครั้ง', 'สถานะ', 'good'],
};
/* ปิดร้านถาวร (0059): the reasons, and what the errors mean */
const CLOSE_SAY = { bikes_out: (e) => `มีรถออกอยู่ ${e.body?.count || ''} คัน ปิดทันทีไม่ได้ ใช้ "หยุดรับจองใหม่ แล้วปิดเอง"`,
  paying: (e) => `มีลูกค้ากำลังจ่ายเงิน ${e.body?.count || ''} รายการ รอสักครู่แล้วลองใหม่`, not_closable: () => 'ร้านนี้ปิดไม่ได้ในสถานะนี้ โหลดหน้าใหม่' };
const lineOf = (h) => {
  if (h.type === 'note') return `<li class="is-team"><i aria-hidden="true"></i><div>${esc(h.text)}<small>บันทึกการติดต่อ · ${CH[h.action] || ''} · ${esc(h.staff || 'ทีมงาน')} · ${when(h.createdAt)}</small></div></li>`;
  const [t, cat, tone = ''] = ACTION[h.action] || [h.action, 'สถานะ'];
  return `<li class="${tone ? `is-${tone}` : ''}"><i aria-hidden="true"></i><div>${typeof t === 'function' ? t(h) : t}${h.text ? ` · ${esc(h.text)}` : ''}
    <small>${cat} · ${esc(h.staff || 'ระบบ')} · ${when(h.createdAt)}</small></div></li>`;
};
const timeline = (rows) => (rows.length ? `<ul class="cn-shp__ev">${rows.map(lineOf).join('')}</ul>` : '<p class="cn-muted">ยังไม่มีความเคลื่อนไหว</p>');
const initials = (s) => {
  const en = (s.nameEn || '').trim().split(/\s+/).filter(Boolean);
  return esc(en.length ? en.slice(0, 2).map((w) => w[0]).join('').toUpperCase() : [...(s.nameTh || '?')][0]);
};
/* the promo that runs today, or the next one */
const dealsOf = (cm) => {
  const live = cm.deals.filter((d) => !d.archivedAt && d.endsOn >= cm.today).sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  return { running: live.find((d) => d.startsOn <= cm.today), next: live.find((d) => d.startsOn > cm.today), live };
};
const example = (from, to) => {
  const f = 1000 * from, t = 1000 * to;   // a ฿1,000 booking, in baht
  const b = (n) => `฿${(+n.toFixed(2)).toLocaleString('th-TH')}`;
  return `<div class="cn-shp__sum"><span>การจอง ฿1,000 · ค่าคอม</span><s>${b(f)}</s><b>${b(t)}</b><span>ร้านได้</span><s>${b(1000 - f)}</s><b>${b(1000 - t)}</b></div>`;
};
const KEEP = `<p class="cn-busy cn-busy--info">${icon('info')}<span>การจองที่มีอยู่แล้วใช้อัตราตอนจองเหมือนเดิม อัตราใหม่ใช้กับการจองที่สร้างตั้งแต่วันมีผล</span></p>`;
const tellBox = (label) => `<label class="cn-shp__tell">${C.chk(true, label, 'data-notify')}<span>${label}</span></label>`;
const PROBLEM = { same_rate: 'อัตรานี้เท่ากับอัตราปกติอยู่แล้ว', deal_overlap: 'ช่วงนี้ทับกับโปรที่ตั้งไว้แล้ว', starts_in_past: 'วันเริ่มต้องเป็นวันนี้หรือหลังจากนี้',
  bad_range: 'วันจบต้องไม่ก่อนวันเริ่ม และโปรยาวได้ไม่เกิน 1 ปี', deal_over: 'โปรนี้จบไปแล้ว' };
const say = (e) => (e.code === 'deal_overlap' && e.body?.startsOn ? `ช่วงนี้ทับกับโปร ${onDay(e.body.startsOn)} – ${onDay(e.body.endsOn)}` : PROBLEM[e.code] || problem(e));

export default {
  /* the shop first (route.data), so its name is the page's title; a shop that is not there shows below */
  load: (route) => adm(`/shops/${encodeURIComponent(route.params.id)}/page`).catch((e) => ({ missing: e.code || 'error' })),
  head: (sub, app, route) => ({ eyebrow: 'หลังบ้าน › <a href="#/shops">ร้านเช่า</a>', title: route?.data?.shop?.nameTh || 'หน้าร้าน',   // plain text: the shell escapes the title (QA M2)
    sub: route?.data?.shop ? `${esc(route.data.shop.nameEn || '')}${route.data.shop.nameEn ? ' · ' : ''}${esc(route.data.shop.city)} · /shop/${esc(route.data.shop.slug)}` : '' }),
  body: () => '<div class="cn-shpwrap" data-shop><p class="cn-loading">กำลังโหลด…</p></div>',
  mount(el, sub, app, route) {
    const box = el.querySelector('[data-shop]');
    const id = route.params.id;
    let s = null, tab = route.query?.get('tab') === 'badge' ? 'badge' : 'over', gone = false;
    const cache = {};   // what a tab loaded: setup, business, bookings

    const tabsOf = () => [['over', 'ภาพรวม'], ['info', 'ข้อมูลร้าน'], ['bikes', 'รถ', s.fleet.units], ['biz', 'ธุรกิจและภาษี'],
      ['book', 'การจอง', s.kpi.upcoming || undefined], ['money', 'การเงิน'], ['badge', 'ป้าย'], ['notes', 'บันทึก', s.notesCount || undefined]];

    const cardHTML = () => {
      const sh = s.shop, owner = s.owners.find((o) => o.role === 'owner') || s.owners[0], { running, next } = dealsOf(s.commission);
      const rate = `ค่าคอม <b>${pct(sh.commissionRate)}</b>${running ? ` · ตอนนี้โปร <b>${pct(running.rate)}</b> ถึง ${onDay(running.endsOn)}` : next ? ` → ${pct(next.rate)} ตั้งแต่ ${onDay(next.startsOn)}` : ''}`;
      return `<aside class="gk-card cn-shp__card">
        <div class="cn-shp__who">${sh.photo ? `<img class="cn-shp__logo" src="${esc(sh.photo)}" alt="">` : `<span class="cn-shp__logo">${initials(sh)}</span>`}
          <div><b>${esc(sh.nameTh)}</b><small class="cn-muted">${esc(sh.nameEn || '')}${sh.nameEn ? ' · ' : ''}${esc(sh.city)}</small></div></div>
        <div class="cn-shp__tags">${sh.status === 'closing' ? C.tag(`กำลังปิด · ${onDay(sh.closesOn)}`, 'warn') : tagOf(SHOP, sh.status)}${sh.isRecommended ? C.tag('ร้านแนะนำ', 'warn') : ''}${sh.isPreferred ? C.tag('โปรแกรมเดิม 15%') : ''}${partsWaiting(sh) ? C.tag('ธุรกิจรอตรวจ', 'warn') : payoutsOpen() && sh.payoutStatus === 'approved' ? C.tag('บัญชีรับเงินผ่าน', 'good') : ''}${sh.vatStatus === 'approved' ? C.tag('จด VAT', 'good') : ''}</div>
        <div class="cn-shp__lines">
          ${owner ? `<span>${icon('user')}<span>${esc(owner.displayName || '—')} (${owner.role === 'owner' ? 'เจ้าของ' : 'ทีมร้าน'})</span></span>` : ''}
          ${sh.phone ? `<span>${icon('phone')}<a href="tel:${esc(sh.phone)}">${esc(sh.phone)}</a></span>` : ''}
          ${(sh.email || owner?.email) ? `<span>${icon('mail')}<a href="mailto:${esc(sh.email || owner.email)}">${esc(sh.email || owner.email)}</a></span>` : ''}
          <span>${icon('pin')}<span>${esc([sh.areaName, sh.city].filter(Boolean).join(' '))}</span></span>
          <span>${icon('wallet')}<span>${rate}</span></span></div>
        ${closeBox(sh)}
        <div class="cn-shp__btns">
          ${C.btn('บันทึกการติดต่อ', { icon: 'edit', variant: 'primary', attrs: 'data-act="note"' })}
          ${sh.status === 'active' ? `<a class="gk-btn" href="${linkTo('customer', `search/${sh.slug}`)}" target="_blank" rel="noopener">${icon('external')}<span>หน้าร้าน</span></a>` : ''}
          ${isAdmin() ? C.btn('เปลี่ยนค่าคอม', { icon: 'wallet', attrs: 'data-act="rate"' }) : ''}
          ${isAdmin() && sh.status === 'active' ? C.btn('ระงับร้าน', { variant: 'danger', attrs: 'data-act="suspend"' }) : ''}
          ${isAdmin() && sh.status === 'suspended' ? C.btn('เปิดร้านอีกครั้ง', { variant: 'primary', attrs: 'data-act="reinstate"' }) : ''}
          ${isAdmin() && ['active', 'suspended'].includes(sh.status) ? C.btn('ปิดร้านถาวร', { variant: 'ghost', icon: 'lock', attrs: 'data-act="close"' }) : ''}</div>
        <small class="cn-muted">${sh.listedAt ? `เปิดเมื่อ ${day(sh.listedAt)}` : `สร้างเมื่อ ${day(sh.createdAt)} · ยังไม่เปิด`}</small></aside>`;
    };

    /* a closing or closed shop: when, why, and the way back (admins) */
    const closeBox = (sh) => {
      if (sh.status === 'closing') return `<div class="cn-shp__closing"><b>${icon('lock')}หยุดรับจองใหม่แล้ว ปิด ${onDay(sh.closesOn)}</b>
        <small>เหลือการจอง ${s.live.live} รายการ${s.live.out ? ` · รถออกอยู่ ${s.live.out} คัน` : ''} · ร้านปิดเองเมื่อการจองสุดท้ายจบ</small>
        ${sh.closeReason ? `<small>เหตุผล: ${esc(sh.closeReason)}</small>` : ''}
        ${isAdmin() ? C.btn('ยกเลิกการปิด', { size: 'sm', attrs: 'data-act="unclose"' }) : ''}</div>`;
      if (sh.status === 'closed') return `<div class="cn-shp__closing is-closed"><b>${icon('lock')}ปิดถาวรแล้ว${sh.closedAt ? ` · ${day(sh.closedAt)}` : ''}</b>
        ${sh.closeReason ? `<small>เหตุผล: ${esc(sh.closeReason)}</small>` : ''}
        ${isAdmin() ? C.btn('เปิดร้านอีกครั้ง', { size: 'sm', attrs: 'data-act="reopen"' }) : ''}</div>`;
      return '';
    };

    /* ---------- the tabs ---------- */
    const todoHTML = () => {
      const sh = s.shop, { running, next } = dealsOf(s.commission), items = [];
      for (const x of s.complaints) items.push(`<button type="button" data-case="${esc(x.refNo)}">${icon('flag')}<span><b>เรื่องร้องเรียน ${esc(x.refNo)} ${CASE[x.status]?.[0] || ''}</b><small>${esc(x.title)}${x.dueAt ? ` · ครบกำหนด ${day(x.dueAt)}` : ''}</small></span>${icon('chevR')}</button>`);
      if (s.kpi.overbooked) items.push(`<a href="#/bookings?shop=${esc(sh.slug)}&status=overbooked">${icon('alert')}<span><b>จองซ้อน ${s.kpi.overbooked} รายการ</b><small>ร้านต้องหารถทดแทนหรือยกเลิก</small></span>${icon('chevR')}</a>`);
      const tax = s.expiring.filter((b) => b.what === 'tax'), ins = s.expiring.filter((b) => b.what === 'insurance');
      for (const [list, what] of [[tax, 'ภาษีรถ'], [ins, 'ประกันรถ']]) {
        if (list.length) items.push(`<button type="button" data-go="bikes">${icon('alert')}<span><b>${what} ${list.length} คันหมดใน 30 วัน</b><small>${list.slice(0, 3).map((b) => `${esc(b.plateNo)} ${esc(b.plateProvince)}`).join(' · ')}${list.length > 3 ? ' …' : ''}</small></span>${icon('chevR')}</button>`);
      }
      const deal = running || next;
      if (deal) items.push(`<button type="button" data-go="money">${icon('calendar')}<span><b>ค่าคอมโปร ${pct(deal.rate)} ${onDay(deal.startsOn)} – ${onDay(deal.endsOn)}</b><small>${running ? 'ใช้อยู่ตอนนี้ · ' : ''}แล้วกลับเป็น ${pct(sh.commissionRate)} เอง</small></span>${icon('chevR')}</button>`);
      if (sh.status === 'closing') items.push(`<button type="button" data-go="book">${icon('lock')}<span><b>ร้านกำลังปิด · ${onDay(sh.closesOn)}</b><small>เหลือการจอง ${s.live.live} รายการ ดูแลให้จบก่อนร้านปิด</small></span>${icon('chevR')}</button>`);
      const wait = partsWaiting(sh);
      if (wait) items.push(`<button type="button" data-go="biz">${icon('wallet')}<span><b>รอตรวจ: ${wait}</b><small>${payoutsOpen() && sh.payoutStatus === 'submitted' ? 'เงินออนไลน์โอนให้ร้านได้หลังอนุมัติบัญชีรับเงิน' : 'ร้านได้อีเมลเมื่อตรวจเสร็จ'}</small></span>${icon('chevR')}</button>`);
      if (sh.status === 'pending' && sh.openRequestedAt) items.push(`<button type="button" data-go="info">${icon('send')}<span><b>ร้านส่งให้ตรวจเพื่อเปิด</b><small>ส่งเมื่อ ${when(sh.openRequestedAt)} · ตรวจและเปิดได้ที่หน้ารายชื่อร้าน</small></span>${icon('chevR')}</button>`);
      return { n: items.length, html: items.length ? `<div class="cn-shp__todo">${items.join('')}</div>` : '<p class="cn-muted">ไม่มีงานค้าง</p>' };
    };
    const kpiHTML = () => {
      const k = s.kpi, diff = k.bookings - k.bookingsBefore, rate = k.bookings ? (k.shopCancels / k.bookings) * 100 : 0, max = (k.cancelMax ?? 0.03) * 100;   // ค่าตั้งค่ากลาง › เกณฑ์หลังบ้าน (0066)
      return `<div class="cn-shp__kpis">
        <div class="cn-shp__kpi"><span>จอง 30 วัน</span><b>${k.bookings}</b><small class="${diff > 0 ? 'is-up' : ''}">${diff === 0 ? 'เท่าเดือนก่อน' : `${diff > 0 ? '+' : ''}${diff} จากเดือนก่อน`}</small></div>
        <div class="cn-shp__kpi"><span>ยอดจอง 30 วัน</span><b>${satang(k.sales)}</b><small>ค่าคอม ${satang(k.commission)}${Number(k.extended) ? ` · ค่าเช่าส่วนต่อ ${satang(k.extended)}` : ''}</small></div>
        <div class="cn-shp__kpi"><span>ร้านยกเลิก 30 วัน</span><b>${k.shopCancels}</b><small class="${rate > max ? 'is-bad' : ''}">${rate.toFixed(1)}% · เกณฑ์ไม่เกิน ${+max.toFixed(1)}%</small></div>
        <div class="cn-shp__kpi"><span>คะแนนรีวิว</span><b>${s.shop.reviewScore == null || !s.shop.reviewCount ? '–' : Number(s.shop.reviewScore).toFixed(1)}</b><small>${s.shop.reviewCount} รีวิว</small></div></div>`;
    };
    const noteForm = (where) => `<form class="cn-shp__note" data-form="note" data-where="${where}" novalidate>
      ${C.seg('channel', choicePairs('contact_channel'), firstChannel(), { size: 'sm' })}
      <textarea class="gk-input" name="body" rows="2" maxlength="1000" required placeholder="คุยเรื่องอะไร ตกลงอะไรไว้ เช่น แจ้งเรื่อง C-1042 ให้ส่งรูปตอนรับคืนภายใน 19 ธ.ค." aria-label="บันทึกการติดต่อ"></textarea>
      <p class="cn-bad" data-err hidden></p><div class="cn-shp__acts">${C.btn('บันทึก', { size: 'sm', variant: 'primary', attrs: 'data-submit' })}</div></form>`;

    const bar = (cm) => {   // the next five months, with today's line and each promo on it
      const start = new Date(`${cm.today}T00:00:00Z`), span = 150, at = (iso) => (new Date(`${iso}T00:00:00Z`) - start) / 864e5;
      const months = Array.from({ length: 5 }, (_, i) => new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i + 1, 1)))
        .filter((m) => (m - start) / 864e5 >= 12 && (m - start) / 864e5 <= span - 8);   // month starts, not crowding "today" or the end
      const deals = dealsOf(cm).live.filter((d) => at(d.startsOn) < span).map((d) => {
        const l = Math.max(0, at(d.startsOn)), r = Math.min(span, at(d.endsOn) + 1);
        return `<i class="is-deal" style="left:${(l / span) * 100}%;width:${Math.max(2, ((r - l) / span) * 100)}%" title="${pct(d.rate)} · ${onDay(d.startsOn)} – ${onDay(d.endsOn)}">${pct(d.rate)} · ${onDay(d.startsOn)} – ${onDay(d.endsOn)}</i>`;
      }).join('');
      return `<div class="cn-shp__bar" role="img" aria-label="ช่วงโปรค่าคอมห้าเดือนข้างหน้า"><i class="is-base">อัตราปกติ ${pct(s.shop.commissionRate)}</i>${deals}<span class="cn-shp__now" style="left:0"></span></div>
        <div class="cn-shp__ticks"><span style="left:0">วันนี้</span>${months.map((m) => `<span style="left:${(at(m.toISOString().slice(0, 10)) / span) * 100}%"${at(m.toISOString().slice(0, 10)) < 26 ? ' data-near' : ''}>${m.toLocaleDateString('th-TH', { month: 'short' })}</span>`).join('')}</div>`;
    };
    const rateHistory = () => {
      const cm = s.commission, rows = [];
      for (const d of cm.deals) {
        const live = !d.archivedAt && d.endsOn >= cm.today;
        rows.push({ at: d.startsOn, live, html: `<li class="${live ? 'is-next' : 'is-dim'}"><b>${pct(d.rate)}</b><span>${onDay(d.startsOn)} – ${onDay(d.endsOn)} · โปร${d.archivedAt ? ' · ยกเลิกแล้ว' : d.endsOn < cm.today ? ' · จบแล้ว' : d.startsOn <= cm.today ? ' · ใช้อยู่' : ''}
          <small>${esc(d.reason)} · ${esc(d.staff || 'ทีมงาน')} · ${day(d.createdAt)}</small></span>${live && isAdmin() ? C.btn('ยกเลิก', { size: 'sm', variant: 'ghost', attrs: `data-cancel-deal="${esc(d.id)}"` }) : '<span></span>'}</li>` });
      }
      for (const c of cm.changes) {
        rows.push({ at: c.createdAt.slice(0, 10), html: `<li><b>${c.after?.rate}%</b><span>อัตราปกติ ตั้งแต่ ${day(c.createdAt)} (เดิม ${c.before?.rate}%)<small>${esc(c.reason || '')} · ${esc(c.staff || 'ทีมงาน')}</small></span><span></span></li>` });
      }
      const since = cm.changes[0]?.createdAt || s.shop.listedAt || s.shop.createdAt;
      rows.sort((a, b) => b.at.localeCompare(a.at));
      return `<ul class="cn-shp__rates">${rows.filter((r) => r.live).map((r) => r.html).join('')}<li class="is-base"><b>${pct(s.shop.commissionRate)}</b><span>อัตราปกติ ตั้งแต่ ${day(since)}${cm.changes.length ? '' : '<small>อัตราตั้งต้นตอนเปิดร้าน</small>'}</span>${C.tag(cm.now === Number(s.shop.commissionRate) ? 'ใช้อยู่' : 'พักไว้ระหว่างโปร', cm.now === Number(s.shop.commissionRate) ? 'good' : '')}</li>
        ${rows.filter((r) => !r.live).map((r) => r.html).join('')}</ul>`;
    };
    const moneyHTML = () => {
      const cm = s.commission, base = Number(s.shop.commissionRate), dayAfter = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
      /* the first free day: tomorrow, or the day after the last promo still to come, so the form does not start on an overlap */
      const tomorrow = dealsOf(cm).live.reduce((d, x) => (x.endsOn >= d ? dayAfter(x.endsOn) : d), dayAfter(cm.today));
      return `<div class="cn-shp__cols">
        <section class="gk-card cn-shp__sec"><header><div><h2 class="cn-h3">ค่าคอมของร้าน</h2><small class="cn-muted">อัตราปกติ และโปรโมชันชั่วคราวที่กลับเป็นอัตราปกติเอง</small></div></header>
          <div class="cn-shp__base"><span class="cn-muted">อัตราปกติ</span><span><b>${pct(base)}</b>${isAdmin() ? C.btn('เปลี่ยน', { size: 'sm', variant: 'ghost', icon: 'edit', attrs: 'data-act="rate"' }) : ''}</span></div>
          ${cm.now !== base ? `<p class="cn-busy cn-busy--info">${icon('info')}<span>ตอนนี้การจองใหม่ใช้ค่าคอมโปร <b>${pct(cm.now)}</b></span></p>` : ''}
          <div class="gk-field"><span>ช่วงโปรโมชัน</span>${bar(cm)}</div>
          ${isAdmin() ? `<form class="cn-shp__deal" data-form="deal" novalidate>
            <div class="cn-shp__row"><label class="gk-field"><span>อัตราโปร</span><span class="cn-shp__pct"><input class="gk-input" name="rate" type="number" inputmode="decimal" min="0" max="50" step="0.5" value="${Math.max(0, +(base * 100 - 2).toFixed(2))}" required></span></label>
              <label class="gk-field"><span>ตั้งแต่</span><input class="gk-input" type="date" name="startsOn" min="${cm.today}" value="${tomorrow}" required></label>
              <label class="gk-field"><span>ถึง</span><input class="gk-input" type="date" name="endsOn" min="${cm.today}" required></label></div>
            <label class="gk-field"><span>เหตุผล (บันทึกในประวัติ และส่งให้ร้านในอีเมล)</span><input class="gk-input" name="reason" minlength="5" maxlength="300" required placeholder="เช่น โปรร้านคู่ค้า ไตรมาสแรก ยอดเกิน 40 การจองต่อเดือน"></label>
            <div data-example>${example(base, Math.max(0, base - 0.02))}</div>
            ${tellBox('ส่งอีเมลแจ้งเจ้าของร้าน (อัตราโปรและวันที่)')}
            <p class="cn-bad" data-err hidden></p>
            <div class="cn-shp__acts">${C.btn('ตั้งโปรโมชัน', { variant: 'primary', icon: 'check', attrs: 'data-submit' })}</div></form>`
            : `<p class="cn-muted">เปลี่ยนค่าคอมและตั้งโปรได้เฉพาะทีมงานระดับ admin</p>`}</section>
        <section class="gk-card cn-shp__sec"><header><h2 class="cn-h3">ประวัติค่าคอม</h2></header>${rateHistory()}${KEEP}
          <small class="cn-muted">ยอดค่าคอมทุกร้านดูได้ที่ <a href="#/commission">รายงานค่าคอมมิชชัน</a></small></section></div>`;
    };
    /* ป้ายร้านแนะนำ (0102): the shop's numbers as of now, and what the team may do */
    const badgeHTML = (d) => `<section class="gk-card cn-shp__sec"><header><div><h2 class="cn-h3">ป้ายร้านแนะนำ</h2><small class="cn-muted">ผลงาน ${d.limits.days} วัน ไม่นับการจองและแชตของคนในทีมร้าน</small></div>
        ${d.removedAt ? C.tag('ทีมงานถอด', 'bad') : d.warnedAt ? C.tag(`จะถอด ${onDay(d.endsOn)}`, 'warn') : d.has ? C.tag('มีป้าย', 'good') : C.tag('ยังไม่มีป้าย')}${d.plus ? ` ${C.tag('พลัส', 'accent')}` : ''}</header>
        ${d.removedAt ? note(`ทีมงานถอดเมื่อ ${when(d.removedAt)}${d.removedBy ? ` โดย ${esc(d.removedBy)}` : ''}: ${esc(d.removedReason)} · ร้านไม่ได้ป้ายคืนเองจนกว่าจะยกเลิกการถอด`, 'warn') : ''}
        ${d.has && !d.shown ? note(d.on ? 'ลูกค้าไม่เห็นป้าย เพราะร้านถูกพักหรือกำลังปิด' : 'ลูกค้าไม่เห็นป้าย เพราะปิดป้ายทั้งระบบอยู่') : ''}
        ${criteriaHTML(d, T)}
        <div class="cn-badge__acts">${d.removedAt ? '' : C.btn('ตรวจตอนนี้', { icon: 'refresh', attrs: 'data-badge="check"' })}
          ${isAdmin() && d.removedAt ? C.btn('ยกเลิกการถอด', { attrs: 'data-badge="allow"' }) : ''}${isAdmin() && !d.removedAt && d.has ? C.btn('ถอดป้าย', { variant: 'danger', attrs: 'data-badge="remove"' }) : ''}</div>
        ${lateHTML(d, T, { when })}</section>`;
    const badgeAct = async (what, b) => {
      const why = what === 'check' ? '' : await askReason(what === 'remove'
        ? { title: `ถอดป้ายของ ${s.shop.nameTh}?`, ok: 'ถอดป้าย', danger: true, placeholder: 'เช่น ชวนลูกค้าโอนเงินนอกระบบหลายครั้ง',
          body: C.raw('<p>ป้ายหายทันที และร้านไม่ได้คืนเองจนกว่าทีมงานจะยกเลิกการถอด <b>เจ้าของร้านเห็นเหตุผลนี้ตามที่พิมพ์</b> ทางอีเมลและกระดิ่ง</p>') }
        : { title: `ยกเลิกการถอดป้ายของ ${s.shop.nameTh}?`, ok: 'ยกเลิกการถอด', placeholder: 'เช่น ร้านแก้ไขแล้ว คุยกับเจ้าของแล้ว', body: C.raw('<p>ถ้าร้านผ่านเกณฑ์ครบ ร้านได้ป้ายในไม่กี่นาที</p>') });
      if (why == null) return;
      b.disabled = true;
      try {
        const r = await adm(`/shops/${id}/badge/${what}`, { method: 'POST', body: what === 'check' ? undefined : { reason: why } });
        cache.badge = r.badge || r; s = await adm(`/shops/${id}/page`); draw();
        toast(what === 'check' ? `ตรวจแล้ว · ${didText(r.did)}` : what === 'remove' ? 'ถอดป้ายแล้ว' : 'ยกเลิกการถอดแล้ว', { icon: 'check' });
      } catch (x) { b.disabled = false; toast(problem(x), { warn: true }); }
    };
    const bookingRow = (b) => `<a class="cn-shp__bk" href="#/bookings/${esc(b.refNo)}"><span><b>${esc(b.refNo)}</b><small>${esc(b.rider || b.guest || '—')} · รับรถ ${when(b.pickAt)} · ${b.rentalDays} วัน</small></span>
      <span>${tagOf(BOOKING, b.status)}<small>${satang(b.totalAmount)}</small></span></a>`;

    const tabHTML = () => {
      if (tab === 'over') {
        const todo = todoHTML();
        return `${kpiHTML()}
          <section class="gk-card cn-shp__sec"><header><h2 class="cn-h3">งานที่ค้างของร้านนี้</h2>${todo.n ? `<small class="cn-muted">${todo.n} เรื่อง</small>` : ''}</header>${todo.html}</section>
          <section class="gk-card cn-shp__sec"><header><div><h2 class="cn-h3">ความเคลื่อนไหวล่าสุด</h2><small class="cn-muted">บันทึกการติดต่อ สถานะ และค่าคอม ร้านไม่เห็นส่วนนี้</small></div></header>
            ${timeline(s.history.slice(0, 5))}${s.history.length > 5 ? C.btn(`ดูทั้งหมด ${s.history.length} รายการ`, { size: 'sm', variant: 'ghost', attrs: 'data-go="notes"' }) : ''}</section>`;
      }
      if (tab === 'notes') return `<section class="gk-card cn-shp__sec"><header><div><h2 class="cn-h3">บันทึกและประวัติ</h2><small class="cn-muted">ร้านไม่เห็นบันทึกของทีมงาน</small></div></header>${noteForm('tab')}${timeline(s.history)}
        <a class="cn-adm__more" href="#/audit?shop=${esc(s.shop.id)}">ประวัติทั้งหมดของร้านนี้ (ร้าน ลูกค้า และทีมงาน) ${icon('arrowR')}</a></section>`;
      if (tab === 'money') return moneyHTML();
      if (tab === 'badge') return cache.badge ? badgeHTML(cache.badge) : '<p class="cn-loading">กำลังโหลด…</p>';
      if (tab === 'info') return cache.setup ? `<section class="gk-card cn-shp__sec">${reviewHTML(cache.setup)}</section>` : '<p class="cn-loading">กำลังโหลด…</p>';
      if (tab === 'bikes') {
        if (!cache.setup) return '<p class="cn-loading">กำลังโหลด…</p>';
        const lines = cache.setup.lines;
        return `<section class="gk-card cn-shp__sec"><header><h2 class="cn-h3">รุ่นรถและราคา</h2><small class="cn-muted">${s.fleet.models} รุ่น · ${s.fleet.units} คัน</small></header>
          ${lines.length ? kv(lines.map((l) => [esc(l.modelName), `${l.units} คัน · ${satang(l.basePricePerDay)}/วัน`])) : '<p class="cn-muted">ยังไม่มีรุ่นรถ</p>'}</section>
          <section class="gk-card cn-shp__sec"><header><div><h2 class="cn-h3">ภาษีและประกันใกล้หมด</h2><small class="cn-muted">ภายใน 30 วัน ร้านได้อีเมลเตือนแล้ว</small></div></header>
          ${s.expiring.length ? kv(s.expiring.map((b) => [`${esc(b.plateNo)} ${esc(b.plateProvince)}`, `${b.what === 'tax' ? 'ภาษี' : 'ประกัน'}หมด ${onDay(b.day)}`])) : '<p class="cn-muted">ไม่มีคันที่ใกล้หมด</p>'}</section>`;
      }
      if (tab === 'biz') {
        if (!cache.business) return '<p class="cn-loading">กำลังโหลด…</p>';
        return `<div data-bizbox>${businessBody(cache.business)}</div>`;
      }
      if (tab === 'book') {
        if (!cache.bookings) return '<p class="cn-loading">กำลังโหลด…</p>';
        const r = cache.bookings;
        return `<section class="gk-card cn-shp__sec"><header><div><h2 class="cn-h3">การจองล่าสุด</h2><small class="cn-muted">${r.total.toLocaleString('th-TH')} รายการ · รอรับรถ ${s.kpi.upcoming}</small></div>
          <a class="gk-btn gk-btn--sm gk-btn--ghost" href="#/bookings?shop=${esc(s.shop.slug)}">${icon('book')}<span>ค้นการจองของร้านนี้</span></a></header>
          ${r.bookings.length ? `<div class="cn-shp__bks">${r.bookings.map(bookingRow).join('')}</div>` : '<p class="cn-muted">ยังไม่มีการจอง</p>'}</section>`;
      }
      return '';
    };

    /* what a tab needs from the server, once */
    const need = async () => {
      try {
        if ((tab === 'info' || tab === 'bikes') && !cache.setup) cache.setup = await adm(`/shops/${id}/setup`);
        else if (tab === 'biz' && !cache.business) cache.business = await adm(`/shops/${id}/business`);
        else if (tab === 'badge' && !cache.badge) cache.badge = await adm(`/shops/${id}/badge`);
        else if (tab === 'book' && !cache.bookings) cache.bookings = await adm(`/bookings?shop=${encodeURIComponent(s.shop.slug)}&limit=15`);
        else return;
      } catch (e) { if (!gone) box.querySelector('[data-tab]').innerHTML = note(`โหลดไม่ได้: ${problem(e)}`, 'warn'); return; }
      if (!gone) drawTab();
    };
    const drawTabsBar = () => {
      const t = box.querySelector('[data-tabs]');
      t.innerHTML = C.tabs(tabsOf(), tab, { name: 'shoptab' });
      C.bindTabs(t, (n, v) => { tab = v; drawTab(); });
    };
    const drawTab = () => {
      drawTabsBar();
      const body = box.querySelector('[data-tab]');
      body.innerHTML = tabHTML();
      bindTab(body);
      need();
    };
    const draw = () => {
      box.innerHTML = `<div class="cn-shp">${cardHTML()}<div class="cn-shp__main"><div class="cn-shp__tabs" data-tabs></div><div class="cn-shp__body" data-tab></div></div></div>`;
      box.querySelector('.cn-shp__card').addEventListener('click', act);
      drawTab();
    };
    const load = async () => { const r = await adm(`/shops/${id}/page`); if (!gone) { s = r; draw(); } };
    /* the business tab after a decision: everything fetched first, then drawn at once, so the page keeps its place */
    const redraw = async () => {
      try { const [r, d] = await Promise.all([adm(`/shops/${id}/page`), adm(`/shops/${id}/business`)]); if (!gone) { s = r; cache.business = d; draw(); } } catch (e) { toast(problem(e), { warn: true }); }
    };
    const reload = async () => { Object.keys(cache).forEach((k) => delete cache[k]); await load(); };

    /* ---------- in place: notes, the base rate, suspending ---------- */
    async function act(e) {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const what = b.dataset.act, sh = s.shop;
      if (what === 'note') {
        drawer({ title: 'บันทึกการติดต่อ', sub: `${sh.nameTh} · ร้านไม่เห็นบันทึกนี้`, body: C.raw(noteForm('drawer')),
          onMount: (el2, close) => bindNote(el2.querySelector('[data-form="note"]'), close) });
      } else if (what === 'rate') {
        const base = Number(sh.commissionRate);
        drawer({ title: 'เปลี่ยนค่าคอมของร้าน', sub: `${sh.nameTh} · ตอนนี้ ${pct(base)}`,
          body: C.raw(`<form class="cn-shp__deal" data-form="rate" novalidate>
            <label class="gk-field"><span>อัตราปกติใหม่</span><span class="cn-shp__pct"><input class="gk-input" name="rate" type="number" inputmode="decimal" min="0" max="50" step="0.5" value="${+(base * 100).toFixed(2)}" required></span>
              <small class="cn-muted">มีผลทันทีกับการจองใหม่ ถ้าอยากลดช่วงหนึ่งแล้วกลับเอง ใช้ "ตั้งโปรโมชัน" ในแท็บการเงิน</small></label>
            <label class="gk-field"><span>เหตุผล (บันทึกในประวัติ และส่งให้ร้านในอีเมล)</span><textarea class="gk-input" name="reason" rows="2" minlength="5" maxlength="300" required placeholder="เช่น ยอดเกิน 40 การจองต่อเดือน 3 เดือนติด ตามข้อตกลงร้านคู่ค้า"></textarea></label>
            <div data-example>${example(base, base)}</div>${tellBox('ส่งอีเมลแจ้งเจ้าของร้าน (อัตราใหม่)')}${KEEP}
            <p class="cn-bad" data-err hidden></p>
            <div class="cn-shp__acts">${C.btn('ไม่เปลี่ยน', { attrs: 'data-close' })}${C.btn('เปลี่ยนตั้งแต่ตอนนี้', { variant: 'primary', icon: 'check', attrs: 'data-submit' })}</div></form>`),
          onMount: (el2, close) => bindRate(el2.querySelector('[data-form="rate"]'), close) });
      } else if (what === 'close') {
        closeShop();
      } else if (what === 'unclose' || what === 'reopen') {
        const back = what === 'unclose';
        const why = await askReason({ title: back ? `ยกเลิกการปิด ${sh.nameTh}?` : `เปิด ${sh.nameTh} อีกครั้ง?`, ok: 'เปิดรับจองอีกครั้ง',
          placeholder: back ? 'เช่น เจ้าของเปลี่ยนใจ จะให้เช่าต่อ' : 'เช่น เจ้าของกลับมาเปิดร้าน ตรวจข้อมูลร้านใหม่แล้ว',
          body: C.raw('<p>ร้านกลับมาอยู่ในผลค้นหาและรับจองได้ทันที เจ้าของร้านได้อีเมล และทีมร้านได้แจ้งเตือนในกระดิ่ง</p>') });
        if (!why) return;
        try { await adm(`/shops/${id}/${back ? 'close' : 'reopen'}`, { method: back ? 'DELETE' : 'POST', body: { reason: why } }); toast('ร้านกลับมารับจองแล้ว', { icon: 'check' }); await reload(); } catch (x) { toast(problem(x), { warn: true }); }
      } else if (what === 'suspend' || what === 'reinstate') {
        const off = what === 'suspend';
        const why = await askReason(off ? {
          title: `ระงับ ${sh.nameTh}?`, ok: 'ระงับร้าน', danger: true, placeholder: 'เช่น ยกเลิกการจองซ้ำหลายครั้ง ลูกค้าร้องเรียนเรื่องมัดจำ',
          body: C.raw(`<p>ร้านจะหายจากผลค้นหาและหน้าร้าน และรับการจองใหม่ไม่ได้ ${s.kpi.upcoming ? `<b>การจองที่รอรับรถ ${s.kpi.upcoming} รายการยังอยู่</b> ทีมควรโทรแจ้งลูกค้าและร้าน` : 'ตอนนี้ไม่มีการจองที่รอรับรถ'}</p>
            <p><b>ร้านจะเห็นเหตุผลนี้ตามที่พิมพ์</b> ในแถบแจ้งของเว็บร้าน กระดิ่งของทีมร้าน และอีเมลถึงเจ้าของร้าน</p>`),
        } : { title: `เปิด ${sh.nameTh} อีกครั้ง?`, ok: 'เปิดร้าน', placeholder: 'เช่น ร้านแก้ไขแล้ว ตรวจเอกสารใหม่ผ่าน',
          body: C.raw('<p>ร้านจะกลับมาอยู่ในผลค้นหาและรับการจองได้ทันที ทีมร้านได้รับแจ้งทางกระดิ่ง และเจ้าของร้านได้อีเมล</p>') });
        if (!why) return;
        try { await adm(`/shops/${id}/status`, { method: 'PUT', body: { status: off ? 'suspended' : 'active', reason: why } }); toast(off ? 'ระงับร้านแล้ว' : 'เปิดร้านแล้ว', { icon: 'check' }); await reload(); } catch (x) { toast(problem(x), { warn: true }); }
      }
    }

    /* ปิดร้านถาวร (A10 B): stop new bookings and close after the last one, or close now and cancel what is waiting */
    function closeShop() {
      const sh = s.shop, l = s.live, reasons = s.closeReasons;
      let mode = l.live ? 'wind_down' : 'now', reason = reasons.owner ? 'owner' : Object.keys(reasons)[0];
      const today = s.commission.today, last = l.lastReturn && l.lastReturn > today ? l.lastReturn : today;
      const months = () => {   // the month starts between today and the closing day, for the bar under it
        const a = new Date(`${today}T00:00:00Z`), b = new Date(`${last}T00:00:00Z`), span = (b - a) / 864e5 || 1, out = [];
        for (let m = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 1)); m < b; m.setUTCMonth(m.getUTCMonth() + 1)) {
          const at = (m - a) / 864e5 / span;
          if (at > 0.14 && at < 0.82) out.push(`<span style="left:${at * 100}%">${m.toLocaleDateString('th-TH', { month: 'short' })}</span>`);
        }
        return out.join('');
      };
      const opt = (k, title, sub, off) => `<button type="button" class="cn-rv__opt ${mode === k ? 'is-on' : ''}" data-mode="${k}" aria-pressed="${mode === k}"${off ? ' disabled' : ''}><span class="cn-rv__radio"></span><span><b>${title}</b><small>${sub}</small></span></button>`;
      const complaints = s.complaints.length ? `<p class="cn-busy">${icon('info')}<span>เรื่องร้องเรียนที่เปิดอยู่ ${s.complaints.map((x) => esc(x.refNo)).join(', ')} ดูแลต่อได้หลังปิดร้าน</span></p>` : '';
      const sideHTML = () => (mode === 'wind_down'
        ? `<div class="cn-cls__side"><small class="cn-muted">ระหว่างกำลังปิด</small><ul>
            <li>ร้านหายจากผลค้นหาและรับจองใหม่ไม่ได้ ลูกค้าเดิมยังเปิดดูการจองของตัวเองได้</li>
            <li>ร้านยังส่งมอบ รับคืน และตอบแชตกับลูกค้าที่จองไว้ได้ตามปกติ</li>
            <li>เจ้าของร้านได้อีเมลอีกครั้ง 7 วันก่อนปิด</li>
            <li>ถ้าลูกค้ายกเลิกจนไม่เหลือการจอง ร้านปิดเร็วขึ้นเอง</li></ul>${complaints}</div>`
        : `<div class="cn-cls__side"><small class="cn-muted">ปิดทันที</small><ul>
            <li>ร้านหายจากผลค้นหาและรับจองไม่ได้ ทันที</li>
            ${l.upcoming ? `<li><b>การจองที่รอรับรถ ${l.upcoming} รายการถูกยกเลิก</b> ไม่มีค่ายกเลิก ลูกค้าได้อีเมลและแจ้งเตือน เงินที่จ่ายออนไลน์คืนที่หน้า คืนเงินและโอนให้ร้าน</li>` : '<li>ไม่มีการจองที่รอรับรถ</li>'}
            <li>เจ้าของและทีมร้านยังเข้าเว็บร้านดูการจองเก่าและรายงานได้</li></ul>${complaints}</div>`);
      const bodyHTML = () => `<div class="cn-rv cn-cls">
        ${l.live ? `<div class="cn-rv__opts">${opt('now', 'ปิดทันที', l.out ? `มีรถออกอยู่ ${l.out} คัน ต้องรอคืนก่อน` : `ยกเลิกการจองที่รอรับรถ ${l.upcoming} รายการ ลูกค้าไม่เสียค่ายกเลิก`, l.out || l.paying)}
          ${opt('wind_down', 'หยุดรับจองใหม่ แล้วปิดเอง', `การจอง ${l.live} รายการเดินต่อจนคืนรถคันสุดท้าย ${onDay(last)} แล้วร้านปิดเอง`)}</div>`
        : `<p class="cn-busy cn-busy--info">${icon('info')}<span>ไม่มีการจองที่ยังไม่จบ ร้านปิดทันทีเมื่อกดยืนยัน</span></p>`}
        ${mode === 'wind_down' ? `<div class="gk-field"><span>ช่วงปิดร้าน</span><div class="cn-cls__bar"><i>กำลังปิด · ไม่รับจองใหม่ · ดูแล ${l.live} การจอง</i><i>ปิดแล้ว</i></div>
          <div class="cn-cls__ticks"><span style="left:0">วันนี้ ${onDay(today)}</span>${months()}<span style="right:0">${onDay(last)}</span></div></div>` : ''}
        <div class="cn-rv__split"><form class="cn-rv__form" novalidate>
          <div class="gk-field"><span>เหตุผล (บันทึกในประวัติ ส่งให้เจ้าของร้านในอีเมล และแสดงในเว็บร้าน)</span>${C.seg('reason', Object.entries(reasons), reason, { size: 'sm' })}
            <textarea class="gk-input" name="detail" rows="2" maxlength="400" placeholder="เช่น เจ้าของแจ้งทาง LINE ว่าจะเลิกให้เช่ารถหลังสงกรานต์"></textarea></div>
          <label class="cn-shp__tell">${C.chk(true, 'แจ้งเจ้าของร้าน', 'data-notify')}<span>ส่งอีเมลแจ้งเจ้าของร้าน${mode === 'wind_down' ? ' และเตือนอีกครั้ง 7 วันก่อนปิด' : ''}</span></label>
          <label class="gk-field"><span>พิมพ์ชื่อร้าน <b>${esc(sh.nameTh)}</b> เพื่อยืนยัน</span><input class="gk-input" name="confirm" autocomplete="off"></label>
          <p class="cn-bad" data-err hidden></p></form>${sideHTML()}</div></div>`;
      const okLabel = () => (mode === 'wind_down' ? `หยุดรับจองและปิด ${onDay(last)}` : l.upcoming ? `ปิดร้านและยกเลิก ${l.upcoming} การจอง` : 'ปิดร้าน');
      const footHTML = () => `${C.btn('ไม่ปิด', { attrs: 'data-close' })}${C.btn(okLabel(), { variant: 'danger', icon: 'lock', attrs: 'data-send disabled' })}`;
      modal({
        title: `ปิด${sh.nameTh} ถาวร`, sub: mode === 'wind_down' ? 'เลือกว่าจะปิดทันที หรือให้การจองที่มีอยู่จบก่อน' : 'ต่างจากระงับร้าน: ใช้เมื่อร้านจะไม่กลับมาให้เช่า เปิดคืนได้โดย admin', size: 'lg',
        body: C.raw(bodyHTML()), foot: C.raw(footHTML()),
        onMount: (mbox, close) => {
          const root = mbox.querySelector('.cn-cls').parentElement, foot = mbox.querySelector('[data-send]').parentElement;
          const err = (m) => { const p = root.querySelector('[data-err]'); p.textContent = m || ''; p.hidden = !m; };
          const ready = () => {
            const ok = root.querySelector('[name="confirm"]').value.trim() === sh.nameTh.trim() && (reason !== 'other' || root.querySelector('[name="detail"]').value.trim().length >= 5);
            foot.querySelector('[data-send]').disabled = !ok;
          };
          const bind = () => {
            root.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
              if (b.disabled || mode === b.dataset.mode) return;
              const keep = { detail: root.querySelector('[name="detail"]').value, confirm: root.querySelector('[name="confirm"]').value };
              mode = b.dataset.mode; root.innerHTML = bodyHTML(); foot.innerHTML = footHTML();
              root.querySelector('[name="detail"]').value = keep.detail; root.querySelector('[name="confirm"]').value = keep.confirm;
              bind(); bindFoot(); ready();
            }));
            C.bindSeg(root, (n, v) => { reason = v; ready(); });
            C.bindChecks(root);
            root.querySelectorAll('input, textarea').forEach((x) => x.addEventListener('input', ready));
            root.querySelector('form').addEventListener('submit', (e) => e.preventDefault());
          };
          const bindFoot = () => {
            foot.querySelector('[data-send]').addEventListener('click', async (e) => {
              const btn = e.currentTarget, detail = root.querySelector('[name="detail"]').value.trim();
              btn.disabled = true; err('');
              try {
                const r = await adm(`/shops/${id}/close`, { method: 'POST', body: { mode, reason, ...(detail && { detail }),
                  notify: root.querySelector('[data-notify]').getAttribute('aria-checked') === 'true' } });
                close();
                toast(r.shop.status === 'closing' ? `หยุดรับจองแล้ว ร้านปิดเอง ${onDay(r.shop.closesOn)}` : `ปิดร้านแล้ว${r.cancelled ? ` ยกเลิก ${r.cancelled} การจอง` : ''}`, { icon: 'check' });
                await reload();
              } catch (x) { btn.disabled = false; err(CLOSE_SAY[x.code]?.(x) || problem(x)); }
            });
          };
          bind(); bindFoot();
        },
      });
    }

    const err = (f, m) => { const p = f.querySelector('[data-err]'); if (p) { p.textContent = m || ''; p.hidden = !m; } };
    const notify = (f) => f.querySelector('[data-notify]')?.getAttribute('aria-checked') === 'true';
    const onSend = (f, send) => {
      const go = () => { const btn = f.querySelector('[data-submit]'); if (!btn.disabled) send(btn); };
      f.addEventListener('submit', (e) => { e.preventDefault(); go(); });
      f.querySelector('[data-submit]').addEventListener('click', go);
      f.querySelector('[data-close]')?.addEventListener('click', () => f.closest('.gk-drawer, .gk-sheet')?.querySelector('[data-close], .gk-drawer__close')?.click());
    };
    function bindNote(f, close) {
      let channel = firstChannel();
      C.bindSeg(f, (n, v) => { channel = v; });
      onSend(f, async (btn) => {
        const text = f.body.value.trim();
        if (!text) { f.body.focus(); return; }
        err(f, ''); btn.disabled = true;
        try {
          const r = await adm(`/shops/${id}/notes`, { method: 'POST', body: { channel, body: text } });
          s.history = r.history; s.notesCount += 1; toast('บันทึกแล้ว', { icon: 'check' });
          if (close) close(); else f.body.value = '';
          if (tab === 'over' || tab === 'notes') drawTab(); else drawTabsBar();   // keep what is typed in the other tab
        } catch (x) { err(f, problem(x)); btn.disabled = false; }
      });
    }
    const rateOf = (f) => { const v = Number(f.rate.value); return Number.isFinite(v) && v >= 0 && v <= 50 && twoDecimals(v) ? v : null; };
    function bindRate(f, close) {
      C.bindChecks(f);
      const base = Number(s.shop.commissionRate);
      f.rate.addEventListener('input', () => { const v = rateOf(f); if (v != null) f.querySelector('[data-example]').innerHTML = example(base, v / 100); });
      onSend(f, async (btn) => {
        const rate = rateOf(f), reason = f.reason.value.trim();
        if (rate == null) { err(f, 'ใส่อัตรา 0–50% ทศนิยมไม่เกิน 2 ตำแหน่ง'); f.rate.focus(); return; }
        if (reason.length < 5) { err(f, 'ใส่เหตุผลอย่างน้อย 5 ตัวอักษร'); f.reason.focus(); return; }
        err(f, ''); btn.disabled = true;
        try {
          await adm(`/shops/${id}/commission`, { method: 'PUT', body: { rate, reason, notify: notify(f) } });
          close(); toast(`ค่าคอมเป็น ${rate}% แล้ว${notify(f) ? ' ร้านได้อีเมลแจ้ง' : ''}`, { icon: 'check' }); await reload();
        } catch (x) { err(f, say(x)); btn.disabled = false; }
      });
    }
    function bindDeal(f) {
      C.bindChecks(f);
      const base = Number(s.shop.commissionRate);
      const sync = () => { const v = rateOf(f); if (v != null) f.querySelector('[data-example]').innerHTML = example(base, v / 100); if (f.startsOn.value) f.endsOn.min = f.startsOn.value; };
      f.rate.addEventListener('input', sync); f.startsOn.addEventListener('change', sync); sync();
      onSend(f, async (btn) => {
        const rate = rateOf(f), reason = f.reason.value.trim(), startsOn = f.startsOn.value, endsOn = f.endsOn.value;
        if (rate == null) { err(f, 'ใส่อัตรา 0–50% ทศนิยมไม่เกิน 2 ตำแหน่ง'); f.rate.focus(); return; }
        if (!startsOn || !endsOn) { err(f, 'เลือกวันเริ่มและวันจบของโปร'); (startsOn ? f.endsOn : f.startsOn).focus(); return; }
        if (endsOn < startsOn) { err(f, 'วันจบต้องไม่ก่อนวันเริ่ม'); f.endsOn.focus(); return; }
        if (reason.length < 5) { err(f, 'ใส่เหตุผลอย่างน้อย 5 ตัวอักษร'); f.reason.focus(); return; }
        err(f, ''); btn.disabled = true;
        try {
          const r = await adm(`/shops/${id}/commission-deals`, { method: 'POST', body: { rate, startsOn, endsOn, reason, notify: notify(f) } });
          s.commission = r.commission; s.history = (await adm(`/shops/${id}/page`)).history;
          toast(`ตั้งโปร ${rate}% ${onDay(startsOn)} – ${onDay(endsOn)} แล้ว`, { icon: 'check' }); box.querySelector('.cn-shp__card').outerHTML = cardHTML();
          box.querySelector('.cn-shp__card').addEventListener('click', act); drawTab();
        } catch (x) { err(f, say(x)); btn.disabled = false; }
      });
    }
    function bindTab(body) {
      body.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.go; drawTab(); }));
      body.querySelectorAll('[data-case]').forEach((b) => b.addEventListener('click', () => openCase(b.dataset.case, reload)));
      body.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', act));
      body.querySelectorAll('[data-badge]').forEach((b) => b.addEventListener('click', () => badgeAct(b.dataset.badge, b)));
      const nf = body.querySelector('[data-form="note"]'); if (nf) bindNote(nf);
      const df = body.querySelector('[data-form="deal"]'); if (df) bindDeal(df);
      body.querySelectorAll('[data-cancel-deal]').forEach((b) => b.addEventListener('click', async () => {
        const d = s.commission.deals.find((x) => x.id === b.dataset.cancelDeal);
        const started = d.startsOn <= s.commission.today;
        const why = await askReason({ title: `ยกเลิกโปร ${pct(d.rate)}?`, ok: 'ยกเลิกโปร', danger: true, placeholder: 'เช่น ร้านขอยกเลิก ทำยอดไม่ถึงตามข้อตกลง',
          body: C.raw(`<p>${started ? `โปรนี้ใช้อยู่ตั้งแต่ ${onDay(d.startsOn)} จะจบเมื่อวาน การจองใหม่ตั้งแต่ตอนนี้ใช้อัตราปกติ ${pct(s.shop.commissionRate)}` : `โปรยังไม่เริ่ม จะถูกยกเลิกทั้งหมด`} · การจองที่ทำไปแล้วใช้อัตราเดิม · เจ้าของร้านได้อีเมลแจ้ง</p>`) });
        if (!why) return;
        try {
          const r = await adm(`/shops/${id}/commission-deals/${d.id}`, { method: 'DELETE', body: { reason: why } });
          s.commission = r.commission; toast('ยกเลิกโปรแล้ว', { icon: 'check' }); await reload();
        } catch (x) { toast(say(x), { warn: true }); }
      }));
      const bz = body.querySelector('[data-bizbox]'); if (bz) bindBusiness(bz, s.shop, () => cache.business, redraw);
      body.querySelectorAll('[data-hide]').forEach((b) => b.addEventListener('click', async () => {
        const why = await askReason({ title: 'ซ่อนรูปนี้?', ok: 'ซ่อนรูป', danger: true, placeholder: 'เช่น มีหน้าคนชัดเจน เป็นรูปร้านอื่น มีเบอร์โทรหรือโฆษณา',
          body: C.raw('<p>รูปจะหายจากหน้าร้านทันที ร้านเห็นว่ารูปหายไปแต่ไม่ได้รับแจ้ง ถ้าจำเป็นให้โทรบอกร้าน</p>') });
        if (!why) return;
        try { await adm(`/shops/${id}/photos/${b.dataset.hide}`, { method: 'DELETE', body: { reason: why } }); toast('ซ่อนรูปแล้ว', { icon: 'check' }); await reload(); } catch (x) { toast(problem(x), { warn: true }); }
      }));
    }

    const missing = (code) => { box.innerHTML = code === 'not_found' || code === 'validation' ? C.empty('search', 'ไม่พบร้านนี้', 'ร้านอาจถูกยกเลิกไปแล้ว', '<a class="gk-btn" href="#/shops">กลับไปรายชื่อร้าน</a>') : note('โหลดหน้าร้านไม่ได้ ลองใหม่อีกครั้ง', 'warn'); };
    if (route.data?.shop) { s = route.data; draw(); } else if (route.data?.missing) missing(route.data.missing); else load().catch((e) => missing(e.code));
    return () => { gone = true; };
  },
};
