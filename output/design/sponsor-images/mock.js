/* Mockup · sponsor logos and ad pictures (docs/DATA-SOURCE-AUDIT.md ข้อ 7 and 10): today a sponsor shows as a kit icon
   on its brand colour, and its ad picture is drawn from that icon (src/data/sponsors.js logo, adArt).
   ?o=A|B, &phone for 375 px.
   A: one upload, a square logo. It replaces the icon everywhere; the ad picture is still drawn, with the logo on it.
   B: two uploads, the logo and a 4:3 ad picture for the ad between search results and on shop pages.
   The brands are the demo's made-up ones; their "logos" are drawn here, the photos are the site's own. */
import '@gecko-ui-kit/tokens/style.css';
import '@gecko-ui-kit/tokens/page.css';
import '@gecko-ui-kit/components/style.css';
import '@gecko-ui-kit/overlays/style.css';
import '/src/styles.css';
import * as C from '@gecko-ui-kit/components';
import { DEMO_SPONSORS, logo as iconLogo } from '/src/data/sponsors.js';

const q = new URLSearchParams(location.search), o = q.get('o') || 'A', phone = q.has('phone');
const ic = (n) => C.icon(n);
const esc = C.esc;

/* a made-up logo as an uploaded file would be: a square picture */
const mark = (bg, fg, text, shape = 'r') => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="240" height="240">${
  shape === 'c' ? `<circle cx="60" cy="60" r="60" fill="${bg}"/>` : `<rect width="120" height="120" rx="28" fill="${bg}"/>`}<text x="60" y="${text.length > 2 ? 72 : 78}" text-anchor="middle" font-family="Arial Black,Arial,sans-serif" font-weight="900" font-size="${text.length > 2 ? 34 : 54}" fill="${fg}" letter-spacing="-2">${text}</text></svg>`)}`;
const LOGOS = {
  saferide: mark('#2563eb', '#fff', 'SR'), ploen: mark('#f2542d', '#fff', 'P', 'c'), tuktik: mark('#0f9f9a', '#fff', 'tt'),
  fuelgo: mark('#ffd400', '#1b1b1b', 'FG', 'c'), riverlight: mark('#7c4dff', '#fff', 'RL'), mapmate: mark('#16a34a', '#fff', 'MM'),
};
const PHOTOS = { saferide: '/scooter-sunset.webp', ploen: '/photos/models/adv160-1.jpg', tuktik: '/photos/places/bkk-1.jpg' };
const S = DEMO_SPONSORS.filter((s) => LOGOS[s.id]).map((s) => ({ ...s, src: LOGOS[s.id], photo: PHOTOS[s.id] || null }));
const sp = (id) => S.find((s) => s.id === id);

/* the brand as the site would show it with an uploaded logo: the picture in place of the icon */
const logo = (s, cls = '') => `<span class="cn-logo ${cls}"><img class="mk-lg" src="${s.src}" alt="" width="22" height="22">${esc(s.name)}</span>`;
/* option A's ad picture: drawn as today, the logo in the middle instead of the icon */
const drawnArt = (s) => `<div class="mk-art" style="--c:${s.color}"><img src="${s.src}" alt=""></div>`;
const photoArt = (s) => `<div class="mk-art mk-art--photo"><img src="${s.photo}" alt=""></div>`;

const OPT = {
  A: { tag: 'แบบ A · โลโก้อย่างเดียว', title: 'อัปโหลดโลโก้รูปเดียว ใช้แทนไอคอนทุกที่',
    sub: 'ทีมงานอัปโหลดโลโก้สี่เหลี่ยมจัตุรัส 1 รูปต่อแบรนด์ แสดงในแถบผู้สนับสนุน คูปองในหน้าสิทธิพิเศษ และแบนเนอร์ผู้สนับสนุนหลัก · ภาพในโฆษณายังวาดจากสีแบรนด์เหมือนเดิม แต่ใช้โลโก้แทนไอคอน · ยังไม่มีโลโก้ = ใช้ไอคอนกับสีแบรนด์อย่างตอนนี้' },
  B: { tag: 'แบบ B · โลโก้ + ภาพโฆษณา', title: 'โลโก้ 1 รูป และภาพโฆษณาอีก 1 รูป',
    sub: 'เหมือนแบบ A และเพิ่มภาพโฆษณาแนวนอน 4:3 ที่แสดงในโฆษณาแทรกผลค้นหาและหน้าร้าน (ภาพจริงจากแบรนด์ ดึงสายตากว่า) · หน้าแก้ไขเห็นตัวอย่างว่าภาพถูกตัดอย่างไรในการ์ดผลค้นหาและบนมือถือ · ยังไม่มีภาพ = วาดจากสีแบรนด์และโลโก้แบบ A' },
}[o];

