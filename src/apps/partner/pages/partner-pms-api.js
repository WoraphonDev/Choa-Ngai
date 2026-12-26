/* จัดการร้าน › เชื่อมต่อ PMS, on the API: the server keeps the link (server/routes/partner-pms.js) and talks to the
   shop's PMS itself (server/pms/). The API key is sent once and never comes back: only its last 4 characters are shown.
   The same layout as the demo page (partner-pms.js), which keeps everything in this browser. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { toast, bgTask, confirm } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { api, quiet } from '../../../remote.js';
import { baht, icon, esc, dShort, bikesText, BRAND, segField } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';
import { thaiClock } from '../../../thai-time.js';

const shopId = () => store.me()?.shops?.[0]?.shopId;
const call = (path, opts = {}) => api(`/partner${path}`, { ...opts, shop: shopId() });
const ago = (t) => { if (!t) return T('ยังไม่เคย'); const m = Math.round((Date.now() - new Date(t)) / 60e3); return m < 1 ? T('เมื่อสักครู่') : m < 60 ? T('{n} นาทีที่แล้ว', { n: m }) : `${dShort(t)} ${thaiClock(t)}`; };
const LOG_ICON = { good: 'check', bad: 'alert', warn: 'alert', info: 'refresh' };
const ERR = {
  https_only: T('ที่อยู่ PMS ต้องขึ้นต้นด้วย https://'), private_address: T('ที่อยู่นี้เป็นเครือข่ายภายใน เซิร์ฟเวอร์ของ {brand} เรียกไม่ได้ ใช้ที่อยู่สาธารณะของ PMS', { brand: BRAND }),
  bad_url: T('ที่อยู่ไม่ถูกต้อง'), unknown_host: T('ไม่พบโดเมนนี้'), base_url_required: T('ใส่ API Base URL'), api_key_required: T('ใส่ API key'),
  pms_unauthorized: T('API key ไม่ถูกต้อง'), pms_timeout: T('PMS ตอบช้าเกินไป'), pms_unreachable: T('ติดต่อ PMS ที่ที่อยู่นี้ไม่ได้'), owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้าน'),
  mock_off: T('ระบบทดลองไม่เปิดบนเซิร์ฟเวอร์นี้'), pms_off: T('เซิร์ฟเวอร์นี้ยังไม่เปิดการเชื่อมต่อ PMS'),
};
ERR.not_connected = T('ยังไม่ได้เชื่อมต่อ PMS'); ERR.pms_failed = T('PMS ตอบกลับไม่สำเร็จ ลองอีกครั้ง');
/* the server sends a code, never the PMS's own message: pms_failed may carry the reason (pms_timeout ...) */
const errText = (e) => ERR[e.body?.reason] || ERR[e.code] || errorText(e) || T('ทำไม่สำเร็จ ({code})', { code: e.code || e.message });   // plain text: esc() it before innerHTML

let data = null;   // GET /partner/pms
const load = async () => { data = await call('/pms'); return data; };

function statusAlert() {
  const x = data?.connection;
  if (!x) return { tone: 'info', title: T('ยังไม่ได้เชื่อมต่อ PMS'), body: T('เชื่อมระบบหลังร้าน (PMS) เพื่อให้จำนวนรถ วันไม่ว่าง และราคาบน {brand} ตรงกับที่ร้านตลอดเวลา และส่งการจองเข้าระบบร้านทันทีที่ลูกค้าจอง ลดการจองซ้อนกับลูกค้าหน้าร้าน', { brand: BRAND }) };
  const models = new Set(data.units.filter((u) => u.model).map((u) => u.model)).size;
  if (x.status === 'error') return { tone: 'bad', title: T('เชื่อมต่อ PMS มีปัญหา'), body: `${esc(x.lastError || '')} · ${T('ซิงก์ล่าสุด {when}', { when: ago(x.lastSyncAt) })}` };
  return { tone: 'good', title: T('เชื่อมต่อกับ {name} แล้ว', { name: esc(x.propertyName || 'PMS') }), body: `${T('ซิงก์ล่าสุด {when}', { when: ago(x.lastSyncAt) })} · ${T('{units} คันในระบบร้าน ขายเป็น {models} รุ่น', { units: data.units.length, models })} · ${x.pullIntervalMinutes ? T('ดึงอัปเดตทุก {n} นาที', { n: x.pullIntervalMinutes }) : T('ซิงก์ด้วยตัวเอง')}` };
}

