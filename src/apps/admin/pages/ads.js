/* หลังบ้าน › โฆษณา (mockup B in output/design/new-admin-pages):
   - ผู้สนับสนุน (ads.sponsors, 0063): brands with a contract, their offer and code, where their ad shows, from when
     to when; a table with the last 30 days' views and clicks, and the row opens in the kit's drawer on the right.
     Only admins change them; the whole set shows on the site only while ค่าตั้งค่ากลาง site.sponsors is on.
   - โฆษณาของร้าน: shops paying per click in the results (ads.shop_promotions, ads.ad_events), read only: each shop
     sets its own bid and budget on its promote page. Nothing is charged yet (docs/FINANCE-PLAN.md). */
import * as C from '@gecko-ui-kit/components';
import { drawer, toast } from '@gecko-ui-kit/overlays';
import { adm, problem, askReason, satang, day, who } from '../lib.js';
import { esc, icon } from '../../../ui.js';
import { logo } from '../../../data/sponsors.js';

const TIERS = [['main', 'ผู้สนับสนุนหลัก'], ['gold', 'ผู้สนับสนุน'], ['partner', 'พาร์ทเนอร์']];
const STATES = { live: ['แสดงอยู่', 'good'], scheduled: ['รอเริ่มสัญญา', 'indigo'], paused: ['พักการแสดง', 'warn'], ended: ['สัญญาจบแล้ว', ''], archived: ['ปิดแล้ว', ''] };
const PLACES = [['feed', 'ผลการค้นหา'], ['detail', 'หน้าร้าน'], ['saved', 'ร้านที่บันทึก']];
const ICONS = ['sparkle', 'lock', 'globe', 'droplet', 'home', 'coffee', 'star', 'heart', 'bike', 'moto', 'pin', 'phone', 'card', 'tag', 'sun', 'plane'];
const n = (x) => Number(x || 0).toLocaleString('th-TH');
const pct = (c, v) => (v ? `${((c / v) * 100).toFixed(1)}%` : '–');
const say = (e) => ({ changed: 'มีคนแก้รายการนี้ไปก่อนแล้ว ปิดแล้วเปิดใหม่อีกครั้ง', unchanged: 'ยังไม่ได้แก้อะไร', code_taken: 'รหัสนี้มีอยู่แล้ว', admin_only: 'เฉพาะผู้ดูแลระดับ admin',
  invalid_choice: 'หมวดนี้ถูกปิดใช้งานแล้ว' }[e?.code] || (e?.code === 'invalid' ? invalidSay(e) : problem(e)));
const invalidSay = (e) => {
  const f = e?.body?.issues?.[0] || {}, at = String(f.path ?? '').split('.')[0];
  if (f.message === 'ad_needed') return 'เลือกตำแหน่งโฆษณาแล้ว ต้องใส่หัวข้อและข้อความโฆษณา (ไทย)';
  if (f.message === 'pair') return 'หัวข้อและข้อความโฆษณาต้องมีคู่กัน';
  if (f.message === 'period') return 'วันสิ้นสุดต้องไม่ก่อนวันเริ่ม';
  if (f.message === 'https' || at === 'url') return 'ลิงก์ต้องขึ้นต้นด้วย https://';
  if (at === 'code') return 'รหัสใช้ a–z ตัวเลข และ - ขึ้นต้นด้วยตัวอักษร';
  if (at === 'reason') return 'ใส่เหตุผลอย่างน้อย 5 ตัวอักษร';
  if (at === 'promoCode') return 'โค้ดใช้ตัวอักษรอังกฤษ ตัวเลข - หรือ _ 2–30 ตัว';
  return 'ข้อมูลไม่ครบหรือไม่ถูกต้อง';
};
/* the kit's drawer, with what the row is (status, who changed it last) on top of its form */
const sheet = ({ meta = '', body, ...o }) => drawer({ ...o, body: C.raw(`${meta ? `<div class="cn-cms__meta">${meta}</div>` : ''}${body}`) });
const input = (name, label, v = '', attrs = '') => C.field(label, `<input class="gk-input" name="${name}" value="${esc(v ?? '')}" ${attrs}>`);
const val = (box, name) => box.querySelector(`[name="${name}"]`)?.value.trim() ?? '';
const fail = (box, msg) => { const p = box.querySelector('[data-err]'); if (p) { p.textContent = msg; p.hidden = !msg; } };
const period = (s) => `${day(s.startsOn)} – ${s.endsOn ? day(s.endsOn) : 'ไม่มีวันหมด'}`;
/* the row as logo() draws it on the site */
const face = (s) => logo({ name: s.name, color: s.color, icon: s.icon, logo: s.logo }, 'cn-logo--sm');