/* ---------- หลังบ้าน: the sponsor's drawer, its new pictures part ---------- */
const tile = ({ label, hint, src, wide = false, help }) => `
  <div class="gk-field mk-up">
    <span>${label}</span>
    <div class="mk-up__row ${wide ? 'is-wide' : ''}">
      <div class="mk-up__pic ${wide ? 'is-wide' : ''}">${src ? `<img src="${src}" alt="">` : `${ic('image')}<small>ลากไฟล์มาวาง หรือกดเลือก</small>`}</div>
      <div class="mk-up__side">
        <small class="cn-muted">${hint}</small>
        <div class="mk-up__btns">${C.btn(src ? 'เปลี่ยนรูป' : 'เลือกรูป', { size: 'sm', icon: 'image' })}${src ? C.btn('ลบ', { size: 'sm', variant: 'ghost' }) : ''}</div>
        ${help ? `<small class="mk-up__help">${ic('info')}${help}</small>` : ''}
      </div>
    </div>
  </div>`;

const crops = (s) => `
  <div class="gk-field"><span>ตัวอย่างการตัดภาพ</span>
    <div class="mk-crops">
      <figure><div class="mk-crop mk-crop--card"><img src="${s.photo}" alt=""></div><figcaption>การ์ดในผลค้นหา 4:3</figcaption></figure>
      <figure><div class="mk-crop mk-crop--phone"><img src="${s.photo}" alt=""></div><figcaption>มือถือ 16:9</figcaption></figure>
      <figure><div class="mk-crop mk-crop--shop"><img src="${s.photo}" alt=""></div><figcaption>หน้าร้าน แถบข้าง</figcaption></figure>
    </div>
  </div>`;

const drawer = (s) => `
  <section class="gk-card mk-drawer ${phone ? 'mk-sheet' : ''}">
    <header class="mk-drawer__head"><div><h3>${esc(s.name)}</h3><div class="mk-tags">${C.tag('แสดงอยู่', 'good')}<small class="cn-muted">1 ธ.ค. 2026 – 28 ก.พ. 2027</small></div></div>${C.iconBtn('close', 'ปิด')}</header>
    <div class="cn-kpis cn-kpis--3">${C.kpi('แสดง 30 วัน', '12,480')}${C.kpi('คลิก', '412')}${C.kpi('อัตราคลิก', '3.3%')}</div>
    <div class="mk-face">${logo(s)}<small class="cn-muted">หน้าตาในเว็บ</small></div>
    <h4 class="mk-sec">${ic('image')} รูปของแบรนด์ <span class="mk-new">ใหม่</span></h4>
    ${tile({ label: 'โลโก้', hint: 'สี่เหลี่ยมจัตุรัส PNG JPG WebP หรือ SVG · อย่างน้อย 256 × 256 px · ไม่เกิน 2 MB', src: s.src,
      help: 'พื้นหลังโปร่งใสดีที่สุด ระบบย่อเป็นหลายขนาดให้เอง' })}
    ${o === 'B' ? `${tile({ label: 'ภาพโฆษณา (ไม่บังคับ)', hint: 'แนวนอน 4:3 JPG หรือ WebP · อย่างน้อย 1200 × 900 px · ไม่เกิน 5 MB · ห้ามมีข้อความบนภาพเกินครึ่ง', src: s.photo, wide: true,
      help: 'ไม่ใส่ = ใช้ภาพที่วาดจากสีแบรนด์และโลโก้' })}${crops(s)}` : ''}
    <div class="cn-cms__two">${C.field(o === 'A' ? 'ไอคอนสำรอง (ใช้เมื่อยังไม่มีโลโก้)' : 'ไอคอนสำรอง', C.select([['lock', 'lock']], 'lock', ''))}
      ${C.field('สีแบรนด์ (พื้นของภาพโฆษณาที่วาดให้)', `<input class="gk-input cn-cms__color" type="color" value="${s.color}">`)}</div>
    <p class="mk-more cn-muted">${ic('chevD')} ชื่อแบรนด์ ระดับ ข้อเสนอ โค้ด ตำแหน่งโฆษณา ช่วงสัญญา (เหมือนเดิม)</p>
    <label class="gk-field cn-cms__why"><span>เหตุผลที่แก้ (เก็บในประวัติการแก้ไข)</span><input class="gk-input" value="แบรนด์ส่งโลโก้${o === 'B' ? 'และภาพโฆษณา' : ''}ชุดใหม่"></label>
    <footer class="mk-drawer__foot">${C.btn('พักการแสดง', { size: 'sm' })}${C.btn('ปิดสัญญา', { size: 'sm', variant: 'ghost' })}<span class="cn-cms__grow"></span>${C.btn('บันทึก', { variant: 'primary', size: 'sm' })}</footer>
  </section>`;

