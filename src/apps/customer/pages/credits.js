/* เครดิตรูปภาพ (#/help/credits) — who took every photo in the app and under which licence.
   Most are CC BY or CC BY-SA: this page (linked from the foot of every page) is what lets us use them. */
import * as C from '@gecko-ui-kit/components';
import { MODELS, cityOf } from '../../../data/catalog.js';
import { allShots, photoSrc } from '../../../data/photos.js';
import { icon, esc, BRAND } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { store } from '../../../store.js';

const row = (p, what) => `<li class="cn-credit">
  <a href="${esc(p.page)}" target="_blank" rel="noopener external"><img src="${photoSrc(p)}" alt="" loading="lazy" width="${p.w}" height="${p.h}"></a>
  <div><b>${esc(what)}</b><span>${esc(p.title)}</span>
    <small>${T('ภาพโดย {author}', { author: esc(p.author) })} · ${p.licenseUrl ? `<a href="${esc(p.licenseUrl)}" target="_blank" rel="noopener license external">${esc(p.license)}</a>` : esc(p.license)} · <a href="${esc(p.page)}" target="_blank" rel="noopener external">${T('ต้นฉบับบน Wikimedia Commons')}</a></small></div></li>`;

export default {
  head: () => ({ eyebrow: T('ช่วยเหลือ'), title: T('เครดิตรูปภาพ'), sub: T('รูปถ่ายใน {brand} มาจาก Wikimedia Commons และใช้ตามสัญญาอนุญาตของแต่ละรูป ขอบคุณช่างภาพทุกท่าน', { brand: BRAND }) }),
  body: () => {
    const { models, places } = allShots();
    const n = [...Object.values(models), ...Object.values(places)].flat().length;
    return `<a class="cn-back" href="#/help">${icon('chevL')}${T('ช่วยเหลือ')}</a>
    <p class="cn-busy cn-busy--info">${icon('info')}<span>${T('รูปทั้ง {n} รูปถูกย่อขนาดและครอบตัดให้พอดีกรอบ ไม่ได้แก้ไขอย่างอื่น รูปรถเป็นรูปของรุ่นนั้นจากที่ต่างๆ ไม่ใช่รถคันที่ร้านให้เช่า และรูปสถานที่เป็นรูปของจุดหมาย ไม่ใช่รูปหน้าร้าน', { n })}${store.remote ? '' : ` ${T('(ร้านในเดโมเป็นชื่อสมมติ)')}`}</span></p>
    ${C.card({ title: T('รูปรุ่นรถ'), body: `<ul class="cn-credits">${Object.entries(models).flatMap(([id, list]) => list.map((p) => row(p, MODELS[id]?.name ?? id))).join('')}</ul>` })}
    ${C.card({ title: T('รูปจุดหมาย'), body: `<ul class="cn-credits">${Object.entries(places).flatMap(([id, list]) => list.map((p) => row(p, cityOf(id)?.name ?? id))).join('')}</ul>` })}`;
  },
};
