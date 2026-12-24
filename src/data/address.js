/* A Thai address, one value per field, joined only to be shown. The shop's registered address (shop.business_profiles,
   0079) uses it; the pages and the server read this same file. src/data/thai-places.json has the provinces, their
   districts, their subdistricts and the postcodes: { province: { district: [usual postcode, ['ตำบล' | ['ตำบล', code, other…]]] } }
   (thailand-geography-json, MIT, thai-places.LICENSE.txt). */
export const PROVINCES = ('กรุงเทพมหานคร กระบี่ กาญจนบุรี กาฬสินธุ์ กำแพงเพชร ขอนแก่น จันทบุรี ฉะเชิงเทรา ชลบุรี ชัยนาท ชัยภูมิ ชุมพร '
  + 'เชียงราย เชียงใหม่ ตรัง ตราด ตาก นครนายก นครปฐม นครพนม นครราชสีมา นครศรีธรรมราช นครสวรรค์ นนทบุรี นราธิวาส น่าน '
  + 'บึงกาฬ บุรีรัมย์ ปทุมธานี ประจวบคีรีขันธ์ ปราจีนบุรี ปัตตานี พระนครศรีอยุธยา พะเยา พังงา พัทลุง พิจิตร พิษณุโลก '
  + 'เพชรบุรี เพชรบูรณ์ แพร่ ภูเก็ต มหาสารคาม มุกดาหาร แม่ฮ่องสอน ยโสธร ยะลา ร้อยเอ็ด ระนอง ระยอง ราชบุรี ลพบุรี '
  + 'ลำปาง ลำพูน เลย ศรีสะเกษ สกลนคร สงขลา สตูล สมุทรปราการ สมุทรสงคราม สมุทรสาคร สระแก้ว สระบุรี สิงห์บุรี สุโขทัย '
  + 'สุพรรณบุรี สุราษฎร์ธานี สุรินทร์ หนองคาย หนองบัวลำภู อ่างทอง อำนาจเจริญ อุดรธานี อุตรดิตถ์ อุทัยธานี อุบลราชธานี').split(' ');
export const BANGKOK = PROVINCES[0];

/** field → the longest it may be (the CHECKs of shop.business_profiles) · in the order they are asked for */
export const ADDRESS_MAX = { houseNo: 30, moo: 10, building: 120, soi: 80, road: 80, province: 80, district: 80, subdistrict: 80, postcode: 5 };
export const ADDRESS_KEYS = Object.keys(ADDRESS_MAX);
/** the ones an address cannot do without */
export const ADDRESS_NEED = ['houseNo', 'province', 'district', 'subdistrict', 'postcode'];

/* the word before a value is added when it is shown, so one typed with it ("ถนนสุเทพ", "ต.สุเทพ") is kept without it */
const WORDS = { moo: /^(หมู่ที่|หมู่|ม\.)\s*/, soi: /^(ซอย|ซ\.)\s*/, road: /^(ถนน|ถ\.)\s*/, subdistrict: /^(ตำบล|แขวง|ต\.)\s*/, district: /^(อำเภอ|เขต|อ\.)\s*/, province: /^(จังหวัด|จ\.)\s*/ };
export const cleanAddress = (a) => Object.fromEntries(ADDRESS_KEYS.map((k) => {
  const v = String(a?.[k] ?? '').trim().replace(/\s+/g, ' ');
  return [k, WORDS[k] ? v.replace(WORDS[k], '') : v];
}));

/** the values → one line in Thai, as on the papers; Bangkok has แขวง and เขต, and no จังหวัด before its name. '' without a house number */
export const addressLine = (a) => {
  const v = cleanAddress(a), bkk = v.province === BANGKOK, w = (word, x) => (x ? word + (/^\d/.test(x) ? ' ' : '') + x : '');   // ซอยสุขใจ, but ซอย 9
  if (!v.houseNo) return '';
  return [v.houseNo, v.building, w('หมู่ที่', v.moo), w('ซอย', v.soi), w('ถนน', v.road), w(bkk ? 'แขวง' : 'ตำบล', v.subdistrict),
    w(bkk ? 'เขต' : 'อำเภอ', v.district), bkk ? BANGKOK : w('จังหวัด', v.province), v.postcode].filter(Boolean).join(' ');
};

/** what the lists hold for the place chosen so far; `places` is thai-places.json */
export const districtsOf = (places, a) => Object.keys(places?.[a.province] || {});
export const subdistrictsOf = (places, a) => {
  const [usual, list] = places?.[a.province]?.[a.district] || [0, []];
  return list.map((x) => (Array.isArray(x) ? { name: x[0], codes: x.slice(1).map(String) } : { name: x, codes: [String(usual)] }));
};
export const postcodesOf = (places, a) => subdistrictsOf(places, a).find((x) => x.name === a.subdistrict)?.codes || [];
