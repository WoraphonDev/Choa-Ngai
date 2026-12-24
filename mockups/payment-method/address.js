/* MOCKUP, not part of the product: a Thai address kept one value per field, and put together only to be shown.
   The keys are the columns a table would have. */
import * as C from '@gecko-ui-kit/components';

export const PROVINCES = ('กรุงเทพมหานคร กระบี่ กาญจนบุรี กาฬสินธุ์ กำแพงเพชร ขอนแก่น จันทบุรี ฉะเชิงเทรา ชลบุรี ชัยนาท ชัยภูมิ ชุมพร '
  + 'เชียงราย เชียงใหม่ ตรัง ตราด ตาก นครนายก นครปฐม นครพนม นครราชสีมา นครศรีธรรมราช นครสวรรค์ นนทบุรี นราธิวาส น่าน '
  + 'บึงกาฬ บุรีรัมย์ ปทุมธานี ประจวบคีรีขันธ์ ปราจีนบุรี ปัตตานี พระนครศรีอยุธยา พะเยา พังงา พัทลุง พิจิตร พิษณุโลก '
  + 'เพชรบุรี เพชรบูรณ์ แพร่ ภูเก็ต มหาสารคาม มุกดาหาร แม่ฮ่องสอน ยโสธร ยะลา ร้อยเอ็ด ระนอง ระยอง ราชบุรี ลพบุรี '
  + 'ลำปาง ลำพูน เลย ศรีสะเกษ สกลนคร สงขลา สตูล สมุทรปราการ สมุทรสงคราม สมุทรสาคร สระแก้ว สระบุรี สิงห์บุรี สุโขทัย '
  + 'สุพรรณบุรี สุราษฎร์ธานี สุรินทร์ หนองคาย หนองบัวลำภู อ่างทอง อำนาจเจริญ อุดรธานี อุตรดิตถ์ อุทัยธานี อุบลราชธานี').split(' ');
const BKK = PROVINCES[0];
export const emptyAddress = () => ({ house_no: '', building: '', moo: '', soi: '', road: '', subdistrict: '', district: '', province: '', postcode: '' });
export const ADDRESS_KEYS = Object.keys(emptyAddress());

/* the word before a value is added when it is shown, so one typed with it ("ถนนสุเทพ", "ต.สุเทพ") is kept without it */
const WORDS = { moo: /^(หมู่ที่|หมู่|ม\.)\s*/, soi: /^(ซอย|ซ\.)\s*/, road: /^(ถนน|ถ\.)\s*/, subdistrict: /^(ตำบล|แขวง|ต\.)\s*/, district: /^(อำเภอ|เขต|อ\.)\s*/, province: /^(จังหวัด|จ\.)\s*/ };
export const cleanAddress = (a) => Object.fromEntries(ADDRESS_KEYS.map((k) => {
  const v = String(a[k] || '').trim().replace(/\s+/g, ' ');
  return [k, WORDS[k] ? v.replace(WORDS[k], '') : v];
}));

/** the values → one line for the document; Bangkok has แขวง and เขต, and no จังหวัด before its name */
export const addressLine = (a) => {
  const v = cleanAddress(a || {}), bkk = v.province === BKK, w = (word, x) => (x ? word + x : '');
  return [v.house_no, v.building, w('หมู่ที่ ', v.moo), w('ซอย', v.soi), w('ถนน', v.road), w(bkk ? 'แขวง' : 'ตำบล', v.subdistrict),
    w(bkk ? 'เขต' : 'อำเภอ', v.district), bkk ? BKK : w('จังหวัด', v.province), v.postcode].filter(Boolean).join(' ');
};

/* จังหวัด → อำเภอ/เขต → ตำบล/แขวง: each list is what belongs to the one before it, and the last gives the postcode.
   { province: { district: [usual postcode, ['ตำบล', ['ตำบล', postcode, another…]]] } } */
let places = null;
const loading = fetch(new URL('./thai-places.json', import.meta.url)).then((r) => (r.ok ? r.json() : null)).then((x) => { places = x; }, () => {});
const districtsOf = (a) => Object.keys(places?.[a.province] || {});
const subsOf = (a) => { const [usual, list] = places?.[a.province]?.[a.district] || [0, []]; return list.map((x) => (Array.isArray(x) ? { name: x[0], codes: x.slice(1) } : { name: x, codes: [usual] })); };
const codesOf = (a) => (subsOf(a).find((x) => x.name === a.subdistrict)?.codes || []).map(String);

const LISTS = { province: () => PROVINCES, district: districtsOf, subdistrict: (a) => subsOf(a).map((x) => x.name) };
const NEXT = { province: ['district', 'subdistrict'], district: ['subdistrict'], subdistrict: [] };
const wordOf = (k, a) => (k === 'province' ? 'จังหวัด' : k === 'district' ? (a.province === BKK ? 'เขต' : 'อำเภอ') : a.province === BKK ? 'แขวง' : 'ตำบล');