/* ---------- รูปของแบรนด์ (0068, แบบ B in output/design/sponsor-images): the logo and the ad picture, each uploaded on
   its own (before บันทึก), with how the ad picture is cut where it shows ---------- */
const PIC = {
  logo: { label: 'โลโก้', hint: 'สี่เหลี่ยมจัตุรัส PNG JPG หรือ WebP · ด้านยาวอย่างน้อย 256 px · ไม่เกิน 2 MB', help: 'พื้นหลังโปร่งใสดีที่สุด ระบบทำเป็นสี่เหลี่ยมจัตุรัสให้ · ไม่มีโลโก้ = ใช้ไอคอนกับสีแบรนด์ด้านล่าง', max: 2 },
  image: { label: 'ภาพโฆษณา (ไม่บังคับ)', hint: 'แนวนอน JPG PNG หรือ WebP · อย่างน้อย 800 × 600 px · ไม่เกิน 5 MB · ไม่ควรมีตัวหนังสือเต็มภาพ', help: 'ไม่ใส่ = ใช้ภาพที่วาดจากสีแบรนด์และโลโก้', max: 5 },
};
const PIC_SAY = { not_an_image: 'ไฟล์นี้ไม่ใช่รูป ใช้ PNG JPG หรือ WebP', image_too_small: 'รูปเล็กเกินไป ดูขนาดขั้นต่ำใต้ช่อง', not_landscape: 'ภาพโฆษณาต้องเป็นแนวนอน',
  file_too_large: 'ไฟล์ใหญ่เกินไป', no_storage: 'ยังไม่ได้ตั้งที่เก็บไฟล์ของเซิร์ฟเวอร์' };
const picTile = (kind, src, ro) => {
  const p = PIC[kind];
  return `<div class="gk-field cn-spimg__f" data-pic="${kind}"><span>${p.label}</span>
    <div class="cn-spimg__row cn-spimg__row--${kind}">
      <div class="cn-spimg__pic cn-spimg__pic--${kind}" ${ro ? '' : 'data-drop'}>${src ? `<img src="${esc(src)}" alt="">` : `${icon('image')}<small>${ro ? 'ยังไม่มีรูป' : 'ลากไฟล์มาวาง หรือกดเลือกรูป'}</small>`}</div>
      <div class="cn-spimg__side"><small class="cn-muted">${p.hint}</small>
        ${ro ? '' : `<div class="cn-spimg__btns">${C.btn(src ? 'เปลี่ยนรูป' : 'เลือกรูป', { size: 'sm', icon: 'image', attrs: 'data-pick' })}${src ? C.btn('ลบ', { size: 'sm', variant: 'ghost', attrs: 'data-unpic' }) : ''}</div>
          <input type="file" accept="image/png,image/jpeg,image/webp" hidden data-file>`}
        <small class="cn-spimg__help">${icon('info')}<span>${p.help}</span></small>
      </div></div></div>`;
};
const crops = (src) => (src ? `<div class="gk-field"><span>ตัวอย่างการตัดภาพ</span><div class="cn-spimg__crops">
    <figure><div class="cn-spimg__crop cn-spimg__crop--card"><img src="${esc(src)}" alt=""></div><figcaption>การ์ดในผลค้นหา 4:3</figcaption></figure>
    <figure><div class="cn-spimg__crop cn-spimg__crop--wide"><img src="${esc(src)}" alt=""></div><figcaption>มือถือ 16:9</figcaption></figure>
    <figure><div class="cn-spimg__crop cn-spimg__crop--square"><img src="${esc(src)}" alt=""></div><figcaption>หน้าร้าน แถบข้าง</figcaption></figure></div></div>` : '');