function mappingRows() {
  if (!data?.units.length) return C.empty('layers', T('ยังไม่มีรายการรถจาก PMS'), T('กด "เชื่อมต่อ" เพื่อดึงรายการรถ'));
  const can = data.canManage;
  return `<div class="gk-table-wrap"><table class="gk-table cn-maptable"><thead><tr><th>${T('รถใน PMS')}</th><th>${T('ราคา/วัน')}</th><th>${T('สถานะ')}</th><th>${T('ขายบน {brand} เป็นรุ่น', { brand: BRAND })}</th></tr></thead><tbody>
    ${data.units.map((u) => {
      const cur = u.mappingMode === 'ignore' ? 'ignore' : u.mappingMode === 'auto' ? 'auto' : u.model;
      const auto = data.models.find((m) => m.name.toLowerCase() === u.modelName.toLowerCase());
      return `<tr><td><b>${esc(u.name)}</b><small class="cn-muted">${esc(u.externalId)}${u.engineCc ? ` · ${u.engineCc} cc` : ''}</small></td><td>${u.rate != null ? baht(u.rate / 100) : '–'}</td>
        <td>${u.status === 'active' ? C.tag(T('พร้อมเช่า'), 'good') : C.tag(T('ซ่อมบำรุง'), 'warn')}</td>
        <td><select class="gk-input cn-mapsel" data-unit="${esc(u.id)}" aria-label="${T('รุ่นของ {name}', { name: esc(u.name) })}" ${can ? '' : 'disabled'}>
          <option value="auto" ${cur === 'auto' ? 'selected' : ''}>${auto ? T('อัตโนมัติ: {model}', { model: esc(auto.name) }) : T('อัตโนมัติ: {model} (ยังไม่มีในแคตตาล็อก)', { model: esc(u.modelName) })}</option>
          ${data.models.filter((m) => m.code !== auto?.code).map((m) => `<option value="${esc(m.code)}" ${cur === m.code ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
          <option value="ignore" ${cur === 'ignore' ? 'selected' : ''}>${T('ไม่ซิงก์คันนี้')}</option></select></td></tr>`;
    }).join('')}</tbody></table></div>`;
}

const logsHTML = () => (data?.logs.length ? `<ul class="cn-log">${data.logs.map((l) => `<li class="is-${l.level}">${icon(LOG_ICON[l.level] || 'info')}<span>${esc(l.message)}</span><small>${ago(l.createdAt)}</small></li>`).join('')}</ul>`
  : `<p class="cn-muted">${T('ยังไม่มีกิจกรรม')}</p>`);

const formHTML = () => {
  const x = data?.connection, mock = !x || x.kind === 'mock', can = data?.canManage;
  return `<form id="cn-pms-form" class="cn-form" autocomplete="off">
    ${segField(T('ประเภทระบบ'), C.seg('kind', [['mock', T('ระบบทดลอง')], ['rest', T('PMS ของร้าน (API)')]], mock ? 'mock' : 'rest', { size: 'sm' }))}
    <div data-rest ${mock ? 'hidden' : ''}>
      ${C.field('API Base URL', C.input({ value: x?.baseUrl || '', placeholder: 'https://pms.yourshop.com/api/v1', a: 'name="baseUrl"' }), T('ต้องเป็น https และรองรับ PMS API v1'))}
      ${C.field('API Key', C.input({ type: 'password', value: '', placeholder: x?.apiKeyHint ? T('ใช้คีย์เดิม (ลงท้าย {hint})', { hint: esc(x.apiKeyHint) }) : 'sk_live_…', a: 'name="apiKey" autocomplete="off"' }), `${T('เก็บแบบเข้ารหัสบนเซิร์ฟเวอร์ของ {brand} ไม่แสดงกลับมาอีก', { brand: BRAND })}${x?.apiKeyHint ? ` · ${T('เว้นว่างเพื่อใช้คีย์เดิม')}` : ''}`)}
    </div>
    <p class="cn-small" data-mock ${mock ? '' : 'hidden'}>${T('ระบบทดลองทำงานบนเซิร์ฟเวอร์ของ {brand} เหมือนระบบหลังร้านจริง ไม่ต้องใส่ที่อยู่หรือคีย์', { brand: BRAND })}</p>
    <div class="cn-form__2">
      ${C.field(T('ดึงอัปเดตอัตโนมัติ'), C.select([['0', T('ปิด (ซิงก์เอง)')], ['1', T('ทุก 1 นาที')], ['5', T('ทุก {n} นาที', { n: 5 })], ['15', T('ทุก {n} นาที', { n: 15 })]], String(x?.pullIntervalMinutes ?? 5), 'name="interval"'))}
      ${C.field(T('ราคาหลักมาจาก'), C.select([['pms', T('PMS (แก้ที่ร้าน)')], ['chounngang', T('{brand} (ส่งกลับไป PMS)', { brand: BRAND })]], x?.priceSource || 'pms', 'name="priceSource"'))}
    </div>
    ${can ? `<div class="cn-pms-actions">
      ${C.btn(T('ทดสอบการเชื่อมต่อ'), { icon: 'zap', attrs: 'data-act="test"' })}
      ${C.btn(x ? T('บันทึกการตั้งค่า') : T('เชื่อมต่อ'), { variant: 'primary', icon: 'check', attrs: 'data-act="save"' })}
      ${x ? C.btn(T('ตัดการเชื่อมต่อ'), { variant: 'ghost', attrs: 'data-act="disconnect"' }) : ''}
    </div>` : `<p class="cn-muted">${T('เฉพาะเจ้าของหรือผู้จัดการร้านเปลี่ยนการเชื่อมต่อได้')}</p>`}
  </form>`;
};

const hookHTML = () => {
  const x = data?.connection;
  if (!x) return `<p class="cn-muted">${T('เชื่อมต่อก่อน แล้วที่อยู่และ secret สำหรับ webhook จะแสดงที่นี่')}</p>`;
  return `<div class="cn-form">
    ${C.field(T('Endpoint URL ที่ต้องใส่ใน PMS'), C.copyField(x.webhookUrl, { label: T('คัดลอก URL') }))}
    ${x.webhookSecret ? C.field('Signing secret (HMAC-SHA256)', C.copyField(x.webhookSecret, { label: T('คัดลอก secret'), mono: true })) : `<p class="cn-muted">${T('Signing secret แสดงเฉพาะเจ้าของหรือผู้จัดการร้าน')}</p>`}
    <p class="cn-small">${T('เหตุการณ์:')} <code>availability.updated</code> <code>unit.updated</code> <code>reservation.cancelled</code><br>
    ${T('ทุกคำขอมีหัว {header} · ถ้า PMS ส่ง webhook ไม่ได้ {brand} ดึง {events} ตามรอบให้เอง', { header: '<code>X-ChouNgang-Signature</code> + <code>X-ChouNgang-Timestamp</code>', brand: BRAND, events: '<code>GET /events</code>' })}</p></div>`;
};

export default {
  head: () => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('เชื่อมต่อ PMS'), sub: T('ซิงก์จำนวนรถ วันไม่ว่าง ราคา และการจอง กับระบบจัดการหลังร้านของคุณผ่าน API') }),
  body: () => `<div id="cn-pms-status" data-rise></div><div data-pms><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`,

  mount(el, sub, app) {
    const ac = new AbortController(), on = { signal: ac.signal };
    const box = el.querySelector('[data-pms]');
    let status = null, kind = 'mock';
    const draw = () => {
      if (!el.isConnected) return;
      const mock = data.connection?.kind === 'mock';
      box.innerHTML = `<div class="cn-pms-grid">
        ${C.card({ title: T('การเชื่อมต่อ'), sub: T('ใช้ API key ที่ออกจากระบบ PMS ของคุณ'), body: formHTML() })}
        ${C.card({ title: `Webhook (PMS → ${BRAND})`, sub: T('ให้ PMS ส่งเหตุการณ์มาทันทีแทนการรอรอบดึงข้อมูล'), body: hookHTML() })}
      </div>
      ${C.card({ title: T('จับคู่รถกับรุ่น'), sub: T('รถแต่ละคันใน PMS นับเป็นรถ 1 คันของรุ่นที่เลือก จำนวนคันและวันว่างบน {brand} มาจากตารางนี้', { brand: BRAND }), right: data.connection && data.canManage ? C.btn(T('ซิงก์ตอนนี้'), { variant: 'primary', size: 'sm', icon: 'refresh', attrs: 'data-act="sync"' }) : '', body: `<div id="cn-pms-map">${mappingRows()}</div>` })}
      <div class="cn-pms-grid cn-pms-grid--low">
        ${C.card({ title: T('บันทึกการซิงก์'), right: data.connection ? C.btn(T('โหลดใหม่'), { size: 'sm', icon: 'refresh', attrs: 'data-act="reload"' }) : '', body: `<div id="cn-pms-log">${logsHTML()}</div>` })}
        ${mock && data.canManage ? C.card({ title: T('ทดลองกับระบบทดลอง'), sub: T('ทำให้ Demo PMS เปลี่ยนข้อมูลเอง แล้วดูว่า {brand} ตามทันไหม', { brand: BRAND }), body: `
          <div class="cn-sim2">
            <button type="button" class="cn-simbtn" data-sim="walkin" data-unit="U-201">${icon('people')}<span><b>${T('ลูกค้า walk-in เช่าที่หน้าร้าน')}</b><small>${T('PMS ปิด 2 วันของ Honda Click 125i #1 → รถว่างของรุ่นนี้ในวันนั้นต้องลดลง 1 คัน')}</small></span></button>
            <button type="button" class="cn-simbtn" data-sim="rate" data-unit="U-401">${icon('tag')}<span><b>${T('ร้านปรับราคาใน PMS')}</b><small>${T('ราคา Honda PCX 160 ±10% (มีผลเมื่อเลือก "ราคาหลักมาจาก PMS")')}</small></span></button>
            <button type="button" class="cn-simbtn" data-sim="drift" data-unit="U-301">${icon('alert')}<span><b>${T('ร้านปล่อยรถหน้าร้าน แต่ PMS ไม่ได้แจ้งมา')}</b><small>${T('Honda Click 160 #1 ถูกปิด 60 วันโดยไม่มีเหตุการณ์ส่งมา จองรุ่นนี้จนเต็ม: ลูกค้าได้ยืนยันทันที แล้วร้านเห็น "จองซ้อน" พร้อมเวลาที่ต้องจัดการ')}</small></span></button>
            <button type="button" class="cn-simbtn" data-sim="cancel">${icon('close')}<span><b>${T('ร้านยกเลิกการจองล่าสุดใน PMS')}</b><small>${T('การจองของลูกค้าต้องเปลี่ยนเป็น "ร้านยกเลิก" โดยไม่มีค่าธรรมเนียม')}</small></span></button>
          </div>` }) : ''}
      </div>`;
      if (status) status.update(statusAlert()); else status = C.alert(el.querySelector('#cn-pms-status'), { look: 'soft', ...statusAlert() });
      C.bindAll(box);
      const form = box.querySelector('#cn-pms-form');
      kind = data.connection?.kind || 'mock';
      C.bindSeg(form, (name, v) => {
        if (name !== 'kind') return;
        kind = v;
        form.querySelector('[data-rest]').hidden = v === 'mock'; form.querySelector('[data-mock]').hidden = v !== 'mock';
        if (v === 'rest') form.baseUrl.focus();
      });
    };
    const reload = async () => { await load(); draw(); };
    reload().catch((e) => { box.innerHTML = `<p class="cn-busy cn-busy--info">${icon('info')}<span>${esc(errText(e))}</span></p>`; });

    const input = () => {
      const form = box.querySelector('#cn-pms-form'), v = Object.fromEntries(new FormData(form));
      return { form, body: { kind, ...(kind === 'rest' && { baseUrl: v.baseUrl?.trim() || undefined, apiKey: v.apiKey?.trim() || undefined }), pullIntervalMinutes: +v.interval, priceSource: v.priceSource } };
    };
    const busy = async (btn, fn) => { btn.disabled = true; btn.classList.add('gk-is-busy'); try { return await fn(); } finally { btn.disabled = false; btn.classList.remove('gk-is-busy'); } };
    const runSync = () => bgTask({
      title: T('กำลังซิงก์กับ PMS…'), icon: 'refresh', doneTitle: T('ซิงก์เสร็จแล้ว'), autoHide: 4000,
      run: async (task) => {
        try { const r = await call('/pms/sync', { method: 'POST' }); task.done({ title: T('ซิงก์เสร็จแล้ว'), sub: `${bikesText(r.units)} · ${T(r.models === 1 ? '{n} รุ่น·1' : '{n} รุ่น', { n: r.models })}` }); }
        finally { await reload().catch(() => {}); app.refreshCounts(); }
      },
    });

    el.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-act]'), act = btn?.dataset.act;
      if (act === 'test' || act === 'save') {
        e.preventDefault();
        const { form, body } = input();
        await busy(btn, async () => {
          try {
            if (act === 'test') { const r = await call('/pms/test', { method: 'POST', body }); toast(T('เชื่อมได้! {name}', { name: r.property?.name ?? 'PMS' }), { icon: 'check' }); return; }
            const r = await call('/pms', { method: 'PUT', body });
            toast(r.sync?.error ? T('บันทึกแล้ว แต่ซิงก์ไม่สำเร็จ: {err}', { err: errText({ code: r.sync.error }) }) : `${T('เชื่อมต่อ {name} แล้ว', { name: r.property?.name ?? 'PMS' })} · ${bikesText(r.sync?.units ?? 0)}`, { icon: r.sync?.error ? 'alert' : 'check', warn: !!r.sync?.error });
            await reload(); app.refreshCounts();
          } catch (err) { if (!quiet(err)) { M.shake(form); toast(errText(err), { warn: true }); } }
        });
        return;
      }
      if (act === 'disconnect') {
        if (!(await confirm({ title: T('ตัดการเชื่อมต่อ PMS?'), body: T('จำนวนรถยังเปิดขายตามที่ซิงก์ล่าสุด แล้วร้านปรับเองใน "รุ่นรถและราคา" การจองที่ส่งเข้า PMS แล้วยังอยู่ใน PMS'), ok: T('ตัดการเชื่อมต่อ'), cancel: T('ยกเลิก'), danger: true, anchor: btn }))) return;
        try { await call('/pms', { method: 'DELETE' }); toast(T('ตัดการเชื่อมต่อแล้ว')); await reload(); } catch (err) { if (!quiet(err)) toast(errText(err), { warn: true }); }
        return;
      }
      if (act === 'sync') return runSync();
      if (act === 'reload') return busy(btn, () => reload());
      const sim = e.target.closest('[data-sim]');
      if (sim) {
        sim.classList.add('is-busy');
        try {
          const r = await call('/pms/simulate', { method: 'POST', body: { kind: sim.dataset.sim, unit: sim.dataset.unit } });
          toast(sim.dataset.sim === 'drift' ? T('PMS เปลี่ยนแล้วแต่ไม่ส่งเหตุการณ์มา ข้อมูลบน {brand} จึงยังเป็นของเดิม', { brand: BRAND }) : T('{brand} รับ {n} เหตุการณ์จาก PMS แล้ว', { brand: BRAND, n: r.events }), { icon: 'refresh' });
          await reload(); app.refreshCounts();
        } catch (err) { toast(err.code === 'pms_failed' && sim.dataset.sim === 'cancel' ? T('ยังไม่มีการจองใน PMS ให้ยกเลิก') : errText(err), { warn: true }); }
        sim.classList.remove('is-busy');
      }
    }, on);

    el.addEventListener('change', async (e) => {
      const s = e.target.closest('.cn-mapsel'); if (!s) return;
      const body = ['auto', 'ignore'].includes(s.value) ? { mode: s.value } : { mode: 'manual', model: s.value };
      s.disabled = true;
      try { await call(`/pms/units/${s.dataset.unit}`, { method: 'PUT', body }); toast(T('บันทึกการจับคู่แล้ว มีผลกับจำนวนรถที่ขายทันที')); await reload(); }
      catch (err) { toast(errText(err), { warn: true }); s.disabled = false; }
    }, on);

    return () => { ac.abort(); status?.destroy?.(); };
  },
};