const inp = (a, k, max, more = '') => C.input({ value: a[k], a: `name="${k}" maxlength="${max}" autocomplete="off" ${more}` });
const cell = (label, control, wide = '') => `<div class="${wide}">${C.field(label, control)}</div>`;
/* not a <label>: a press on a row of the list would count as a press on the field again */
const pick = (k, a) => `<div><div class="gk-field"><span data-w="${k}">${wordOf(k, a)}</span><div data-place="${k}"></div></div></div>`;
export const addressFields = (a) => `<fieldset class="mk-addr"><legend>ที่อยู่ตามทะเบียน</legend>
    ${cell('บ้านเลขที่', inp(a, 'house_no', 30, 'required'))}
    ${cell('หมู่ที่ (ถ้ามี)', inp(a, 'moo', 10))}
    ${cell('อาคาร / หมู่บ้าน (ถ้ามี)', inp(a, 'building', 120), 'is-wide')}
    ${cell('ซอย (ถ้ามี)', inp(a, 'soi', 80), 'is-half')}
    ${cell('ถนน (ถ้ามี)', inp(a, 'road', 80), 'is-half')}
    ${['province', 'district', 'subdistrict'].map((k) => pick(k, a)).join('')}
    <div>${C.field('รหัสไปรษณีย์', inp(a, 'postcode', 5, 'required inputmode="numeric"'))}<div class="mk-codes2" data-codes></div></div></fieldset>`;

/** the three lists, after the form is in the page. A pick tells the form as typing would (`input` with the field's name). */
export const bindAddress = (form, start) => {
  const a = { ...emptyAddress(), ...start }, box = (k) => form.querySelector(`[data-place="${k}"]`), zip = form.elements.postcode, alive = () => form.isConnected;
  const tell = (el) => ['input', 'change'].forEach((t) => el.dispatchEvent(new Event(t, { bubbles: true })));
  const put = (k, v) => { a[k] = v; const el = form.elements[k]; if (el.value !== v) el.value = v; tell(el); };
  /* some ตำบล have two postcodes: the usual one is filled in, the other is one press away */
  const others = () => { form.querySelector('[data-codes]').innerHTML = codesOf(a).filter((c) => c !== zip.value).slice(0, 2).map((c) => `<button type="button" data-code5="${c}">ใช้ ${c}</button>`).join(''); };
  const draw = (k) => {
    const parent = { district: 'province', subdistrict: 'district' }[k], off = !!parent && !a[parent], word = wordOf(k, a);
    form.querySelector(`[data-w="${k}"]`).textContent = word;
    const cb = C.combobox(box(k), { name: k, options: LISTS[k](a), value: a[k] ? { value: a[k], label: a[k] } : null, maxResults: 0, clearable: false, disabled: off, allowCustom: !places && k !== 'province',
      placeholder: off ? `เลือก${wordOf(parent, a)}ก่อน` : `เลือก${word}`, words: { empty: `ไม่พบ${word}นี้` }, onChange: (v) => {
        a[k] = v || ''; NEXT[k].forEach((n) => { a[n] = ''; draw(n); });
        tell(form.elements[k]); NEXT[k].forEach((n) => tell(form.elements[n]));
        put('postcode', k === 'subdistrict' ? codesOf(a)[0] || '' : ''); others();
      } });
    if (off) box(k).querySelector('.gk-cb__input').disabled = true;
    /* the form's errors point at the hidden value: send the focus to the field that is seen */
    const hidden = form.elements[k]; hidden.focus = () => cb.focus(); hidden.scrollIntoView = (o) => box(k).scrollIntoView(o);
  };
  ['province', 'district', 'subdistrict'].forEach(draw); others();
  if (!places) loading.then(() => { if (alive()) { ['district', 'subdistrict'].forEach(draw); others(); } });
  zip.addEventListener('input', () => { a.postcode = zip.value; others(); });
  form.addEventListener('click', (e) => { const b = e.target.closest('[data-code5]'); if (b) { put('postcode', b.dataset.code5); others(); zip.focus({ preventScroll: true }); } });
};
const need = (say) => (v) => !String(v || '').trim() && say;
export const addressChecks = {
  house_no: need('กรอกบ้านเลขที่'), province: need('เลือกจังหวัด'),
  district: (v, all) => !v && `เลือก${wordOf('district', all)}`, subdistrict: (v, all) => !v && `เลือก${wordOf('subdistrict', all)}`,
  postcode: (v) => !/^[1-9]\d{4}$/.test(String(v || '').trim()) && 'รหัสไปรษณีย์มี 5 หลัก',
};