const pics = (s, ro) => (!s ? `<p class="cn-busy cn-busy--info">${icon('image')}<span>บันทึกผู้สนับสนุนก่อน แล้วจึงเพิ่มโลโก้และภาพโฆษณา</span></p>`
  : `<h4 class="cn-spimg__h">${icon('image')}<span>รูปของแบรนด์</span></h4>${picTile('logo', s.logo, ro)}${picTile('image', s.image, ro)}${crops(s.image)}`);

const FILTERS = [['all', 'ทั้งหมด'], ['live', 'แสดงอยู่'], ['scheduled', 'รอเริ่ม'], ['paused', 'พัก'], ['ended', 'จบแล้ว'], ['archived', 'ปิดแล้ว']];

export const sponsorsPage = {
  head: () => ({ eyebrow: 'โฆษณา', title: 'ผู้สนับสนุน', sub: 'แบรนด์ที่มีสัญญาแสดงในเว็บ ข้อเสนอ โค้ด ตำแหน่งโฆษณา ช่วงสัญญา และสถิติ 30 วัน กดแก้ไขเพื่อเปิดด้านขวา' }),
  body: () => `<div class="cn-cms" data-sponsors>
      ${who.role === 'admin' ? '' : `<p class="cn-busy cn-busy--info">${icon('lock')}<span>ดูได้อย่างเดียว เฉพาะทีมงานระดับ admin แก้สัญญาผู้สนับสนุนได้</span></p>`}
      <div data-switch></div>
      <div class="cn-cms__bar"><div class="cn-cms__tools" data-filters></div>
        <div class="cn-cms__end">${who.role === 'admin' ? C.btn('เพิ่มผู้สนับสนุน', { variant: 'primary', size: 'sm', icon: 'plus', attrs: 'data-add' }) : ''}</div></div>
      <div class="gk-card cn-cms__card" data-main><p class="cn-loading">กำลังโหลด…</p></div>
      <p class="cn-muted cn-cms__hint">${icon('info')}<span>นับการแสดงเมื่อโฆษณาเห็นบนจอ (ครั้งเดียวต่อชั่วโมงต่อแท็บ) และคลิกครั้งเดียวต่อวันต่อแท็บ ไม่เก็บข้อมูลส่วนตัว</span></p>
    </div>`,
  async mount(el) {
    const main = el.querySelector('[data-main]'), admin = who.role === 'admin';
    let rows = [], cats = [], cities = [], filter = 'all', switchOn = true, gone = false;
    const catName = (code) => cats.find((c) => c.code === code)?.name || code;

    const draw = () => {
      el.querySelector('[data-switch]').innerHTML = switchOn ? '' : `<p class="cn-busy cn-busy--info">${icon('info')}<span><b>สวิตช์ผู้สนับสนุนปิดอยู่</b> (ข้อมูลกลาง › ค่าตั้งค่ากลาง › แสดงผู้สนับสนุนและโฆษณาแบรนด์) เว็บยังไม่แสดงรายการเหล่านี้ เปิดเมื่อมีสัญญาจริง</span></p>`;
      el.querySelector('[data-filters]').innerHTML = C.seg('sfilter', FILTERS.map(([k, label]) => [k, `${label} ${rows.filter((r) => (k === 'all' ? r.state !== 'archived' : r.state === k)).length}`]), filter, { size: 'sm' });
      const shown = rows.filter((r) => (filter === 'all' ? r.state !== 'archived' : r.state === filter));
      main.innerHTML = shown.length ? `<div class="gk-table-wrap"><table class="gk-table cn-cms__table"><thead><tr><th>แบรนด์</th><th>ระดับ · หมวด · เมือง</th><th class="cn-num">แสดง 30 วัน</th><th class="cn-num">คลิก</th><th class="cn-num cn-cms__opt">อัตราคลิก</th><th>สถานะ</th><th></th></tr></thead>
        <tbody>${shown.map((s) => `<tr data-id="${esc(s.id)}" class="${s.state === 'archived' ? 'is-off' : ''}">
          <td class="cn-cms__name">${face(s)}<small>${esc(period(s))}${s.logo ? '' : ' · ยังไม่มีโลโก้'}${s.promoCode ? ` · <code>${esc(s.promoCode)}</code>` : ''}</small></td>
          <td data-l="ระดับ">${esc(TIERS.find(([k]) => k === s.tier)?.[1] || s.tier)}<small class="cn-muted cn-cms__sub">${esc(catName(s.categoryCode))} · ${esc(s.city || 'ทุกจุดหมาย')}</small></td>
          <td class="cn-num" data-l="แสดง 30 วัน">${n(s.views)}</td><td class="cn-num" data-l="คลิก">${n(s.clicks)}</td><td class="cn-num cn-cms__opt" data-l="อัตราคลิก">${pct(s.clicks, s.views)}</td>
          <td>${C.tag(...STATES[s.state])}</td>
          <td><div class="cn-cat__acts">${C.btn(admin ? 'แก้ไข' : 'ดู', { size: 'sm', icon: admin ? 'edit' : 'eye', attrs: 'data-edit' })}</div></td></tr>`).join('')}</tbody></table></div>`
        : C.empty('sparkle', rows.length ? 'ไม่มีผู้สนับสนุนในกลุ่มนี้' : 'ยังไม่มีผู้สนับสนุน', rows.length ? 'เลือกกลุ่มอื่น' : admin ? 'กด “เพิ่มผู้สนับสนุน” เมื่อมีสัญญา' : '');
    };
    const load = async () => {
      try { ({ sponsors: rows, categories: cats, cities, switchOn } = await adm('/sponsors?days=30')); }
      catch (e) { main.innerHTML = C.empty('info', 'โหลดไม่ได้', esc(problem(e))); return; }
      if (!gone) draw();
    };

    const open = (s) => {
      const isNew = !s, ro = !admin || s?.state === 'archived', dis = ro ? 'disabled' : '';
      const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
      const liveCats = cats.filter((c) => !c.archived || c.code === s?.categoryCode);
      const pair = (k, label, max, area = false) => `<div class="cn-cms__two">${['Th', 'En'].map((L) => C.field(`${label} (${L === 'Th' ? 'ไทย' : 'อังกฤษ ไม่บังคับ'})`,
        area ? `<textarea class="gk-input" name="${k}${L}" rows="2" maxlength="${max}" ${dis}>${esc(s?.[`${k}${L}`] || '')}</textarea>` : `<input class="gk-input" name="${k}${L}" maxlength="${max}" value="${esc(s?.[`${k}${L}`] || '')}" ${dis}>`)).join('')}</div>`;
      sheet({
        title: isNew ? 'เพิ่มผู้สนับสนุน' : s.name,
        meta: (isNew ? '' : `<div class="cn-cms__headtags">${C.tag(...STATES[s.state])}<small class="cn-muted">${esc(period(s))}</small></div>
          <div class="cn-kpis cn-kpis--3 cn-cms__kpis">${C.kpi('แสดง 30 วัน', n(s.views))}${C.kpi('คลิก', n(s.clicks))}${C.kpi('อัตราคลิก', pct(s.clicks, s.views))}</div>`),
        body: (`<form class="cn-cms__form" data-form novalidate>
          <div class="cn-cms__face" data-face>${face(s || { name: 'แบรนด์', color: '#f2542d', icon: 'sparkle' })}</div>
          <div class="cn-spimg" data-pics>${pics(s, ro)}</div>
          ${isNew ? `<div class="cn-cms__two">${input('code', 'รหัส (ใช้ในลิงก์ #/sponsors/รหัส)', '', 'pattern="[a-z][a-z0-9\\-]{1,39}" maxlength="40" placeholder="เช่น saferide"')}
            ${input('name', 'ชื่อแบรนด์', '', 'maxlength="60" data-live')}</div>` : input('name', 'ชื่อแบรนด์', s.name, `maxlength="60" data-live ${dis}`)}
          <div class="cn-cms__three">${C.field('ระดับ', C.select(TIERS, s?.tier || 'gold', `name="tier" ${dis}`))}
            ${C.field('หมวดข้อเสนอ', C.select(liveCats.map((c) => [c.code, c.name]), s?.categoryCode || liveCats[0]?.code, `name="categoryCode" ${dis}`))}
            ${C.field('จุดหมาย', C.select([['', 'ทุกจุดหมาย'], ...cities.map((c) => [c.id, c.nameTh])], s?.cityId || '', `name="cityId" ${dis}`))}</div>
          <div class="cn-cms__two">${C.field('ไอคอนสำรอง (ใช้เมื่อยังไม่มีโลโก้)', C.select(ICONS.map((i) => [i, i]), s?.icon || 'sparkle', `name="icon" data-live ${dis}`))}
            ${C.field('สีแบรนด์', `<input class="gk-input cn-cms__color" type="color" name="color" value="${esc(s?.color || '#f2542d')}" data-live ${dis}>`)}</div>
          ${pair('tagline', 'คำอธิบายสั้น', 80)}${pair('offer', 'ข้อเสนอ', 200, true)}
          <div class="cn-cms__three">${input('promoCode', 'โค้ดส่วนลด (ไม่บังคับ)', s?.promoCode, `maxlength="30" ${dis}`)}${input('ctaTh', 'ปุ่ม (ไทย)', s?.ctaTh, `maxlength="40" ${dis}`)}${input('ctaEn', 'ปุ่ม (อังกฤษ)', s?.ctaEn, `maxlength="40" ${dis}`)}</div>
          ${input('url', 'ลิงก์ของแบรนด์ (https:// ไม่บังคับ)', s?.url, `type="url" maxlength="500" ${dis}`)}
          <div class="gk-field"><span>โฆษณาแทรกในเว็บ (ไม่เลือก = มีแค่ในแถบผู้สนับสนุนและหน้าสิทธิพิเศษ)</span>${C.chips(PLACES, s?.placements || [], { name: 'placements', multi: true })}</div>
          ${pair('adTitle', 'หัวข้อโฆษณา', 80)}${pair('adText', 'ข้อความโฆษณา', 160, true)}
          <div class="cn-cms__two">${input('startsOn', 'เริ่มสัญญา', s?.startsOn || today, `type="date" ${dis}`)}${input('endsOn', 'สิ้นสุด (ว่าง = ไม่มีวันหมด)', s?.endsOn, `type="date" ${dis}`)}</div>
          ${ro ? '' : `<label class="gk-field cn-cms__why"><span>เหตุผลที่แก้ (เก็บในประวัติการแก้ไข)</span><input class="gk-input" name="reason" maxlength="300" placeholder="${isNew ? 'เช่น เซ็นสัญญา 3 เดือน' : 'เช่น แบรนด์เปลี่ยนโปรโมชัน'}"></label>`}
          <p class="cn-cms__err" data-err hidden></p></form>`),
        foot: C.raw(ro ? (admin && s?.state === 'archived' ? `<span class="cn-cms__grow"></span>${C.btn('นำกลับมา', { size: 'sm', attrs: 'data-restore' })}` : '')
          : `${isNew ? '' : `${C.btn(s.pausedAt ? 'แสดงต่อ' : 'พักการแสดง', { size: 'sm', attrs: 'data-pause' })}${C.btn('ปิดสัญญา', { size: 'sm', variant: 'ghost', attrs: 'data-archive' })}`}
            <span class="cn-cms__grow"></span>${C.btn('บันทึก', { variant: 'primary', size: 'sm', attrs: 'data-save' })}`),
        onMount: (box, close) => {
          C.bindChips(box);
          if (ro) box.querySelectorAll('[data-chips] button').forEach((b) => { b.disabled = true; });
          const redraw = () => { box.querySelector('[data-face]').innerHTML = face({ name: val(box, 'name') || 'แบรนด์', color: val(box, 'color'), icon: val(box, 'icon'), logo: s?.logo }); };
          /* the pictures: a file goes up as soon as it is picked or dropped; the row's version moves on, so บันทึก still works */
          const picsBox = box.querySelector('[data-pics]');
          const drawPics = () => { picsBox.innerHTML = pics(s, ro); redraw(); };
          const send = async (kind, file) => {
            fail(box, '');
            if (!file) return;
            if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return fail(box, PIC_SAY.not_an_image);
            if (file.size > PIC[kind].max * 1024 * 1024) return fail(box, `${PIC_SAY.file_too_large} (ไม่เกิน ${PIC[kind].max} MB)`);
            const f = picsBox.querySelector(`[data-pic="${kind}"]`);
            f.querySelectorAll('button').forEach((b) => { b.disabled = true; });
            f.querySelector('[data-pick]')?.setAttribute('aria-busy', 'true');
            const form = new FormData(); form.append('file', file); if (val(box, 'reason').length >= 5) form.append('reason', val(box, 'reason'));
            try {
              const r = await adm(`/sponsors/${s.id}/pictures/${kind}`, { method: 'POST', body: form });
              s[kind] = r.url; s.rowVersion = r.sponsor.rowVersion;
              drawPics(); toast(kind === 'logo' ? 'อัปโหลดโลโก้แล้ว' : 'อัปโหลดภาพโฆษณาแล้ว', { icon: 'check' }); load();
            } catch (e) { drawPics(); fail(box, PIC_SAY[e?.code] || say(e)); }
          };
          picsBox.addEventListener('click', async (e) => {
            const f = e.target.closest('[data-pic]'); if (!f) return;
            const kind = f.dataset.pic;
            if (e.target.closest('[data-pick], [data-drop]')) f.querySelector('[data-file]')?.click();
            if (e.target.closest('[data-unpic]')) {
              const reason = await askReason({ title: kind === 'logo' ? `ลบโลโก้ของ ${s.name}?` : `ลบภาพโฆษณาของ ${s.name}?`, ok: 'ลบ', danger: true,
                body: C.html`<p class="cn-muted">${kind === 'logo' ? 'เว็บกลับไปใช้ไอคอนกับสีแบรนด์' : 'โฆษณากลับไปใช้ภาพที่วาดจากสีแบรนด์และโลโก้'} ไฟล์เดิมถูกลบจากที่เก็บไฟล์</p>`, placeholder: 'เช่น แบรนด์เปลี่ยนโลโก้ใหม่' });
              if (!reason) return;
              try {
                const r = await adm(`/sponsors/${s.id}/pictures/${kind}?reason=${encodeURIComponent(reason)}`, { method: 'DELETE' });
                s[kind] = null; s.rowVersion = r.sponsor.rowVersion; drawPics(); toast('ลบแล้ว', { icon: 'check' }); load();
              } catch (err) { fail(box, say(err)); }
            }
          });
          picsBox.addEventListener('change', (e) => { const f = e.target.closest('[data-pic]'); if (f && e.target.matches('[data-file]')) send(f.dataset.pic, e.target.files?.[0]); });
          picsBox.addEventListener('dragover', (e) => { const d = e.target.closest('[data-drop]'); if (d) { e.preventDefault(); d.classList.add('is-over'); } });
          picsBox.addEventListener('dragleave', (e) => e.target.closest('[data-drop]')?.classList.remove('is-over'));
          picsBox.addEventListener('drop', (e) => { const d = e.target.closest('[data-drop]'); if (!d) return; e.preventDefault(); d.classList.remove('is-over'); send(d.closest('[data-pic]').dataset.pic, e.dataTransfer?.files?.[0]); });
          box.querySelectorAll('[data-live]').forEach((x) => x.addEventListener('input', redraw));
          box.querySelector('[data-save]')?.addEventListener('click', async () => {
            fail(box, '');
            const v = { name: val(box, 'name'), tier: val(box, 'tier'), categoryCode: val(box, 'categoryCode'), icon: val(box, 'icon'), color: val(box, 'color'),
              promoCode: val(box, 'promoCode') || null, url: val(box, 'url') || null, cityId: val(box, 'cityId') || null,
              startsOn: val(box, 'startsOn'), endsOn: val(box, 'endsOn') || null, reason: val(box, 'reason'),
              placements: [...box.querySelectorAll('[data-chips="placements"] [aria-pressed="true"]')].map((b) => b.dataset.v) };
            for (const k of ['tagline', 'offer', 'cta', 'adTitle', 'adText']) for (const L of ['Th', 'En']) v[`${k}${L}`] = val(box, `${k}${L}`) || null;
            if (!v.name || !v.taglineTh || !v.offerTh || !v.ctaTh) return fail(box, 'ใส่ชื่อแบรนด์ คำอธิบายสั้น ข้อเสนอ และปุ่ม (ไทย)');
            if (v.reason.length < 5) return fail(box, 'ใส่เหตุผลอย่างน้อย 5 ตัวอักษร');
            box.querySelector('[data-save]').disabled = true;
            try {
              if (isNew) await adm('/sponsors', { method: 'POST', body: { ...v, code: val(box, 'code') } });
              else await adm(`/sponsors/${s.id}`, { method: 'PUT', body: { ...v, rowVersion: s.rowVersion } });
              toast('บันทึกแล้ว', { icon: 'check' }); close(); load();
            } catch (e) { fail(box, say(e)); box.querySelector('[data-save]').disabled = false; }
          });
          const flip = async (what, on, title, ok, body) => {
            const reason = await askReason({ title, body: C.html`<p class="cn-muted">${body}</p>`, ok, danger: on && what === 'archived', placeholder: 'เช่น แบรนด์ขอพักแคมเปญ' });
            if (!reason) return;
            try { await adm(`/sponsors/${s.id}/${what}`, { method: 'PUT', body: { [what]: on, reason } }); toast('บันทึกแล้ว', { icon: 'check' }); close(); load(); }
            catch (e) { fail(box, say(e)); }
          };
          box.querySelector('[data-pause]')?.addEventListener('click', () => (s.pausedAt
            ? flip('paused', false, `แสดง ${s.name} ต่อ?`, 'แสดงต่อ', 'กลับมาแสดงในเว็บถ้ายังอยู่ในช่วงสัญญา')
            : flip('paused', true, `พักการแสดง ${s.name}?`, 'พักการแสดง', 'ซ่อนจากเว็บทันที สัญญาและสถิติยังอยู่')));
          box.querySelector('[data-archive]')?.addEventListener('click', () => flip('archived', true, `ปิดสัญญา ${s.name}?`, 'ปิดสัญญา', 'ซ่อนจากเว็บและย้ายไปกลุ่ม “ปิดแล้ว” สถิติยังเก็บไว้'));
          box.querySelector('[data-restore]')?.addEventListener('click', () => flip('archived', false, `นำ ${s.name} กลับมา?`, 'นำกลับมา', 'กลับมาในรายการ แสดงในเว็บถ้ายังอยู่ในช่วงสัญญา'));
        },
      });
    };

    el.querySelector('[data-add]')?.addEventListener('click', () => open(null));
    C.bindSeg(el.querySelector('[data-filters]'), (name, v) => { if (name === 'sfilter') { filter = v; draw(); } });
    main.addEventListener('click', (e) => {
      if (!e.target.closest('[data-edit]')) return;
      const s = rows.find((x) => x.id === e.target.closest('tr[data-id]')?.dataset.id); if (s) open(s);
    });
    await load();
    return () => { gone = true; };
  },
};

