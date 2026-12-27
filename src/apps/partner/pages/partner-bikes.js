/* รถแต่ละคัน: the second tab of รุ่นรถและราคา (0054, server/routes/partner-bikes.js). Each bike with its plate, year and
   colour, odometer, insurance (พ.ร.บ.) and road tax dates, and whether it is ready, in repair or out on a booking.
   Travellers still book a model; the shop picks one of these bikes when it hands over (partner-booking.js).
   Owners and managers add and change bikes, in a dialog in place; staff see the list. Mockup G2 in output/design/content-gaps. */
import * as C from '@gecko-ui-kit/components';
import { toast, confirm, modal } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { api } from '../../../remote.js';
import { icon, esc, LOCALE } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { field } from './partner-setup.js';
import { errorText } from '../../../error-words.js';
import { thaiDate } from '../../../thai-time.js';

const shopId = () => store.me()?.shops?.[0]?.shopId;
const call = (path, opts = {}) => api(`/partner${path}`, { ...opts, shop: shopId() });
const mayEdit = () => ['owner', 'manager'].includes(store.me()?.shops?.[0]?.role);
const todayIso = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);
const plusDays = (n) => new Date(Date.now() + 7 * 36e5 + n * 864e5).toISOString().slice(0, 10);
const date = (d) => (d ? thaiDate(`${d}T12:00:00+07:00`, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const km = (n) => Number(n || 0).toLocaleString(LOCALE);
/** an expiry date: red once it is within 30 days (or past) */
const soon = (d) => d && d <= plusDays(30);
const expiry = (d) => `<span class="${soon(d) ? 'cn-bikes__late' : ''}">${date(d)}</span>`;
const SAY = { plate_taken: T('ทะเบียนนี้มีในร้านแล้ว'), bike_out: T('รถคันนี้ออกเช่าอยู่ รับคืนก่อนจึงเอาออกจากรายการได้'),
  changed_by_someone_else: T('มีคนแก้รถคันนี้ไปแล้ว โหลดใหม่แล้วลองอีกครั้ง'), owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้านเพิ่มหรือแก้รถได้'),
  unknown_model: T('ไม่พบรุ่นนี้ในร้าน') };

export const statusTag = (k) => (k.outWalkIn ? C.tag(T('ออกเช่าหน้าร้าน'), 'accent') : k.outRef ? C.tag(T('ออกเช่า · {ref}', { ref: k.outRef }), 'accent')
  : k.status === 'repair' ? C.tag(k.statusNote ? T('ซ่อม · {note}', { note: k.statusNote }) : T('ซ่อม'), 'warn')
    : k.insuranceExpiresOn && k.insuranceExpiresOn < todayIso() ? C.tag(T('พ.ร.บ. หมด'), 'bad')
      : k.taxExpiresOn && k.taxExpiresOn < todayIso() ? C.tag(T('ภาษีหมด'), 'bad') : C.tag(T('พร้อม'), 'good'));

const row = (k) => `<div class="cn-bikes__row" data-bike="${esc(k.id)}">
  <div class="cn-bikes__plate"><b>${esc(k.plateNo)}</b><small>${esc(k.plateProvince)}</small></div>
  <div data-th="${T('รุ่น')}">${esc(k.modelName)}</div>
  <div data-th="${T('ปี · สี')}">${[k.modelYear, k.color].filter(Boolean).map(esc).join(' · ') || '—'}</div>
  <div data-th="${T('เลขไมล์')}">${km(k.km)}</div>
  <div data-th="${T('พ.ร.บ. หมด')}">${expiry(k.insuranceExpiresOn)}</div>
  <div data-th="${T('ภาษีหมด')}">${expiry(k.taxExpiresOn)}</div>
  <div data-th="${T('สถานะ')}" class="cn-bikes__status">${statusTag(k)}</div>
  <div class="cn-bikes__act">${mayEdit() ? C.iconBtn('edit', T('แก้รถ {plate}', { plate: k.plateNo }), { size: 'sm', attrs: `data-edit="${esc(k.id)}"` }) : ''}</div>
</div>`;

const formHTML = (k, lines, province) => `<form class="cn-bikes__form" novalidate>
  <div class="cn-form__2">
    ${field(T('รุ่น'), C.select(lines.map((l) => [l.id, l.modelName]), k?.fleetLineId || lines[0]?.id, 'name="fleetLineId" required'))}
    ${field(T('สถานะ'), C.select([['ready', T('พร้อมให้เช่า')], ['repair', T('ซ่อม / ตรวจสภาพ')]], k?.status || 'ready', 'name="status"'))}
  </div>
  <div class="cn-form__2">
    ${field(T('เลขทะเบียน'), `<input class="gk-input" name="plateNo" required minlength="2" maxlength="20" placeholder="${T('เช่น 1กข 1234')}" value="${esc(k?.plateNo ?? '')}">`)}
    ${field(T('จังหวัด'), `<input class="gk-input" name="plateProvince" required minlength="2" maxlength="40" placeholder="${T('เช่น เชียงใหม่')}" value="${esc(k?.plateProvince ?? province)}">`)}
  </div>
  <label class="gk-field" data-note ${k?.status === 'repair' ? '' : 'hidden'}><span>${T('ซ่อมอะไร')}</span><input class="gk-input" name="statusNote" maxlength="200" placeholder="${T('เช่น เปลี่ยนยาง')}" value="${esc(k?.statusNote ?? '')}"></label>
  <div class="cn-form__3">
    ${field(T('ปี (ค.ศ.)'), `<input class="gk-input" name="modelYear" type="number" inputmode="numeric" min="1990" max="2100" placeholder="2024" value="${esc(k?.modelYear ?? '')}">`)}
    ${field(T('สี'), `<input class="gk-input" name="color" maxlength="30" placeholder="${T('เช่น ขาว')}" value="${esc(k?.color ?? '')}">`)}
    ${field(T('เลขไมล์ (กม.)'), `<input class="gk-input" name="odometerKm" type="number" inputmode="numeric" min="0" max="2000000" value="${esc(k?.km ?? 0)}">`)}
  </div>
  <div class="cn-form__2">
    ${field(T('พ.ร.บ. หมดอายุ'), `<input class="gk-input" name="insuranceExpiresOn" type="date" value="${esc(k?.insuranceExpiresOn ?? '')}">`)}
    ${field(T('ภาษีรถหมดอายุ'), `<input class="gk-input" name="taxExpiresOn" type="date" value="${esc(k?.taxExpiresOn ?? '')}">`)}
  </div>
  <p class="cn-muted cn-small">${icon('info')} ${T('รถซ่อม หรือ พ.ร.บ./ภาษีหมดแล้ว เลือกตอนส่งมอบไม่ได้ · ระบบส่งอีเมลเตือนร้านก่อนหมด 30 วัน')}</p>
</form>`;

/** the tab's content, drawn once its data is in */
export function bikesPane(el) {
  let bikes = [], lines = [], gone = false;
  const box = el;

  const draw = () => {
    const ready = bikes.filter((k) => !k.outRef && !k.outWalkIn && k.ready).length, repair = bikes.filter((k) => k.status === 'repair').length;
    const ins = bikes.filter((k) => soon(k.insuranceExpiresOn)).length, tax = bikes.filter((k) => soon(k.taxExpiresOn)).length;
    box.innerHTML = !bikes.length
      ? `<div class="gk-card">${C.empty('moto', T('ยังไม่มีรถรายคัน'), T('เพิ่มทะเบียนรถทุกคัน เพื่อเลือกคันตอนส่งมอบ เก็บเลขไมล์ และเตือนก่อน พ.ร.บ./ภาษีหมด'),
        mayEdit() ? C.btn(T('เพิ่มรถ'), { variant: 'primary', icon: 'plus', attrs: 'data-add' }) : '')}</div>`
      : `<div class="cn-kpis">
          ${C.kpi(T('พร้อมให้เช่า'), `${C.num(ready)} <small>${T('คัน')}</small>`, T('จากทั้งหมด {n} คัน', { n: bikes.length }))}
          ${C.kpi(T('ซ่อม/ตรวจสภาพ'), `${C.num(repair)} <small>${T('คัน')}</small>`, '', repair ? 'cn-kpi--warn' : '')}
          ${C.kpi(T('พ.ร.บ. หมดใน 30 วัน'), `${C.num(ins)} <small>${T('คัน')}</small>`, '', ins ? 'cn-kpi--bad' : '')}
          ${C.kpi(T('ภาษีหมดใน 30 วัน'), `${C.num(tax)} <small>${T('คัน')}</small>`, '', tax ? 'cn-kpi--bad' : '')}
        </div>
        <div class="gk-card cn-bikes">
          <div class="cn-bikes__head"><span>${T('ทะเบียน')}</span><span>${T('รุ่น')}</span><span>${T('ปี · สี')}</span><span>${T('เลขไมล์')}</span><span>${T('พ.ร.บ. หมด')}</span><span>${T('ภาษีหมด')}</span><span>${T('สถานะ')}</span><span></span></div>
          ${bikes.map(row).join('')}
        </div>
        <div class="cn-bikes__foot"><p class="cn-muted">${icon('info')} ${T('ระบบเตือนทางอีเมลก่อน พ.ร.บ./ภาษีหมด 30 วัน · รถที่เอกสารหมดแล้วเลือกตอนส่งมอบไม่ได้')}</p>
          ${mayEdit() ? C.btn(T('เพิ่มรถ'), { variant: 'primary', icon: 'plus', attrs: 'data-add' }) : ''}</div>`;
    C.animateBits(box);   // the numbers in the cards count up
    /* the count on the tab, as in the mockup: รถแต่ละคัน · 18 */
    const tab = document.querySelector('[data-seg="fleettab"] [data-v="bikes"]');
    if (tab) { tab.querySelector('.gk-seg__count')?.remove(); if (bikes.length) tab.insertAdjacentHTML('beforeend', `<span class="gk-seg__count">${bikes.length}</span>`); }
  };

  const load = async () => {
    try {
      const [b, f] = await Promise.all([call('/bikes'), call('/fleet')]);
      if (gone) return;
      bikes = b.bikes;
      lines = f.lines.map((l) => ({ id: l.id, modelName: l.modelName }));
      draw();
    } catch { if (!gone) box.innerHTML = `<p class="cn-muted">${T('โหลดรายการรถไม่สำเร็จ')}</p>`; }
  };

  const open = (k, anchor) => {
    const counts = {};
    bikes.forEach((x) => { counts[x.plateProvince] = (counts[x.plateProvince] || 0) + 1; });
    const province = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
    modal({ title: k ? T('แก้รถ {plate}', { plate: k.plateNo }) : T('เพิ่มรถ'), sub: k ? `${k.modelName} · ${k.plateProvince}` : T('รถหนึ่งคัน ทะเบียนเดียว'),
      anchor, body: C.raw(formHTML(k, lines, province)),
      foot: C.raw(`${k ? C.btn(T('เอาออกจากรายการ'), { variant: 'ghost', attrs: 'data-remove' }) : ''}<span class="cn-grow"></span>
        ${C.btn(T('ยกเลิก'), { attrs: 'data-close' })}${C.btn(k ? T('บันทึก') : T('เพิ่มรถ'), { variant: 'primary', icon: 'check', attrs: 'data-save' })}`),
      onMount: (m, close) => {
        const f = m.querySelector('form');
        f.elements.status.addEventListener('change', () => { m.querySelector('[data-note]').hidden = f.elements.status.value !== 'repair'; });
        const read = () => {
          const v = (n) => f.elements[n].value.trim();
          return { fleetLineId: v('fleetLineId'), plateNo: v('plateNo'), plateProvince: v('plateProvince'), modelYear: v('modelYear') ? Number(v('modelYear')) : null,
            color: v('color') || null, odometerKm: Number(v('odometerKm') || 0), insuranceExpiresOn: v('insuranceExpiresOn') || null, taxExpiresOn: v('taxExpiresOn') || null,
            status: v('status'), statusNote: v('statusNote') || null, ...(k ? { rowVersion: k.rowVersion } : {}) };
        };
        const save = async (btn) => {
          if (!f.reportValidity()) return;
          btn.disabled = true;
          try {
            const r = await call(k ? `/bikes/${k.id}` : '/bikes', { method: k ? 'PATCH' : 'POST', body: read() });
            bikes = k ? bikes.map((x) => (x.id === k.id ? r.bike : x)) : [...bikes, r.bike].sort((a, b) => a.modelName.localeCompare(b.modelName) || a.plateNo.localeCompare(b.plateNo));
            draw(); close();
            toast(k ? T('บันทึกรถ {plate} แล้ว', { plate: r.bike.plateNo }) : T('เพิ่มรถ {plate} แล้ว', { plate: r.bike.plateNo }), { icon: 'check' });
          } catch (e) {
            btn.disabled = false;
            toast(SAY[e.code] || errorText(e) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
            if (e.code === 'plate_taken') f.elements.plateNo.focus();
          }
        };
        m.querySelector('[data-save]').addEventListener('click', (e) => save(e.currentTarget));
        f.addEventListener('submit', (e) => { e.preventDefault(); save(m.querySelector('[data-save]')); });
        m.querySelector('[data-remove]')?.addEventListener('click', async (e) => {
          if (!(await confirm({ title: T('เอารถ {plate} ออกจากรายการ?', { plate: k.plateNo }), anchor: e.currentTarget, danger: true, ok: T('เอาออก'), cancel: T('ยังก่อน'),
            body: T('บันทึกส่งมอบเดิมของรถคันนี้ยังอยู่ครบ จำนวนรถที่เปิดขายไม่เปลี่ยน (ตั้งที่แท็บรุ่นและราคา)') }))) return;
          try {
            await call(`/bikes/${k.id}`, { method: 'DELETE' });
            bikes = bikes.filter((x) => x.id !== k.id); draw(); close();
            toast(T('เอารถ {plate} ออกแล้ว', { plate: k.plateNo }), { icon: 'check' });
          } catch (err) { toast(SAY[err.code] || errorText(err) || T('ทำไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); }
        });
      } });
  };

  box.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]'), edit = e.target.closest('[data-edit]');
    if (add) open(null, add);
    if (edit) open(bikes.find((k) => k.id === edit.dataset.edit), edit);
  });
  load();
  return () => { gone = true; };
}