const listBehind = () => `
  <section class="gk-card mk-list">
    <table class="gk-table"><thead><tr><th>แบรนด์</th><th>ระดับ</th><th class="cn-num">แสดง 30 วัน</th><th class="cn-num">คลิก</th><th>สถานะ</th></tr></thead>
    <tbody>${S.map((s, i) => `<tr class="${i === 0 ? 'is-on' : ''}"><td>${s.id === 'mapmate' ? iconLogo(s) : logo(s)}${s.id === 'mapmate' ? '<small class="mk-warn">ยังไม่มีโลโก้ ใช้ไอคอน</small>' : ''}</td><td>${s.tier === 'main' ? 'ผู้สนับสนุนหลัก' : s.tier === 'gold' ? 'ผู้สนับสนุน' : 'พาร์ทเนอร์'}</td><td class="cn-num">${[12480, 9310, 6020, 4410, 2380, 1290][i]?.toLocaleString() || '–'}</td><td class="cn-num">${[412, 260, 188, 97, 71, 30][i] || '–'}</td><td>${C.tag('แสดงอยู่', 'good')}</td></tr>`).join('')}</tbody></table>
  </section>`;

/* ---------- บนเว็บ ---------- */
const bar = () => `
  <div class="cn-spbar mk-bar"><span class="cn-spbar__label">${ic('sparkle')}<span>ผู้สนับสนุน</span></span>
    <div class="cn-spbar__strip"><ul>${S.map((s) => `<li><a>${s.id === 'mapmate' ? iconLogo(s) : logo(s)}<small>${esc(s.sub)}</small></a></li>`).join('')}</ul></div>
    <a class="cn-spbar__all"><span>ดูสิทธิพิเศษทั้งหมด</span>${ic('arrowR')}</a></div>`;

const coupon = (s) => `
  <article class="cn-tix" style="--c:${s.color}"><div class="cn-tix__in">
    <div class="cn-tix__main"><div class="cn-tix__top">${logo(s)}</div><small class="cn-muted">${esc(s.sub)}</small><p class="cn-tix__offer">${esc(s.offer)}</p></div>
    <div class="cn-tix__stub">${C.copyField(s.code, { mono: true })}</div></div></article>`;

const banner = (s) => `
  <article class="cn-spban" style="--c:${s.color}">
    <div class="cn-spban__top">${logo(s, 'cn-logo--on')}<small>ผู้สนับสนุนหลัก</small></div>
    <small class="cn-spban__sub">${esc(s.sub)}</small><p class="cn-spban__offer">${esc(s.offer)}</p>
    <div class="cn-spban__code">${C.copyField(s.code, { mono: true })}</div></article>`;

const shopCard = (name, area, price, img) => `
  <article class="gk-card mk-card"><div class="mk-card__img"><img src="${img}" alt=""></div>
    <div class="mk-card__body"><b>${name}</b><small class="cn-muted">${area}</small><span class="mk-card__price">เริ่ม <b>฿${price}</b>/วัน</span></div></article>`;

const adCard = (s) => `
  <article class="gk-card mk-card mk-ad"><div class="mk-card__img">${o === 'B' ? photoArt(s) : drawnArt(s)}<span class="mk-ad__lbl">ได้รับการสนับสนุน</span></div>
    <div class="mk-card__body"><span class="mk-ad__brand">${logo(s, 'cn-logo--sm')}</span><b>ขี่เที่ยวอุ่นใจ คุ้มครองรายวัน</b>
      <small class="cn-muted">ประกันอุบัติเหตุผู้ขับขี่ เริ่ม ฿39/วัน สมัครในมือถือ 2 นาที</small><span class="gk-btn gk-btn--sm mk-ad__cta">ดูแผนประกัน ${ic('arrowR')}</span></div></article>`;

const web = () => `
  <section class="mk-web">
    <h3 class="mk-h">${ic('globe')} บนเว็บ · หน้าแรก ใต้ช่องค้นหา</h3>
    ${bar()}
    <h3 class="mk-h">${ic('search')} บนเว็บ · ผลค้นหาเชียงใหม่ (โฆษณาแทรกช่องที่ 3)</h3>
    <div class="mk-grid">${shopCard('นิมมาน วีลส์', 'นิมมานเหมินท์ · 1.2 กม.', 220, '/photos/models/click125-1.jpg')}${shopCard('Old City Riders', 'คูเมือง · 0.8 กม.', 250, '/photos/models/adv160-2.jpg')}
      ${adCard(sp('saferide'))}${phone ? '' : shopCard('Ping River Bikes', 'ริมปิง · 2.1 กม.', 199, '/photos/models/cb500x-1.jpg')}</div>
    <h3 class="mk-h">${ic('tag')} บนเว็บ · หน้าสิทธิพิเศษ</h3>
    <div class="mk-perks">${banner(sp('saferide'))}<div class="mk-tixes">${coupon(sp('tuktik'))}${coupon(sp('fuelgo'))}</div></div>
  </section>`;

document.querySelector('#app').innerHTML = `
  <div class="mk ${phone ? 'phone' : ''}">
    <span class="mk__tag">${OPT.tag}</span>
    <div><h1 class="mk__title">${OPT.title}</h1><p class="mut">${OPT.sub}</p></div>
    ${phone ? `${drawer(sp('saferide'))}${web()}` : `<h3 class="mk-h">${ic('sliders')} หลังบ้าน › โฆษณา › ผู้สนับสนุน › แก้ไข (ลิ้นชักทางขวา)</h3>
      <div class="mk-split">${listBehind()}${drawer(sp('saferide'))}</div>${web()}`}
  </div>`;
