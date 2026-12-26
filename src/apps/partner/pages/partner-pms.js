/* จัดการร้าน › เชื่อมต่อ PMS — connect the shop's own management system, choose which model each of its bikes
   is sold as, sync, and read the log. Ported from KheePai's host-pms.js; here a PMS unit (one bike) feeds a model's count. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { toast, bgTask, confirm } from '@gecko-ui-kit/overlays';
import { MODELS, modelByName, typeLabel, shopOf } from '../../../data/catalog.js';
import { store, MY_SHOP } from '../../../store.js';
import { baht, icon, esc, dShort, bikesText, daysText, BRAND, segField } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { createPms, syncAll, pullEvents, retryPending, startAutoSync, MOCK_URL, CHANNEL, SIGNATURE_HEADER, TIMESTAMP_HEADER } from '../../../api/pms.js';

const ago = (t) => { if (!t) return T('ยังไม่เคย'); const m = Math.round((Date.now() - new Date(t)) / 60e3); return m < 1 ? T('เมื่อสักครู่') : m < 60 ? T('{n} นาทีที่แล้ว', { n: m }) : `${dShort(t)} ${thaiClock(t)}`; };
const secret = () => (store.pms().secret ||= 'whsec_' + [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, '0')).join(''));
const LOG_ICON = { good: 'check', bad: 'alert', warn: 'alert', info: 'refresh' };

function statusAlert() {
  const p = store.pms();
  if (p.connected && p.status === 'error') return { tone: 'bad', title: T('เชื่อมต่อ PMS มีปัญหา'), body: `${esc(p.error || '')} · ${T('ซิงก์ล่าสุด {when}', { when: ago(p.lastSync) })}` };
  if (p.connected) return { tone: 'good', title: T('เชื่อมต่อกับ {name} แล้ว', { name: esc(p.property?.name || 'PMS') }), body: `${T('ซิงก์ล่าสุด {when}', { when: ago(p.lastSync) })} · ${T('{units} คันในระบบร้าน ขายเป็น {models} รุ่น', { units: (p.units || []).length, models: Object.keys(store.pmsUnitsByModel()).length })} · ${p.interval ? T('ดึงอัปเดตทุก {n} นาที', { n: p.interval }) : T('ซิงก์ด้วยตัวเอง')}` };
  return { tone: 'info', title: T('ยังไม่ได้เชื่อมต่อ PMS'), body: T('เชื่อมระบบหลังร้าน (PMS) เพื่อให้จำนวนรถ วันไม่ว่าง และราคาบน {brand} ตรงกับที่ร้านตลอดเวลา และส่งการจองเข้าระบบร้านทันทีที่ลูกค้าจอง ลดการจองซ้อนกับลูกค้าหน้าร้าน', { brand: BRAND }) };
}

function mappingRows() {
  const p = store.pms(), base = shopOf(MY_SHOP).fleet.map((l) => MODELS[l.model]);
  if (!p.units?.length) return C.empty('layers', T('ยังไม่มีรายการรถจาก PMS'), T('กด "ทดสอบการเชื่อมต่อ" หรือ "เชื่อมต่อ" เพื่อดึงรายการรถ'));
  return `<div class="gk-table-wrap"><table class="gk-table cn-maptable"><thead><tr><th>${T('รถใน PMS')}</th><th>${T('ราคา/วัน')}</th><th>${T('สถานะ')}</th><th>${T('วันไม่ว่าง (120 วัน)')}</th><th>${T('ขายบน {brand} เป็นรุ่น', { brand: BRAND })}</th></tr></thead><tbody>
    ${p.units.map((u) => {
      const cur = p.mapping?.[u.id] ?? 'auto', auto = modelByName(u.model);
      return `<tr><td><b>${esc(u.name)}</b><small class="cn-muted">${esc(u.id)} · ${esc(typeLabel(u.type))} ${u.cc} cc</small></td><td>${baht(u.rate)}</td>
        <td>${u.status === 'active' ? C.tag(T('พร้อมเช่า'), 'good') : C.tag(T('ซ่อมบำรุง'), 'warn')}</td>
        <td>${p.connected ? daysText((p.blocked?.[u.id] || []).length) : '–'}</td>
        <td><select class="gk-input cn-mapsel" data-unit="${esc(u.id)}" aria-label="${T('รุ่นของ {name}', { name: esc(u.name) })}">
          <option value="auto" ${cur === 'auto' ? 'selected' : ''}>${auto ? T('อัตโนมัติ: {model}', { model: esc(auto.name) }) : T('สร้างรุ่นใหม่: {model}', { model: esc(u.model) })}</option>
          ${base.filter((m) => m.id !== auto?.id).map((m) => `<option value="${m.id}" ${cur === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
          <option value="ignore" ${cur === 'ignore' ? 'selected' : ''}>${T('ไม่ซิงก์คันนี้')}</option></select></td></tr>`;
    }).join('')}</tbody></table></div>`;
}

const logsHTML = () => {
  const logs = store.pms().logs || [];
  return logs.length ? `<ul class="cn-log">${logs.map((l) => `<li class="is-${l.level}">${icon(LOG_ICON[l.level] || 'info')}<span>${esc(l.text)}</span><small>${ago(l.at)}</small></li>`).join('')}</ul>`
    : `<p class="cn-muted">${T('ยังไม่มีกิจกรรม')}</p>`;
};

import apiPage from './partner-pms-api.js';
import { thaiClock } from '../../../thai-time.js';

/* in this browser (the demo with no API); on the API the server keeps the link: partner-pms-api.js */
const demoPage = {
  head: () => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('เชื่อมต่อ PMS'), sub: T('ซิงก์จำนวนรถ วันไม่ว่าง ราคา และการจอง กับระบบจัดการหลังร้านของคุณผ่าน API') }),
  body: () => {
    const p = store.pms(), mock = !p.baseUrl || p.baseUrl === MOCK_URL;
    return `
    <div id="cn-pms-status" data-rise></div>
    <div class="cn-pms-grid">
      ${C.card({ title: T('การเชื่อมต่อ'), sub: T('ใช้ API key ที่ออกจากระบบ PMS ของคุณ'), body: `
        <form id="cn-pms-form" class="cn-form" autocomplete="off">
          ${segField(T('ประเภทระบบ'), C.seg('kind', [['mock', T('ระบบทดลอง')], ['rest', T('PMS ของร้าน (API)')]], mock ? 'mock' : 'rest', { size: 'sm' }))}
          ${C.field('API Base URL', C.input({ value: p.baseUrl || MOCK_URL, placeholder: 'https://pms.yourshop.com/api/v1', a: 'name="baseUrl" required' }), T('ปลายทางที่รองรับ PMS API v1 (ดู docs/PMS-API.md)'))}
          ${C.field('API Key', C.input({ type: 'password', value: p.apiKey || (mock ? 'demo-key' : ''), placeholder: 'sk_live_…', a: 'name="apiKey" required autocomplete="off"' }), mock ? T('ระบบทดลองใช้คีย์ demo-key') : T('เก็บในเครื่องนี้เท่านั้น ใน production ต้องเก็บฝั่งเซิร์ฟเวอร์'))}
          <div class="cn-form__2">
            ${C.field(T('ดึงอัปเดตอัตโนมัติ'), C.select([['0', T('ปิด (ซิงก์เอง)')], ['1', T('ทุก 1 นาที')], ['5', T('ทุก {n} นาที', { n: 5 })], ['15', T('ทุก {n} นาที', { n: 15 })]], String(p.interval ?? 5), 'name="interval"'))}
            ${C.field(T('ราคาหลักมาจาก'), C.select([['pms', T('PMS (แก้ที่ร้าน)')], [CHANNEL, T('{brand} (ส่งกลับไป PMS)', { brand: BRAND })]], p.priceSource || 'pms', 'name="priceSource"'))}
          </div>
          <div class="cn-pms-actions">
            ${C.btn(T('ทดสอบการเชื่อมต่อ'), { icon: 'zap', attrs: 'data-act="test"' })}
            ${C.btn(p.connected ? T('บันทึกการตั้งค่า') : T('เชื่อมต่อ'), { variant: 'primary', icon: 'check', attrs: 'data-act="save"' })}
            ${p.connected ? C.btn(T('ตัดการเชื่อมต่อ'), { variant: 'ghost', attrs: 'data-act="disconnect"' }) : ''}
          </div>
        </form>` })}
      ${C.card({ title: `Webhook (PMS → ${BRAND})`, sub: T('ให้ PMS ส่งเหตุการณ์มาทันทีแทนการรอรอบดึงข้อมูล'), body: `
        <div class="cn-form">
        ${C.field(T('Endpoint URL ที่ต้องใส่ใน PMS'), C.copyField(`${location.origin}/api/webhooks/pms`, { label: T('คัดลอก URL') }))}
        ${C.field('Signing secret (HMAC-SHA256)', C.copyField(secret(), { label: T('คัดลอก secret'), mono: true }))}
        <p class="cn-small">${T('เหตุการณ์:')} <code>availability.updated</code> <code>unit.updated</code> <code>reservation.cancelled</code><br>
        ${T('ทุกคำขอมีหัว {header} · ต้องมี backend รับ webhook เวอร์ชันหน้าเว็บนี้จึงดึง {events} ตามรอบแทน', { header: `<code>${SIGNATURE_HEADER}</code> + <code>${TIMESTAMP_HEADER}</code>`, events: '<code>GET /events</code>' })}</p></div>` })}
    </div>
    ${C.card({ title: T('จับคู่รถกับรุ่น'), sub: T('รถแต่ละคันใน PMS นับเป็นรถ 1 คันของรุ่นที่เลือก จำนวนคันและวันว่างบน {brand} มาจากตารางนี้', { brand: BRAND }), right: `${C.btn(T('ซิงก์ตอนนี้'), { variant: 'primary', size: 'sm', icon: 'refresh', attrs: 'data-act="sync"' })}`, body: `<div id="cn-pms-map">${mappingRows()}</div>` })}
    <div class="cn-pms-grid cn-pms-grid--low">
      ${C.card({ title: T('บันทึกการซิงก์'), right: C.btn(T('ดึงเหตุการณ์ล่าสุด'), { size: 'sm', icon: 'download', attrs: 'data-act="pull"' }), body: `<div id="cn-pms-log">${logsHTML()}</div>` })}
      ${C.card({ title: T('ทดลองกับระบบทดลอง'), sub: T('ทำให้ Demo PMS เปลี่ยนข้อมูลเอง แล้วดูว่า {brand} ตามทันไหม', { brand: BRAND }), body: `
        <div class="cn-sim2">
          <button type="button" class="cn-simbtn" data-sim="walkin" data-unit="U-201">${icon('people')}<span><b>${T('ลูกค้า walk-in เช่าที่หน้าร้าน')}</b><small>${T('PMS ปิด 2 วันของ Honda Click 125i #1 → รถว่างของรุ่นนี้ในวันนั้นต้องลดลง 1 คัน')}</small></span></button>
          <button type="button" class="cn-simbtn" data-sim="rate" data-unit="U-401">${icon('tag')}<span><b>${T('ร้านปรับราคาใน PMS')}</b><small>${T('ราคา Honda PCX 160 ±10% → ราคาในผลการค้นหาต้องเปลี่ยนตาม')}</small></span></button>
          <button type="button" class="cn-simbtn" data-sim="drift" data-unit="U-701">${icon('alert')}<span><b>${T('ร้านปล่อยรถหน้าร้าน แต่ PMS ไม่ได้แจ้งมา')}</b><small>${T('Honda Giorno+ ถูกปิด 60 วันใน PMS โดยไม่มีเหตุการณ์ส่งมา ลองจองรุ่นนี้: ลูกค้าได้ยืนยันทันที แล้วร้านเห็น "จองซ้อน" ในหน้าภาพรวม')}</small></span></button>
          <button type="button" class="cn-simbtn" data-sim="cancel">${icon('close')}<span><b>${T('ร้านยกเลิกการจองล่าสุดใน PMS')}</b><small>${T('การจองของลูกค้าต้องเปลี่ยนเป็น "ยกเลิกแล้ว" โดยไม่มีค่าธรรมเนียม')}</small></span></button>
        </div>
        <p class="cn-small">${T('ลองจองรถของ นิมมาน วีลส์ หลังเชื่อมต่อ: ลูกค้าได้ยืนยันทันที แล้วการจองถูกส่งเข้า PMS ตามหลัง หมายเลข reservation ขึ้นในใบยืนยันเมื่อ PMS รับแล้ว')}</p>` })}
    </div>`;
  },

  mount(el, sub, app) {
    const ac = new AbortController(), on = { signal: ac.signal };
    const status = C.alert(el.querySelector('#cn-pms-status'), { look: 'soft', ...statusAlert() });
    const form = el.querySelector('#cn-pms-form');
    const val = () => Object.fromEntries(new FormData(form));
    form.addEventListener('submit', (e) => e.preventDefault(), on);
    const redraw = () => { if (!el.isConnected) return; status?.update(statusAlert()); const map = el.querySelector('#cn-pms-map'); if (!map.contains(document.activeElement)) map.innerHTML = mappingRows(); el.querySelector('#cn-pms-log').innerHTML = logsHTML(); };
    // anything that changes the store (a sync, an event, auto-sync in the background) shows up here at once
    let queued = 0;
    const unsub = store.on(() => { clearTimeout(queued); queued = setTimeout(redraw, 60); });

    C.bindSeg(form, (name, v) => {
      if (name !== 'kind') return;
      form.baseUrl.value = v === 'mock' ? MOCK_URL : (store.pms().baseUrl !== MOCK_URL && store.pms().baseUrl) || '';
      form.apiKey.value = v === 'mock' ? 'demo-key' : '';
      (v === 'mock' ? form.apiKey : form.baseUrl).focus();
    });

    const test = async (btn) => {
      const { baseUrl, apiKey } = val();
      btn.disabled = true; btn.classList.add('gk-is-busy');
      try {
        const pms = createPms({ baseUrl, apiKey });
        const h = await pms.health(); const units = await pms.units();
        store.setPms({ property: h.property, units });
        toast(T('เชื่อมได้! {name} มีรถ {n} คัน', { name: h.property?.name ?? 'PMS', n: units.length }), { icon: 'check' });
        redraw(); return true;
      } catch (e) {
        M.shake(form); toast(e.status === 401 ? T('API key ไม่ถูกต้อง') : e.status === 404 ? T('ไม่พบ API ที่ URL นี้') : T('เชื่อมต่อไม่ได้: {err}', { err: e.message }), { warn: true });
        return false;
      } finally { btn.disabled = false; btn.classList.remove('gk-is-busy'); }
    };

    const runSync = () => bgTask({
      title: T('กำลังซิงก์กับ PMS…'), icon: 'refresh', doneTitle: T('ซิงก์เสร็จแล้ว'), autoHide: 4000,
      run: async (task) => {
        try {
          const r = await syncAll({ onProgress: (f, text) => task.progress(f, text) });
          await retryPending();
          task.done({ title: T('ซิงก์เสร็จแล้ว'), sub: `${bikesText(r.units)} · ${T(r.models === 1 ? '{n} รุ่น·1' : '{n} รุ่น', { n: r.models })}` });
        } catch (e) { store.setPms({ status: 'error', error: e.message }); throw e; }
        finally { redraw(); app.refreshCounts(); }
      },
    });

    el.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-act]'), act = btn?.dataset.act;
      if (act === 'test') { e.preventDefault(); return test(btn); }
      if (act === 'save') {
        e.preventDefault(); if (!form.reportValidity()) return;
        if (!(await test(btn))) return;
        const v = val();
        store.setPms({ baseUrl: v.baseUrl, apiKey: v.apiKey, interval: +v.interval, priceSource: v.priceSource, connected: true, status: 'ok', error: null });
        store.pmsLog({ at: new Date().toISOString(), level: 'good', text: T('เชื่อมต่อ {name} แล้ว', { name: store.pms().property?.name ?? 'PMS' }) });
        startAutoSync(); await app.refresh({ swap: true }); runSync(); return;
      }
      if (act === 'disconnect') {
        if (!(await confirm({ title: T('ตัดการเชื่อมต่อ PMS?'), body: T('จำนวนรถและราคาจะกลับไปใช้ค่าที่ตั้งใน {brand} การจองที่ส่งเข้า PMS แล้วยังอยู่ใน PMS', { brand: BRAND }), ok: T('ตัดการเชื่อมต่อ'), cancel: T('ยกเลิก'), danger: true, anchor: btn }))) return;
        store.setPms({ connected: false, status: null }); startAutoSync(); store.pmsLog({ at: new Date().toISOString(), level: 'warn', text: T('ตัดการเชื่อมต่อ PMS') });
        app.refresh({ swap: true }); return;
      }
      if (act === 'sync') { if (!store.pms().connected) { toast(T('เชื่อมต่อ PMS ก่อนนะ'), { warn: true }); M.shake(form); return; } return runSync(); }
      if (act === 'pull') {
        btn.classList.add('gk-is-busy');
        try { const n = await pullEvents(); toast(n ? T('ได้รับ {n} เหตุการณ์ใหม่จาก PMS', { n }) : T('ไม่มีเหตุการณ์ใหม่')); } catch (err) { toast(err.message, { warn: true }); }
        btn.classList.remove('gk-is-busy'); redraw(); return;
      }
      const sim = e.target.closest('[data-sim]');
      if (sim) {
        const p = store.pms(); if (!p.connected) { toast(T('เชื่อมต่อ Demo PMS ก่อนนะ'), { warn: true }); return; }
        sim.classList.add('is-busy');
        try {
          await createPms(p).simulate(sim.dataset.sim, sim.dataset.unit);
          await new Promise((r) => setTimeout(r, 300));
          const n = await pullEvents();
          toast(sim.dataset.sim === 'drift' ? T('PMS เปลี่ยนแล้วแต่ไม่ส่งเหตุการณ์มา ข้อมูลบน {brand} จึงยังเป็นของเดิม', { brand: BRAND }) : T('{brand} รับ {n} เหตุการณ์จาก PMS แล้ว', { brand: BRAND, n }), { icon: 'refresh' }); redraw(); app.refreshCounts();
        } catch (err) { toast(err.status === 404 && sim.dataset.sim === 'cancel' ? T('ยังไม่มีการจองใน PMS ให้ยกเลิก') : T('ใช้ได้เฉพาะ Demo PMS: {err}', { err: err.message }), { warn: true }); }
        sim.classList.remove('is-busy');
      }
    }, on);

    el.addEventListener('change', (e) => {
      const s = e.target.closest('.cn-mapsel'); if (!s) return;
      store.setPms({ mapping: { ...store.pms().mapping, [s.dataset.unit]: s.value } });
      toast(T('บันทึกการจับคู่แล้ว มีผลกับจำนวนรถที่ขายทันที'));
    }, on);

    return () => { ac.abort(); unsub(); clearTimeout(queued); status?.destroy?.(); };
  },
};
export default store.remote ? apiPage : demoPage;
