/* หลังบ้าน › ทริปและกิจกรรม — the trips shops sell (server/admin/tours.js). Waiting ones first, oldest first: publish
   (it shows on the guide page, the shop page and in the bike booking), or say why not (the shop reads the note). A trip
   that is on the site can be taken down again with a note. A change a shop makes to a trip on the site sends it back
   here. Every decision goes into the change history, and the shop hears in its bell.
   แพ็กเกจ (a bike of the shop + one of its trips at a discount, 0026): the same, from the switch at the top; they wait here
   only while ตั้งค่า › review.packages is on. */
import * as C from '@gecko-ui-kit/components';
import { toast, confirm } from '@gecko-ui-kit/overlays';
import { adm, when, day, pager, problem, askReason, who } from '../lib.js';
import { linkTo } from '../../shell.js';
import { esc, icon } from '../../../ui.js';
import { inDays } from '../../../pay-words.js';
import { choiceName } from '../../../data/choices.js';
import { withShopWord } from '../../../data/shop-word.js';

const STATUS = { pending: ['รอตรวจ', 'accent'], published: ['ขายอยู่', 'good'], rejected: ['ไม่ผ่าน', ''], paused: ['ร้านพักขาย', 'warn'] };
const RULES = 'ผ่านเมื่อเป็นทริปจริงที่ถูกกฎหมาย (เรือและดำน้ำต้องเป็นผู้ประกอบการที่มีใบอนุญาต) ราคาเป็นราคาจริงทั้งหมด ค่าใช้จ่ายวันเดินทางระบุใน "ไม่รวม" และข้อความกับรูปตรงกับทริป';
const why = (code) => ({ trip_not_published: 'ทริปของแพ็กเกจนี้ยังไม่ขึ้นเว็บ เผยแพร่ทริปก่อน', not_pending: 'มีคนตรวจรายการนี้ไปแล้ว', note_required: 'เขียนข้อความถึงร้านอย่างน้อย 5 ตัวอักษร' }[code]);
const WD = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];
const thb = (satang) => `฿${Math.round(Number(satang) / 100).toLocaleString('th-TH')}`;

let filter = 'pending', kind = 'trips';

