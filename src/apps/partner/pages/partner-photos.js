/* รูปร้าน — the shop's photos, on its setup page (a new shop) and on "ข้อมูลร้าน" (an open one). The first photo is the
   shop's cover: its page, the shop cards and the map; a search result shows the bike's own photo (รล-18). The API makes each photo safe to show (resized, the GPS position and camera data in the
   file removed: server/lib/images.js); here a big photo is first made smaller in the browser, so a phone sends less. */
import { toast, confirm } from '@gecko-ui-kit/overlays';
import { icon, esc } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';

const MAX = 30;
const SAY = { not_an_image: T('ไฟล์นี้ไม่ใช่รูป (ใช้ JPG, PNG หรือ WebP)'), image_too_small: T('รูปเล็กเกินไป ต้องกว้างอย่างน้อย 400 พิกเซล'), file_too_large: T('ไฟล์ใหญ่เกิน 15 MB'),
  duplicate_photo: T('มีรูปนี้แล้ว'), too_many_photos: T('ใส่ได้สูงสุด {n} รูป', { n: MAX }), owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้าน'), photos_changed: T('รูปเปลี่ยนไป โหลดหน้าใหม่แล้วลองอีกครั้ง') };
const problem = (e) => SAY[e.code] || errorText(e) || T('ทำไม่สำเร็จ ลองอีกครั้ง');

/** a big photo made smaller (2400 px, JPEG) before it is sent; turned upright by the browser. Anything it cannot read goes as it is. */
async function shrink(file) {
  if (file.size < 2_500_000 && /^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const cv = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.88));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

const gridHTML = (photos) => photos.length
  ? `<ul class="cn-photos__grid">${photos.map((p, i) => `<li data-photo="${p.id}">
      <figure><img src="${esc(p.src)}" alt="${esc(p.caption || '')}" loading="lazy" width="${p.width}" height="${p.height}">
        ${i === 0 ? `<span class="cn-photos__cover">${T('รูปปก')}</span>` : ''}</figure>
      <input class="gk-input" data-caption maxlength="200" value="${esc(p.caption || '')}" placeholder="${T('คำบรรยาย (ไม่บังคับ)')}" aria-label="${T('คำบรรยายรูป {n}', { n: i + 1 })}">
      <span class="cn-photos__acts">
        <button type="button" class="gk-btn gk-btn--ghost gk-btn--sm" data-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="${T('เลื่อนไปก่อนหน้า')}">${icon('chevL')}</button>
        <button type="button" class="gk-btn gk-btn--ghost gk-btn--sm" data-move="1" ${i === photos.length - 1 ? 'disabled' : ''} aria-label="${T('เลื่อนไปถัดไป')}">${icon('chevR')}</button>
        <button type="button" class="gk-btn gk-btn--ghost gk-btn--sm" data-del aria-label="${T('ลบรูป {n}', { n: i + 1 })}">${icon('trash')}</button>
      </span></li>`).join('')}</ul>`
  : `<p class="cn-photos__none">${icon('image')}<span>${T('ยังไม่มีรูป ร้านที่มีรูปหน้าร้านและรถจริงได้รับการจองมากกว่า')}</span></p>`;

/** the section's HTML; then photos(el, call) wires it (call = the page's API helper for /partner…) */
export const photosHTML = (title = T('รูปร้าน')) => `<section class="gk-card cn-setup__card cn-photos" data-photos>
  <div class="cn-photos__head"><h2 class="cn-h3">${title}</h2>
    <label class="gk-btn gk-btn--sm">${icon('upload')}<span>${T('เพิ่มรูป')}</span><input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple hidden data-file></label></div>
  <p class="cn-muted">${T('หน้าร้าน รถจริง จุดรับรถ · รูปแรกเป็นรูปปกบนหน้าร้านและการ์ดร้าน ส่วนผลค้นหาใช้รูปรุ่นรถ · ระบบลบตำแหน่ง GPS และข้อมูลกล้องในไฟล์ออกให้ · ห้ามใช้รูปคนที่ไม่ได้ขออนุญาต หรือรูปจากร้านอื่น')}</p>
  <p class="cn-photos__busy" data-busy hidden></p>
  <div data-grid><p class="cn-loading">${T('กำลังโหลด…')}</p></div>
</section>`;

export function photos(root, call) {
  const box = root.querySelector('[data-photos]'), grid = box.querySelector('[data-grid]'), busy = box.querySelector('[data-busy]');
  let list = [];
  const draw = () => { grid.innerHTML = gridHTML(list); };
  const load = async () => { list = (await call('/photos')).photos; draw(); };
  load().catch(() => { grid.innerHTML = `<p class="cn-busy">${T('โหลดรูปไม่ได้')}</p>`; });

  box.querySelector('[data-file]').addEventListener('change', async (e) => {
    const files = [...e.target.files].slice(0, MAX - list.length);
    e.target.value = '';
    if (!files.length) return toast(SAY.too_many_photos, { warn: true });
    let done = 0;
    for (const f of files) {
      busy.hidden = false; busy.textContent = T('กำลังอัปโหลด {n}/{total}…', { n: done + 1, total: files.length });
      try {
        const fd = new FormData(); fd.append('file', await shrink(f));
        list.push((await call('/photos', { method: 'POST', body: fd })).photo); done++; draw();
      } catch (err) { toast(`${f.name}: ${problem(err)}`, { warn: true }); }
    }
    busy.hidden = true;
    if (done) toast(T(done === 1 ? 'เพิ่ม {n} รูปแล้ว·1' : 'เพิ่ม {n} รูปแล้ว', { n: done }), { icon: 'check' });
  });

  grid.addEventListener('change', async (e) => {
    const inp = e.target.closest('[data-caption]'); if (!inp) return;
    const id = inp.closest('[data-photo]').dataset.photo;
    try { await call(`/photos/${id}`, { method: 'PATCH', body: { caption: inp.value.trim() } }); list.find((p) => p.id === id).caption = inp.value.trim(); toast(T('บันทึกคำบรรยายแล้ว'), { icon: 'check' }); }
    catch (err) { toast(problem(err), { warn: true }); }
  });

  grid.addEventListener('click', async (e) => {
    const li = e.target.closest('[data-photo]'); if (!li) return;
    const i = list.findIndex((p) => p.id === li.dataset.photo);
    const mv = e.target.closest('[data-move]');
    if (mv) {
      const j = i + Number(mv.dataset.move); if (j < 0 || j >= list.length) return;
      const next = list.slice(); [next[i], next[j]] = [next[j], next[i]];
      try { list = (await call('/photos/order', { method: 'PUT', body: { ids: next.map((p) => p.id) } })).photos; draw(); }
      catch (err) { toast(problem(err), { warn: true }); }
      return;
    }
    if (e.target.closest('[data-del]')) {
      if (!(await confirm({ title: T('ลบรูปนี้?'), body: i === 0 ? T('รูปถัดไปจะเป็นรูปปกแทน') : T('ลูกค้าจะไม่เห็นรูปนี้อีก'), ok: T('ลบรูป'), danger: true }))) return;
      try { await call(`/photos/${li.dataset.photo}`, { method: 'DELETE' }); list.splice(i, 1); draw(); toast(T('ลบรูปแล้ว'), { icon: 'check' }); }
      catch (err) { toast(problem(err), { warn: true }); }
    }
  });
}
