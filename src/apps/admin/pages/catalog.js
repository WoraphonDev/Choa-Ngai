/* หลังบ้าน › ข้อมูลกลาง — what every shop picks from: destinations, bike types, bike models, shop facilities
   (catalog.*). Admins add, edit and archive rows, with a reason (the change history); the code (and a city's slug,
   which URLs carry) stays as created. A row shops still use cannot be archived. Photos of cities and models are not
   edited here yet. */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { adm, problem, who } from '../lib.js';
import { esc, icon } from '../../../ui.js';

const GEAR = [['auto', 'ออโต้'], ['semi', 'กึ่งออโต้'], ['manual', 'เกียร์ธรรมดา']];
/* each kind: its columns in the list, and its form. f: [name, label, kind (text|num|bool|select|area), options] */
const KINDS = {
  cities: {
    label: 'จุดหมาย', one: 'จุดหมาย', usedBy: 'ร้าน',
    cols: [['ชื่อ', (r) => `<b>${esc(r.nameTh)}</b><br><small class="cn-muted">${esc(r.nameEn)}${r.nameZh ? ` · ${esc(r.nameZh)}` : ''}</small>`],
      ['รหัส / URL', (r) => `<code>${esc(r.code)}</code><br><small class="cn-muted">/rent/${esc(r.slug)}</small>`],
      ['จุดอ้างอิงระยะทาง', (r) => `${esc(r.centreNameTh)}<br><small class="cn-muted">${Number(r.lat).toFixed(4)}, ${Number(r.lng).toFixed(4)}${r.isIsland ? ' · เกาะ' : ''}</small>`]],
    form: [['code', 'รหัส (a–z 2–10 ตัว)', 'text', { fixed: true, pattern: '[a-z]{2,10}' }], ['slug', 'ส่วนของ URL เช่น chiang-mai', 'text', { fixed: true, pattern: '[a-z0-9]+(-[a-z0-9]+)*' }],
      ['nameTh', 'ชื่อภาษาไทย', 'text'], ['nameEn', 'ชื่อภาษาอังกฤษ', 'text'], ['nameZh', 'ชื่อภาษาจีน (ไม่บังคับ)', 'text', { optional: true }],
      ['centreNameTh', 'จุดอ้างอิงระยะทาง (ไทย) เช่น ประตูท่าแพ', 'text'], ['centreNameEn', 'จุดอ้างอิงระยะทาง (อังกฤษ)', 'text'],
      ['lat', 'ละติจูด (5–21)', 'num', { step: 'any' }], ['lng', 'ลองจิจูด (97–106)', 'num', { step: 'any' }],
      ['isIsland', 'เป็นเกาะ (ใช้คำว่า "บน" แทน "ใน")', 'bool'], ['sortOrder', 'ลำดับการแสดง', 'num', { step: 1 }]],
  },
  'bike-types': {
    label: 'ประเภทรถ', one: 'ประเภทรถ', usedBy: 'รุ่น',
    cols: [['ชื่อ', (r) => `<b>${esc(r.nameTh)}</b><br><small class="cn-muted">${esc(r.nameEn)}</small>`], ['รหัส', (r) => `<code>${esc(r.code)}</code>`],
      ['ไอคอน · ลำดับ', (r) => `${r.icon ? esc(r.icon) : '—'} · ${r.sortOrder}`]],
    form: [['code', 'รหัส เช่น scooter', 'text', { fixed: true, pattern: '[a-z][a-z0-9_]{1,19}' }], ['nameTh', 'ชื่อภาษาไทย', 'text'], ['nameEn', 'ชื่อภาษาอังกฤษ', 'text'],
      ['icon', 'ไอคอน (ชื่อใน Gecko UI Kit ไม่บังคับ)', 'text', { optional: true }], ['sortOrder', 'ลำดับการแสดง', 'num', { step: 1 }]],
  },
  'bike-models': {
    label: 'รุ่นรถ', one: 'รุ่นรถ', usedBy: 'รายการรถของร้าน',
    cols: [['รุ่น', (r) => `<b>${esc(r.name)}</b><br><small class="cn-muted"><code>${esc(r.code)}</code> · ${esc(r.typeName)}</small>`],
      ['เครื่อง', (r) => `${r.engineCc} cc · ${esc((GEAR.find(([g]) => g === r.gear) || [, r.gear])[1])}${r.needsBigBikeLicence ? `<br>${C.tag('ใบขับขี่บิ๊กไบค์', 'warn')}` : ''}`],
      ['ถัง · ที่นั่ง', (r) => `${r.tankLitres != null ? `${r.tankLitres} ลิตร` : '—'} · ${r.seats} ที่นั่ง`]],
    form: [['code', 'รหัส เช่น click125', 'text', { fixed: true, pattern: '[a-z0-9][a-z0-9_]{1,29}' }], ['name', 'ชื่อรุ่น เช่น Honda Click 125i', 'text'],
      ['bikeTypeId', 'ประเภทรถ', 'select'], ['engineCc', 'ขนาดเครื่องยนต์ (cc) · เกิน 400cc ต้องใช้ใบขับขี่บิ๊กไบค์', 'num', { step: 1 }],
      ['gear', 'ระบบเกียร์', 'select', { options: GEAR }], ['tankLitres', 'ความจุถังน้ำมัน (ลิตร ไม่บังคับ)', 'num', { step: 0.1, optional: true }],
      ['seats', 'จำนวนที่นั่ง', 'num', { step: 1 }], ['descriptionTh', 'คำอธิบาย (ไทย)', 'area', { optional: true }], ['descriptionEn', 'คำอธิบาย (อังกฤษ)', 'area', { optional: true }]],
  },
  facilities: {
    label: 'บริการของร้าน', one: 'บริการ', usedBy: 'ร้าน',
    cols: [['ชื่อ', (r) => `<b>${esc(r.nameTh)}</b><br><small class="cn-muted">${esc(r.nameEn)}</small>`], ['รหัส', (r) => `<code>${esc(r.code)}</code>`],
      ['ตัวกรองยอดนิยม', (r) => (r.isPopularFilter ? C.tag('แสดง', 'good') : '<span class="cn-muted">—</span>')]],
    form: [['code', 'รหัส เช่น delivery', 'text', { fixed: true, pattern: '[a-z][a-z0-9_]{1,29}' }], ['nameTh', 'ชื่อภาษาไทย', 'text'], ['nameEn', 'ชื่อภาษาอังกฤษ', 'text'],
      ['icon', 'ไอคอน (ไม่บังคับ)', 'text', { optional: true }], ['isPopularFilter', 'แสดงใน "ตัวกรองยอดนิยม"', 'bool']],
  },
};
const DEFAULTS = { sortOrder: 0, seats: 2, gear: 'auto', isIsland: false, isPopularFilter: false };
const say = (e) => ({ changed: 'มีคนแก้รายการนี้ไปก่อนแล้ว โหลดใหม่แล้วลองอีกครั้ง', in_use: `ยังมี${e?.body?.used ?? ''} รายการที่ใช้อยู่ ปิดใช้งานไม่ได้`,
  conflict: 'รหัสหรือ URL นี้มีแล้ว' }[e?.code] || problem(e));

