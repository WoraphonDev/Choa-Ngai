/* The fields of a Thai address, one value each (src/data/address.js): จังหวัด → อำเภอ/เขต → ตำบล/แขวง are lists to pick
   from, each holding what belongs to the one before it, and the last fills in the postcode. For a form of the kit:
     box.innerHTML = `<form>…${addressFields(a)}</form>`; bindAddress(form, a); C.form(form, { checks: { ...addressChecks } })
   The field names are the keys of the address. The lists come once, when the first form with an address opens. */
import * as C from '@gecko-ui-kit/components';
import { T } from './i18n.js';
import { esc } from './ui.js';
import { ADDRESS_MAX, BANGKOK, PROVINCES, districtsOf, postcodesOf, subdistrictsOf } from './data/address.js';

let places = null, loading = null;
const load = () => (loading ??= fetch(new URL('./data/thai-places.json', import.meta.url)).then((r) => (r.ok ? r.json() : null)).then((x) => { places = x; }, () => {})
  .then(() => { if (!places) loading = null; }));   // tried again with the next form

const PICKS = ['province', 'district', 'subdistrict'];
const LISTS = { province: () => PROVINCES, district: (a) => districtsOf(places, a), subdistrict: (a) => subdistrictsOf(places, a).map((x) => x.name) };
const BEFORE = { district: 'province', subdistrict: 'district' };
const wordOf = (k, a) => (k === 'province' ? T('จังหวัด') : k === 'district' ? (a?.province === BANGKOK ? T('เขต') : T('อำเภอ')) : a?.province === BANGKOK ? T('แขวง') : T('ตำบล'));
const chooseOf = (k, a) => T('เลือก{what}', { what: wordOf(k, a) });

const input = (a, k, more = '') => C.input({ value: a?.[k] ?? '', a: `name="${k}" maxlength="${ADDRESS_MAX[k]}" autocomplete="off" ${more}` });
const cell = (label, control, wide = '') => `<div class="${wide}">${C.field(label, control)}</div>`;
/* not a <label>: a press on a row of the list would count as a press on the field again */
const pick = (k, a) => `<div class="is-pick"><div class="gk-field"><span data-word="${k}">${wordOf(k, a)}</span><div data-place="${k}"></div></div></div>`;

export const addressFields = (a, legend = T('ที่อยู่ตามทะเบียน')) => `<fieldset class="cn-addr"><legend>${legend}</legend>
    ${cell(T('บ้านเลขที่'), input(a, 'houseNo', 'required'))}
    ${cell(T('หมู่ที่ (ถ้ามี)'), input(a, 'moo'))}
    ${cell(T('อาคาร / หมู่บ้าน (ถ้ามี)'), input(a, 'building'), 'is-wide')}
    ${cell(T('ซอย (ถ้ามี)'), input(a, 'soi'), 'is-half')}
    ${cell(T('ถนน (ถ้ามี)'), input(a, 'road'), 'is-half')}
    ${PICKS.map((k) => pick(k, a)).join('')}
    <div class="is-pick">${C.field(T('รหัสไปรษณีย์'), input(a, 'postcode', 'required inputmode="numeric"'))}<div class="cn-addr__codes" data-codes></div></div></fieldset>`;

/** the three lists, once the form is in the page. A pick tells the form as typing would (`input` with the field's name). */
export const bindAddress = (form, start) => {
  const a = { province: '', district: '', subdistrict: '', ...Object.fromEntries(Object.entries(start || {}).map(([k, v]) => [k, v ?? ''])) };
  const box = (k) => form.querySelector(`[data-place="${k}"]`), zip = form.elements.postcode;
  const tell = (el) => ['input', 'change'].forEach((t) => el.dispatchEvent(new Event(t, { bubbles: true })));
  const setZip = (v) => { if (zip.value !== v) zip.value = v; tell(zip); };
  /* some ตำบล have two postcodes: the usual one is filled in, the other is one press away */
  const others = () => { form.querySelector('[data-codes]').innerHTML = postcodesOf(places, a).filter((c) => c !== zip.value).slice(0, 2).map((c) => `<button type="button" data-code="${esc(c)}">${T('ใช้ {code}', { code: esc(c) })}</button>`).join(''); };
  const draw = (k) => {
    const parent = BEFORE[k], off = !!parent && !a[parent];
    form.querySelector(`[data-word="${k}"]`).textContent = wordOf(k, a);
    const cb = C.combobox(box(k), { name: k, options: LISTS[k](a), value: a[k] ? { value: a[k], label: a[k] } : null, maxResults: 0, clearable: false, disabled: off,
      allowCustom: !places && k !== 'province',   // the list did not load: typed, and checked by the server
      placeholder: off ? T('เลือก{what}ก่อน', { what: wordOf(parent, a) }) : chooseOf(k, a), words: { empty: T('ไม่พบ{what}นี้', { what: wordOf(k, a) }) },
      onChange: (v) => {
        const next = PICKS.slice(PICKS.indexOf(k) + 1);
        a[k] = v || '';
        next.forEach((n) => { a[n] = ''; draw(n); });
        [k, ...next].forEach((n) => tell(form.elements[n]));
        setZip(k === 'subdistrict' ? postcodesOf(places, a)[0] || '' : '');
        others();
      } });
    const seen = box(k).querySelector('.gk-cb__input');
    seen.setAttribute('aria-label', wordOf(k, a));
    if (off) seen.disabled = true;
    /* the form's errors point at the hidden value: send the focus to the field that is seen */
    const hidden = form.elements[k];
    hidden.focus = () => cb.focus();
    hidden.scrollIntoView = (o) => box(k).scrollIntoView(o);
  };
  PICKS.forEach(draw);
  others();
  if (!places) load().then(() => { if (form.isConnected && places) { ['district', 'subdistrict'].forEach(draw); others(); } });
  zip.addEventListener('input', others);
  form.addEventListener('click', (e) => { const b = e.target.closest('[data-code]'); if (b) { setZip(b.dataset.code); others(); zip.focus({ preventScroll: true }); } });
};

const need = (say) => (v) => !String(v || '').trim() && say;
/** what is typed freely: the server takes no < or > (lib/http.js personName) */
export const plainText = (v) => /[<>]/.test(String(v || '')) && T('ใช้เครื่องหมาย < และ > ไม่ได้');
export const addressChecks = {
  houseNo: (v) => need(T('กรอกบ้านเลขที่'))(v) || plainText(v), moo: plainText, building: plainText, soi: plainText, road: plainText,
  province: need(T('เลือกจังหวัด')),
  district: (v, all) => !v && chooseOf('district', all), subdistrict: (v, all) => !v && chooseOf('subdistrict', all),
  postcode: (v) => !/^[1-9]\d{4}$/.test(String(v || '').trim()) && T('รหัสไปรษณีย์มี 5 หลัก'),
};
