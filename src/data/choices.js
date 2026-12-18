/* The lists people pick from (catalog.choices, db/migrations/0062_choice_lists.sql): why a booking was cancelled, banks,
   complaint kinds… The back office edits them (หลังบ้าน › รายการตัวเลือก). These are the rows the migration starts with:
   the demo without a server (?data=local) and the first paint use them; with a server, src/remote.js loads /api/choices
   and applyChoices puts the live rows in their place, as applySettings does for the settings. The server reads the table
   (server/lib/choices.js) and falls back to these too. */

/* [code, name th, name en, detail th, detail en, audiences (null = everyone), system] in their order */
const ROWS = {
  cancel_reason: [
    ['flight', 'เที่ยวบินหรือการเดินทางเปลี่ยน', 'Flight or travel plans changed', null, null, ['guest']],
    ['sick', 'เจ็บป่วยหรือเหตุฉุกเฉิน', 'Illness or an emergency', null, null, ['guest']],
    ['double', 'จองซ้ำ', 'Booked twice', null, null, ['guest', 'team']],
    ['no_bike', 'ร้านไม่มีรถให้', 'The shop had no bike for you', null, null, ['shop', 'team']],
    ['shop_closed', 'ร้านปิดหรือเปิดให้บริการไม่ได้', 'The shop was closed', null, null, ['shop', 'team'], true],
    ['weather', 'สภาพอากาศหรือเหตุสุดวิสัย', "Weather or events out of anyone's control"],
    ['other', 'เหตุผลอื่น', 'Another reason', null, null, null, true],
  ],
  close_reason: [
    ['owner', 'เจ้าของขอปิด', 'The owner asked to close'], ['quit', 'เลิกกิจการ', 'The business closed'],
    ['breach', 'ผิดข้อตกลงซ้ำ', 'Repeated breach of the terms'], ['idle', 'ไม่มีความเคลื่อนไหวนาน', 'No activity for a long time'],
    ['other', 'เหตุผลอื่น', 'Another reason', null, null, null, true],
  ],
  reject_reason: [
    ['docs', 'เอกสารไม่ครบหรืออ่านไม่ออก', 'Documents missing or unreadable', 'ส่งบัตรประชาชนและทะเบียนพาณิชย์ที่ชัดเจน', 'Send a clear ID card and business registration'],
    ['licence', 'ไม่มีใบอนุญาตหรือทะเบียนธุรกิจ', 'No licence or business registration', 'ร้านเช่าต้องจดทะเบียนพาณิชย์หรือบริษัท', 'A rental shop must be a registered business or company'],
    ['area', 'ยังไม่เปิดรับในพื้นที่นี้', 'Not open in this area yet', 'ตอนนี้รับเฉพาะร้านในจุดหมายที่มีในเว็บ', 'We only take shops in the destinations on the site for now'],
    ['fleet', 'รถน้อยกว่าเกณฑ์', 'Fewer bikes than we need', 'ต้องมีรถพร้อมให้เช่าอย่างน้อย 5 คัน', 'You need at least 5 bikes ready to rent'],
    ['insurance', 'ไม่มีประกันภัยรถ', 'No bike insurance', 'รถทุกคันต้องมี พ.ร.บ. และประกันภาคสมัครใจ', 'Every bike needs compulsory and voluntary insurance'],
    ['contact', 'ติดต่อไม่ได้', 'We could not reach you', 'โทรและส่งอีเมลแล้วไม่มีคนตอบ', 'We called and emailed with no answer'],
    ['other', 'เหตุผลอื่น', 'Another reason', 'ดูข้อความจากทีมงาน', 'See the message from the team', null, true],
  ],
  case_kind: [
    ['deposit', 'มัดจำ', 'Deposit'], ['damage', 'ความเสียหาย', 'Damage'], ['no_bike', 'ร้านไม่มีรถ', 'No bike at the shop'],
    ['extra_charge', 'ค่าใช้จ่ายเพิ่ม', 'Extra charge'], ['service', 'บริการ เช่น ส่งรถช้า', 'Service, e.g. a late delivery'],
    ['refund', 'การคืนเงิน', 'Refund'], ['other', 'อื่นๆ', 'Other', null, null, null, true],
  ],
  case_outcome: [
    ['shop_right', 'ร้านถูก', 'The shop was right', 'ไม่คืนเงิน', 'No refund', null, true],
    ['partial_refund', 'คืนบางส่วน', 'Part refund', 'คืนลูกค้าบางส่วน', 'Part of the money back to the customer', null, true],
    ['full_refund', 'คืนเต็ม', 'Full refund', 'คืนลูกค้าเต็มยอด', 'All the money back to the customer', null, true],
    ['customer_pays', 'ลูกค้าจ่ายร้าน', 'The customer pays the shop', 'ลูกค้าต้องจ่ายเพิ่ม', 'The customer owes the shop', null, true],
    ['withdrawn', 'ถอนเรื่อง', 'Withdrawn', 'ผู้แจ้งไม่ติดใจแล้ว', 'The person who raised it let it go', null, true],
  ],
  contact_channel: [['call', 'โทร', 'Call'], ['line', 'LINE', 'LINE'], ['email', 'อีเมล', 'Email'], ['visit', 'เข้าพบ', 'Visit'], ['note', 'บันทึก', 'Note', null, null, null, true]],
  bank: [
    ['bbl', 'ธนาคารกรุงเทพ', 'Bangkok Bank'], ['kbank', 'ธนาคารกสิกรไทย', 'Kasikornbank'], ['ktb', 'ธนาคารกรุงไทย', 'Krungthai Bank'],
    ['scb', 'ธนาคารไทยพาณิชย์', 'Siam Commercial Bank'], ['bay', 'ธนาคารกรุงศรีอยุธยา', 'Bank of Ayudhya (Krungsri)'],
    ['ttb', 'ธนาคารทหารไทยธนชาต', 'TMBThanachart Bank (ttb)'], ['gsb', 'ธนาคารออมสิน', 'Government Savings Bank'], ['baac', 'ธ.ก.ส.', 'BAAC'],
    ['ghb', 'ธนาคารอาคารสงเคราะห์', 'Government Housing Bank'], ['kkp', 'ธนาคารเกียรตินาคินภัทร', 'Kiatnakin Phatra Bank'],
    ['cimb', 'ธนาคารซีไอเอ็มบี ไทย', 'CIMB Thai'], ['uob', 'ธนาคารยูโอบี', 'UOB'], ['lhb', 'ธนาคารแลนด์ แอนด์ เฮ้าส์', 'Land and Houses Bank'],
    ['tisco', 'ธนาคารทิสโก้', 'TISCO Bank'], ['icbc', 'ธนาคารไอซีบีซี (ไทย)', 'ICBC (Thai)'],
  ],
  handover_doc: [
    ['id_card', 'บัตรประชาชน', 'ID card', null, null, null, true], ['passport', 'พาสปอร์ต', 'Passport', null, null, null, true],
    ['licence_th', 'ใบขับขี่ไทย', 'Thai licence', null, null, null, true], ['licence_intl', 'ใบขับขี่สากล (IDP)', 'International Driving Permit (IDP)', null, null, null, true],
    ['licence_home', 'ใบขับขี่ประเทศลูกค้า', 'Home country licence'],
  ],
  tour_category: [
    ['snorkel', 'ดำน้ำตื้น', 'Snorkelling'], ['dive', 'ดำน้ำลึก', 'Scuba diving'], ['island', 'เที่ยวเกาะ ล่องเรือ', 'Islands & boat trips'],
    ['fishing', 'ตกปลา ตกหมึก', 'Fishing & squid fishing'], ['land', 'เที่ยวบนบก', 'Land tours'],
  ],
  /* 0063: the help page's question groups, and what a sponsor's offer is for (the offers page's chips) */
  faq_group: [['booking', 'การจอง', 'Booking'], ['payment', 'การชำระเงินและการยกเลิก', 'Payment and cancellation'], ['pickup', 'วันรับรถ', 'Pick-up day'], ['shop', 'สำหรับร้านเช่า', 'For rental shops']],
  sponsor_category: [['safety', 'ความปลอดภัย', 'Safety'], ['net', 'เน็ตและแผนที่', 'Internet and maps'], ['fuel', 'น้ำมัน', 'Fuel'], ['stop', 'ที่พักและจุดแวะ', 'Places to stay and stop']],
};
/* the Chinese names the lists start with (the customer site shows these in 中文) */
const ZH = { faq_group: { booking: '预订', payment: '付款与取消', pickup: '取车当天', shop: '租车店' },
  sponsor_category: { safety: '安全', net: '网络与地图', fuel: '加油', stop: '住宿与歇脚' } };