const control = ([name, , kind, o = {}], v, types) => {
  const req = o.optional ? '' : ' required', ro = o.fixed && v != null ? ' readonly' : '';
  if (kind === 'bool') return C.select([['true', 'ใช่'], ['false', 'ไม่ใช่']], String(!!v), `name="${name}"`);
  if (kind === 'select') return C.select(o.options || types.map((t) => [t.id, t.nameTh]), v ?? '', `name="${name}"${req}`);
  if (kind === 'area') return `<textarea class="gk-input" name="${name}" rows="2" maxlength="500">${esc(v ?? '')}</textarea>`;
  if (kind === 'num') return `<input class="gk-input" name="${name}" type="number" inputmode="decimal" step="${o.step ?? 'any'}" value="${v ?? ''}"${req}>`;
  return `<input class="gk-input" name="${name}" value="${esc(v ?? '')}"${o.pattern ? ` pattern="${o.pattern}"` : ''}${req}${ro}>`;
};

/* the add / edit form: resolves true when saved */
const openForm = (kind, k, row, types) => new Promise((resolve) => {
  let saved = false;
  const fields = k.form;
  modal({
    title: row ? `แก้${k.one}` : `เพิ่ม${k.one}`,
    body: C.raw(`<form class="cn-cat__form" novalidate>
      ${fields.map((f) => C.field(f[1], control(f, row ? row[f[0]] : DEFAULTS[f[0]], types), f[3]?.fixed && row ? 'ตั้งตอนสร้าง เปลี่ยนไม่ได้ (โค้ดหรือ URL อ้างอยู่)' : '')).join('')}
      <label class="gk-field cn-cat__why"><span>เหตุผล (บันทึกในประวัติการแก้ไข)</span><textarea class="gk-input" name="why" rows="2" maxlength="300" required placeholder="เช่น เปิดจุดหมายใหม่ ร้านขอเพิ่มรุ่นนี้"></textarea></label>
    </form>`),
    foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn(row ? 'บันทึก' : 'เพิ่ม', { variant: 'primary', attrs: 'data-ok' })}`),
    onMount: (box, close) => {
      const form = box.querySelector('form');
      form.addEventListener('input', (e) => e.target.setCustomValidity?.(''));
      box.querySelector('[data-ok]').addEventListener('click', async (e) => {
        const btn = e.currentTarget, why = form.elements.why;
        if (why.value.trim().length < 5) why.setCustomValidity('อย่างน้อย 5 ตัวอักษร');
        if (!form.reportValidity()) return;
        const out = { reason: why.value.trim() };
        for (const [name, , kindOf, o = {}] of fields) {
          if (row && o.fixed) continue;
          const v = form.elements[name].value.trim();
          out[name] = kindOf === 'bool' ? v === 'true' : kindOf === 'num' ? (v === '' ? null : Number(v)) : (v === '' && o.optional ? null : v);
        }
        btn.disabled = true;
        try {
          if (row) await adm(`/catalog/${kind}/${row.id}`, { method: 'PUT', body: { ...out, rowVersion: row.rowVersion } });
          else await adm(`/catalog/${kind}`, { method: 'POST', body: out });
          saved = true; close();
        } catch (err) {
          btn.disabled = false;
          const bad = err?.body?.issues?.[0]?.path;   // the field the API refused
          if (bad && form.elements[bad]) { form.elements[bad].setCustomValidity('ค่านี้ไม่ถูกต้อง'); form.elements[bad].reportValidity(); }
          else toast(say(err), { warn: true });
        }
      });
    },
    onClose: () => resolve(saved),
  });
});

const askWhy = (title, body) => new Promise((resolve) => {
  let v = null;
  modal({
    title, body: C.html`${body}<label class="gk-field"><span>เหตุผล (บันทึกในประวัติการแก้ไข)</span><textarea class="gk-input" rows="2" maxlength="300"></textarea></label>`,
    foot: C.raw(`${C.btn('ยกเลิก', { attrs: 'data-close' })}${C.btn('ยืนยัน', { variant: 'primary', attrs: 'data-ok' })}`),
    onMount: (box, close) => {
      const ta = box.querySelector('textarea'); ta.focus();
      ta.addEventListener('input', () => ta.setCustomValidity(''));
      box.querySelector('[data-ok]').addEventListener('click', () => {
        if (ta.value.trim().length < 5) { ta.setCustomValidity('อย่างน้อย 5 ตัวอักษร'); ta.reportValidity(); return; }
        v = ta.value.trim(); close();
      });
    },
    onClose: () => resolve(v),
  });
});

export default {
  head: () => ({ eyebrow: 'ข้อมูลกลาง', title: 'ข้อมูลกลาง', sub: 'จุดหมาย ประเภทรถ รุ่นรถ และบริการที่ทุกร้านเลือกใช้ · เพิ่ม แก้ และปิดใช้งานได้ ไม่ลบจริง' }),
  body: (s, app, route) => {
    const kind = KINDS[route?.query?.get('kind')] ? route.query.get('kind') : 'cities';
    return `<div class="cn-prevbar">${C.seg('kind', Object.entries(KINDS).map(([id, k]) => [id, k.label]), kind, { size: 'sm' })}
        ${who.role === 'admin' ? C.btn('เพิ่ม', { variant: 'primary', size: 'sm', icon: 'plus', attrs: 'data-add' }) : ''}</div>
      ${who.role === 'admin' ? '' : `<p class="cn-busy cn-busy--info">${icon('lock')}<span>ดูได้อย่างเดียว เฉพาะทีมงานระดับ admin แก้ได้</span></p>`}
      <div data-table data-kind="${kind}"><p class="cn-loading">กำลังโหลด…</p></div>
      <p class="cn-muted cn-cat__foot">${icon('info')} รูปของจุดหมายและรุ่นรถยังแก้ในหน้านี้ไม่ได้ (ใช้รูปจาก Wikimedia Commons ตามเดิม)</p>`;
  },
  async mount(el) {
    const wrap = el.querySelector('[data-table]'), admin = who.role === 'admin';
    let kind = wrap.dataset.kind, rows = [], types = [];
    const load = async () => {
      wrap.innerHTML = '<p class="cn-loading">กำลังโหลด…</p>';
      try {
        [rows, types] = await Promise.all([adm(`/catalog/${kind}`).then((r) => r.rows), kind === 'bike-models' ? adm('/catalog/bike-types').then((r) => r.rows.filter((t) => !t.archivedAt)) : []]);
      } catch (e) { wrap.innerHTML = C.empty('info', 'โหลดไม่ได้', esc(problem(e))); return; }
      const k = KINDS[kind];
      wrap.innerHTML = rows.length ? `<div class="gk-table-wrap"><table class="gk-table cn-cat__table"><thead><tr>${k.cols.map(([h]) => `<th>${h}</th>`).join('')}
          <th class="cn-num">${esc(k.usedBy)}ที่ใช้</th><th>สถานะ</th>${admin ? '<th></th>' : ''}</tr></thead><tbody>
        ${rows.map((r) => `<tr data-id="${esc(r.id)}" class="${r.archivedAt ? 'is-off' : ''}">${k.cols.map(([, f]) => `<td>${f(r)}</td>`).join('')}
          <td class="cn-num">${r.used.toLocaleString('th-TH')}</td><td>${r.archivedAt ? C.tag('ปิดใช้งาน', '') : C.tag('ใช้งาน', 'good')}</td>
          ${admin ? `<td class="cn-cat__acts">${r.archivedAt ? C.btn('เปิดใช้อีกครั้ง', { size: 'sm', attrs: 'data-restore' })
            : `${C.btn('แก้ไข', { size: 'sm', icon: 'edit', attrs: 'data-edit' })}${C.btn('ปิดใช้งาน', { size: 'sm', variant: 'ghost', attrs: `data-archive${r.used ? ` disabled title="ยังมี${esc(k.usedBy)}ใช้อยู่ ${r.used} รายการ"` : ''}` })}`}</td>` : ''}</tr>`).join('')}
        </tbody></table></div>` : C.empty('info', `ยังไม่มี${k.label}`, '');
    };
    C.bindSeg(el.querySelector('.cn-prevbar'), (_, v) => { kind = v; history.replaceState(null, '', `#/catalog?kind=${v}`); load(); });
    el.querySelector('[data-add]')?.addEventListener('click', async () => {
      if (kind === 'bike-models' && !types.length) types = (await adm('/catalog/bike-types')).rows.filter((t) => !t.archivedAt);
      if (await openForm(kind, KINDS[kind], null, types)) { toast('เพิ่มแล้ว', { icon: 'check' }); load(); }
    });
    wrap.addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b || b.disabled) return;
      const row = rows.find((r) => r.id === b.closest('[data-id]')?.dataset.id); if (!row) return;
      const name = row.nameTh || row.name;
      try {
        if (b.matches('[data-edit]')) { if (await openForm(kind, KINDS[kind], row, types)) { toast('บันทึกแล้ว', { icon: 'check' }); load(); } return; }
        const off = b.matches('[data-archive]');
        const why = await askWhy(off ? `ปิดใช้งาน ${name}?` : `เปิดใช้ ${name} อีกครั้ง?`,
          C.raw(`<p>${off ? 'ร้านและลูกค้าจะไม่เห็นรายการนี้อีก ข้อมูลยังเก็บไว้ เปิดกลับได้' : 'ร้านจะเลือกใช้รายการนี้ได้อีกครั้ง'}</p>`));
        if (!why) return;
        await adm(`/catalog/${kind}/${row.id}/archived`, { method: 'PUT', body: { archived: off, reason: why } });
        toast(off ? 'ปิดใช้งานแล้ว' : 'เปิดใช้อีกครั้งแล้ว', { icon: 'check' }); load();
      } catch (err) { toast(say(err), { warn: true }); }
    });
    load();
  },
};