const itemHTML = (t) => `<li class="gk-card cn-adm__item cn-tourcheck" data-id="${esc(t.id)}">
  <div class="cn-adm__row"><span><b>${esc(t.titleTh)}</b>
      <small class="cn-muted">· ${esc(choiceName('tour_category', t.category))} · ${esc(t.city)} · <a href="${linkTo('customer', `search/${t.shopSlug}`)}" target="_blank" rel="noopener">${esc(t.shop)}</a>${t.author ? ` (${esc(t.author)})` : ''} · ส่ง ${when(t.updatedAt || t.createdAt)}</small></span>
    ${C.tag(...(STATUS[t.status] || [t.status, '']))}</div>
  ${t.photos?.length ? `<div class="cn-tourcheck__photos">${t.photos.map((p) => `<img src="${esc(p)}" alt="" loading="lazy">`).join('')}</div>` : '<p class="cn-muted cn-small">ไม่มีรูป (ลูกค้าเห็นภาพวาดตามประเภท)</p>'}
  ${t.summaryTh ? `<p class="cn-prev__text">${esc(t.summaryTh)}</p>` : ''}
  <dl class="cn-kv cn-tourcheck__kv">
    <div><dt>ราคา</dt><dd>${thb(t.adultPrice)}/${t.pricing === 'group' ? `กลุ่ม (ไม่เกิน ${t.groupMax} คน)` : 'ผู้ใหญ่'}${t.childPrice != null ? ` · เด็ก ${t.childMinAge}–${t.childMaxAge} ปี ${thb(t.childPrice)}` : ''}${t.minAge ? ` · อายุ ${t.minAge}+` : ''}</dd></div>
    <div><dt>รอบ</dt><dd>${(t.departures || []).map((d) => `${d.start}${d.end ? `–${d.end}` : ''} ${d.days.length === 7 ? 'ทุกวัน' : d.days.map((x) => WD[x]).join(' ')}${d.label ? ` (${esc(d.label)})` : ''}`).join(' · ') || '—'} · ${t.seats} ${t.pricing === 'group' ? 'กลุ่ม' : 'ที่'}/รอบ · ${Math.round(t.durationMinutes / 6) / 10} ชม.</dd></div>
    <div><dt>จุดนัดพบ</dt><dd>${esc(t.meetingPointTh)}${t.pickup ? ` · รับจากที่พัก${t.pickupNoteTh ? ` (${esc(t.pickupNoteTh)})` : ''}` : ''}</dd></div>
    ${t.includesTh ? `<div><dt>รวม</dt><dd>${esc(t.includesTh)}</dd></div>` : ''}
    <div><dt>ไม่รวม</dt><dd>${t.excludesTh ? esc(t.excludesTh) : '<span class="cn-muted">ไม่ได้ระบุ</span>'}</dd></div>
    <div><dt>ยกเลิกฟรี</dt><dd>${t.cancelHours ? inDays(`ก่อนออก ${t.cancelHours} ชม.`) : 'ถึงเวลาออก'}</dd></div>
    ${t.itinerary?.length ? `<div><dt>กำหนดการ</dt><dd>${t.itinerary.map((x) => `${x.time ? `${esc(x.time)} ` : ''}${esc(x.th)}`).join('<br>')}</dd></div>` : ''}
  </dl>
  ${t.reviewNote ? `<p class="cn-adm__note">${icon('chat')}<span><b>ข้อความถึงร้าน</b> ${esc(t.reviewNote)}</span></p>` : ''}
  ${t.reviewedAt ? `<small class="cn-muted">ตรวจโดย ${esc(t.reviewedBy || '—')} · ${day(t.reviewedAt)}</small>` : ''}
  <div class="cn-prev__acts">
    ${t.status === 'published' ? `<a class="gk-btn gk-btn--sm" href="${linkTo('customer', `tours/${t.cityCode}/${t.slug}`)}" target="_blank" rel="noopener">${icon('eye')}<span>ดูหน้าลูกค้า</span></a>` : ''}
    ${t.status === 'pending' ? `${C.btn('ไม่ผ่าน', { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-reject' })}${C.btn('เผยแพร่', { size: 'sm', variant: 'primary', icon: 'check', attrs: 'data-publish' })}` : ''}
    ${['published', 'paused'].includes(t.status) ? C.btn('เอาออกจากเว็บ', { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-reject' }) : ''}
  </div>
</li>`;

const OFF = (p) => (p.discountType === 'baht' ? `ลด ${thb(p.discountValue)}` : `ลด ${p.discountValue}%`);
const pkgTitle = (p) => p.titleTh || `${p.modelName} + ${p.tripTitle}`;
const pkgHTML = (p) => `<li class="gk-card cn-adm__item cn-tourcheck" data-id="${esc(p.id)}">
  <div class="cn-adm__row"><span><b>${esc(pkgTitle(p))}</b>
      <small class="cn-muted">· ${esc(p.city)} · <a href="${linkTo('customer', `search/${p.shopSlug}`)}" target="_blank" rel="noopener">${esc(p.shop)}</a>${p.author ? ` (${esc(p.author)})` : ''} · ${when(p.updatedAt || p.createdAt)}</small></span>
    ${C.tag(...(STATUS[p.status] || [p.status, '']))}</div>
  ${p.photos?.length ? `<div class="cn-tourcheck__photos">${p.photos.slice(0, 3).map((x) => `<img src="${esc(x)}" alt="" loading="lazy">`).join('')}</div>` : ''}
  <dl class="cn-kv cn-tourcheck__kv">
    <div><dt>รถ</dt><dd>${esc(p.modelName)} · ${p.perDay == null ? '<span class="cn-muted">ร้านไม่มีรุ่นนี้แล้ว</span>' : `${thb(p.perDay)}/วัน`} · เช่าอย่างน้อย ${p.minDays} วัน</dd></div>
    <div><dt>ทริป</dt><dd>${esc(p.tripTitle)} · ${thb(p.adultPrice)}/${p.pricing === 'group' ? 'กลุ่ม' : 'คน'}${p.tripStatus !== 'published' ? ` ${C.tag('ทริปยังไม่ขึ้นเว็บ', 'warn')}` : ''}</dd></div>
    <div><dt>ส่วนลด</dt><dd>${OFF(p)}${p.off != null ? `${p.discountType === 'percent' ? ` = ${thb(p.off)}` : ''} จากราคาเต็ม ${thb(p.full)} → ลูกค้าจ่าย <b>${thb(p.full - p.off)}</b>` : ''} <span class="cn-muted">(ร้านออกเอง หักจากค่าเช่ารถ)</span></dd></div>
    ${p.titleEn ? `<div><dt>ชื่ออังกฤษ</dt><dd>${esc(p.titleEn)}</dd></div>` : ''}
    ${p.booked ? `<div><dt>จองแล้ว</dt><dd>${p.booked} ครั้ง</dd></div>` : ''}
  </dl>
  ${p.reviewNote ? `<p class="cn-adm__note">${icon('chat')}<span><b>ข้อความถึงร้าน</b> ${esc(p.reviewNote)}</span></p>` : ''}
  ${p.reviewedAt ? `<small class="cn-muted">ตรวจโดย ${esc(p.reviewedBy || '—')} · ${day(p.reviewedAt)}</small>` : ''}
  <div class="cn-prev__acts">
    ${p.status === 'pending' ? `${C.btn('ไม่ผ่าน', { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-reject' })}${C.btn('เผยแพร่', { size: 'sm', variant: 'primary', icon: 'check', attrs: `data-publish${p.tripStatus !== 'published' ? ' disabled data-tip="เผยแพร่ทริปของแพ็กเกจก่อน"' : ''}` })}` : ''}
    ${['published', 'paused'].includes(p.status) ? C.btn('เอาออกจากเว็บ', { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-reject' }) : ''}
  </div>
</li>`;

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'ทริปและกิจกรรม', sub: `ทริปที่ร้านขายให้ลูกค้าที่เช่ารถ ลูกค้าจ่ายที่ร้านวันเดินทาง · ${RULES}` }),
  body: (s, app, route) => { filter = route?.query?.get('filter') || filter; return `<div class="cn-prevbar">${C.seg('kind', [['trips', 'ทริป'], ['packages', 'แพ็กเกจรถ + ทริป']], kind)}${C.seg('filter', [['pending', 'รอตรวจ'], ['published', 'ขายอยู่'], ['paused', 'พักขาย'], ['rejected', 'ไม่ผ่าน'], ['all', 'ทั้งหมด']], filter, { size: 'sm' })}</div>
    <p class="cn-busy cn-busy--info" data-state hidden></p><ul class="cn-adm__list" data-list></ul>
    <button type="button" class="gk-btn cn-prevmore" data-more hidden>ดูเพิ่ม</button>`; },
  mount(el) {
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]');
    const say = (t) => { state.hidden = !t; state.innerHTML = t ? `${icon('info')}<span>${t}</span>` : ''; };
    const p = pager({
      more: el.querySelector('[data-more]'),
      fetch: async (offset) => { const r = await adm(`/${kind === 'packages' ? 'packages' : 'tours'}?status=${filter}&offset=${offset}&limit=20`); return { rows: kind === 'packages' ? r.packages : r.tours, total: r.total }; },
      draw: (rows, total) => { list.innerHTML = rows.map(kind === 'packages' ? pkgHTML : itemHTML).join(''); say(rows.length ? `${total.toLocaleString('th-TH')} รายการ` : filter === 'pending' ? (kind === 'packages' ? 'ตรวจครบทุกแพ็กเกจแล้ว' : 'ตรวจครบทุกทริปแล้ว') : 'ไม่มีรายการในกลุ่มนี้'); },
      onError: () => say('โหลดไม่ได้ ลองใหม่อีกครั้ง'),
    });
    C.bindSeg(el.querySelector('.cn-prevbar'), (k, v) => { if (k === 'kind') kind = v; else filter = v; p.load(true); });
    el.querySelector('[data-more]').addEventListener('click', () => p.load(false));
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-publish], [data-reject]'); if (!b) return;
      const li = b.closest('[data-id]'), t = p.rows.find((x) => x.id === li.dataset.id); if (!t) return;
      let body;
      if (b.matches('[data-publish]')) {
        if (kind === 'packages') { if (!(await confirm({ title: 'เผยแพร่แพ็กเกจนี้?', body: `${pkgTitle(t)} ขึ้นในหน้ากิจกรรมและหน้า${withShopWord(t.shop, ' ')} ทันที`, ok: 'เผยแพร่', cancel: 'ยังก่อน', anchor: b }))) return; }
        else if (!(await confirm({ title: 'เผยแพร่ทริปนี้?', body: `${t.titleTh} ขึ้นในคู่มือจุดหมาย หน้า${withShopWord(t.shop, ' ')} และตอนลูกค้าจองรถทันที`, ok: 'เผยแพร่', anchor: b }))) return;
        body = { decision: 'published' };
      } else {
        const off = t.status !== 'pending', what = kind === 'packages' ? 'แพ็กเกจ' : 'ทริป';
        const note = await askReason({ title: off ? `เอา${what}นี้ออกจากเว็บ?` : 'ไม่ผ่านการตรวจ?', ok: off ? 'เอาออก' : 'ไม่ผ่าน', danger: true,
          label: 'ข้อความถึงร้าน (ร้านเห็นข้อความนี้ และบันทึกในประวัติการแก้ไข)', placeholder: 'เช่น ช่วยระบุค่าอุทยานในช่อง "ไม่รวม" และแนบใบอนุญาตนำเที่ยว',
          body: C.raw(`<p class="cn-muted">${RULES}${off ? ' · การจองที่มีอยู่ยังอยู่ ร้านต้องดูแลลูกค้าเอง' : ''}</p>`) });
        if (!note) return;
        body = { decision: 'rejected', note };
      }
      try {
        const r = await adm(`/${kind === 'packages' ? 'packages' : 'tours'}/${t.id}`, { method: 'PUT', body }), done = r.tour || r.package;
        Object.assign(t, { status: done.status, reviewedAt: done.reviewedAt, reviewNote: body.note || null, reviewedBy: who.user?.displayName || who.user?.email || null });
        li.outerHTML = (kind === 'packages' ? pkgHTML : itemHTML)(t);
        toast(body.decision === 'published' ? 'เผยแพร่แล้ว ร้านได้รับแจ้งในกระดิ่ง' : 'บันทึกแล้ว ร้านได้รับแจ้งพร้อมข้อความ', { icon: 'check' });
      } catch (err) { toast(why(err?.code) || problem(err), { warn: true }); }
    });
    p.load(true);
  },
};