/* ======================= โฆษณาของร้าน ======================= */
const AD_STATE = { on: ['เปิดอยู่', 'good'], budget: ['งบวันนี้หมด', 'warn'], off: ['ปิด', ''] };
const SPOT = { search_top: 'บนสุดของผลค้นหา', search_inline: 'แทรกในผลค้นหา' };
const SPAN = { 7: '7 วัน', 30: '30 วัน', month: 'เดือนนี้' };

export const shopAdsPage = {
  head: () => ({ eyebrow: 'โฆษณา', title: 'โฆษณาของร้าน', sub: 'ร้านที่ซื้อโฆษณาในผลค้นหา ภาพรวมก่อน แยกตามเมืองและตำแหน่ง แล้วค่อยดูรายร้าน ร้านตั้งราคาต่อคลิกและงบเองในหน้าโปรโมตร้าน' }),
  body: () => `<div class="cn-cms" data-shopads>
      <div class="cn-cms__bar"><div class="cn-cms__tools">${C.seg('period', Object.entries(SPAN), '7', { size: 'sm' })}</div></div>
      <div data-main><p class="cn-loading">กำลังโหลด…</p></div></div>`,
  async mount(el) {
    const main = el.querySelector('[data-main]');
    let gone = false, seq = 0;
    const load = async (p = '7') => {
      const mine = ++seq;
      main.innerHTML = '<p class="cn-loading">กำลังโหลด…</p>';
      let r;
      try { r = await adm(`/shop-ads?period=${p}`); } catch (e) { main.innerHTML = C.empty('info', 'โหลดไม่ได้', esc(problem(e))); return; }
      if (gone || mine !== seq) return;
      const k = r.kpis, span = SPAN[p];
      main.innerHTML = `<div class="cn-kpis cn-cms__kpis4">${C.kpi('ร้านที่เปิดโฆษณา', n(k.running), `จาก ${n(k.shops)} ร้านที่เปิดอยู่`)}${C.kpi(`แสดง ${span}`, n(k.views))}
          ${C.kpi(`คลิก ${span}`, n(k.clicks), `อัตราคลิก ${pct(k.clicks, k.views)}`)}${C.kpi(`ค่าคลิกที่เกิด ${span}`, satang(k.cost), 'ยังไม่เรียกเก็บ (รอเฟสการเงิน)')}</div>
        <div class="cn-cms__two cn-cms__split">
          <div class="gk-card cn-cms__card"><div class="gk-table-wrap"><table class="gk-table"><thead><tr><th>เมือง</th><th class="cn-num">ร้าน</th><th class="cn-num">คลิก</th><th class="cn-num">ค่าคลิก</th></tr></thead>
            <tbody>${r.byCity.length ? r.byCity.map((c) => `<tr><td>${esc(c.city)}</td><td class="cn-num">${n(c.shops)}</td><td class="cn-num">${n(c.clicks)}</td><td class="cn-num">${satang(c.cost)}</td></tr>`).join('')
              : `<tr><td colspan="4" class="cn-muted">ยังไม่มีการแสดงโฆษณาในช่วงนี้</td></tr>`}</tbody></table></div></div>
          <div class="gk-card cn-cms__card"><div class="gk-table-wrap"><table class="gk-table"><thead><tr><th>ตำแหน่ง</th><th class="cn-num">แสดง</th><th class="cn-num">คลิก</th><th class="cn-num">อัตราคลิก</th></tr></thead>
            <tbody>${r.byPlacement.length ? r.byPlacement.map((x) => `<tr><td>${esc(SPOT[x.placement] || x.placement)}</td><td class="cn-num">${n(x.views)}</td><td class="cn-num">${n(x.clicks)}</td><td class="cn-num">${pct(x.clicks, x.views)}</td></tr>`).join('')
              : `<tr><td colspan="4" class="cn-muted">ยังไม่มีการแสดงโฆษณาในช่วงนี้</td></tr>`}</tbody></table></div></div>
        </div>
        <div class="gk-card cn-cms__card">${r.shops.length ? `<div class="gk-table-wrap"><table class="gk-table cn-cms__table"><thead><tr><th>ร้าน</th><th class="cn-num">ราคาต่อคลิก</th><th class="cn-num">งบต่อวัน</th>
            <th class="cn-num">แสดง</th><th class="cn-num">คลิก</th><th class="cn-num">ค่าคลิก</th><th>สถานะ</th></tr></thead>
          <tbody>${r.shops.map((s) => `<tr><td class="cn-cms__name"><a href="#/shops/${esc(s.id)}"><b>${esc(s.name)}</b></a><small>${esc(s.city)}</small></td>
            <td class="cn-num" data-l="ราคาต่อคลิก">${satang(s.bidPerClick)}</td><td class="cn-num" data-l="งบต่อวัน">${s.dailyBudget == null ? 'ไม่จำกัด' : satang(s.dailyBudget)}</td>
            <td class="cn-num" data-l="แสดง">${n(s.views)}</td><td class="cn-num" data-l="คลิก">${n(s.clicks)}</td><td class="cn-num" data-l="ค่าคลิก">${satang(s.cost)}</td>
            <td>${C.tag(...AD_STATE[s.state])}</td></tr>`).join('')}</tbody></table></div>`
          : C.empty('layers', 'ยังไม่มีร้านเปิดโฆษณา', 'ร้านเปิดโฆษณาได้เองในหน้าโปรโมตร้านของแอปร้าน')}</div>`;
    };
    C.bindSeg(el.querySelector('.cn-cms__bar'), (name, v) => { if (name === 'period') load(v); });
    await load();
    return () => { gone = true; };
  },
};