export const LISTS = Object.keys(ROWS);
const asRow = ([code, nameTh, nameEn, detailTh = null, detailEn = null, audiences = null, isSystem = false], i) =>
  ({ code, nameTh, nameEn, nameZh: null, detailTh, detailEn, audiences, isSystem, sortOrder: isSystem && code === 'other' ? 99 : i + 1, archived: false });
export const DEFAULT_CHOICES = Object.fromEntries(Object.entries(ROWS).map(([k, rows]) => [k, rows.map(asRow).map((r) => ({ ...r, nameZh: ZH[k]?.[r.code] ?? null }))]));

/** every list, live: list → rows in order (archived rows kept, marked, so old records still read their name) */
export const CHOICES = structuredClone(DEFAULT_CHOICES);
/** the rows from /api/choices ({ list: rows }) in place of the defaults; a list the answer lacks keeps its defaults */
export function applyChoices(lists = {}) {
  for (const k of LISTS) if (Array.isArray(lists[k]) && lists[k].length) CHOICES[k] = lists[k];
}

/** the rows people may pick now (not archived), optionally only those for one side (guest, shop, team) */
export const choicesOf = (list, who) => (CHOICES[list] || []).filter((c) => !c.archived && (!who || !c.audiences || c.audiences.includes(who)));
export const choiceOf = (list, code) => (CHOICES[list] || []).find((c) => c.code === code);
/** a row's name in a language (zh falls back to en); an unknown code reads as itself */
export const nameOf = (c, lang = 'th') => (!c ? '' : lang === 'th' ? c.nameTh : (lang === 'zh' && c.nameZh) || c.nameEn);
export const choiceName = (list, code, lang = 'th') => nameOf(choiceOf(list, code), lang) || code || '';
export const choiceDetail = (list, code, lang = 'th') => { const c = choiceOf(list, code); return (c && (lang === 'th' ? c.detailTh : c.detailEn || c.detailTh)) || ''; };
/** [code, name] pairs for a select or chips */
export const choicePairs = (list, lang = 'th', who) => choicesOf(list, who).map((c) => [c.code, nameOf(c, lang)]);
