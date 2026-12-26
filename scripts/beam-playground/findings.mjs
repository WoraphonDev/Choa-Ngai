/* What Beam did (cases.mjs t.found) against what we guessed: mock-beam/core.js GUESS, and the questions nobody has answered yet. One line each:
     about · guess · is(v) what it did, in words · same(v) as guessed · money(v): it is not, and money may go wrong by it · todo(v): what to change when it is not
   Codes, amounts and times only: the report made of it (report below) has no number of a card, a key, a name or an address in it, and refuses to be written with one. */
const yes = (a, b) => (v) => (v ? a : b), secs = (ms) => (ms < 1500 ? 'ทันที' : ms < 90_000 ? `ราว ${Math.round(ms / 1000)} วินาที` : `ราว ${Math.round(ms / 60_000)} นาที`), baht = (n) => `${(n / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })} บาท`;
const taken = (v) => (v === 'taken' ? 'รับคำขอ' : `ไม่รับ (${v})`), refusal = (code) => (v) => v === code;
const NEW_CODE = 'เพิ่มรหัสนี้ในรายการที่ตัวเชื่อมรู้จัก (server/pay/beam.js) ไม่อย่างนั้นรายการคืนจะหยุดรอคน', all = (v, ok) => Object.values(v).every(ok), list = (v) => Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(' · ');
const sent = (n) => (v) => v.filter(([s]) => s === 'succeeded').length === n && v.filter(([s]) => s === 'succeeded').every(([, a]) => a > 0);

export const FINDINGS = {
  /* ---------- the six GUESS of the pretend Beam ---------- */
  paid_after_closing: { guess: 1, about: 'สแกนไว้ก่อน ลิงก์ถูกปิด แล้วเพิ่งจ่าย', we: 'เงินยังเข้าได้', is: yes('เงินเข้า', 'เงินไม่เข้า'), same: (v) => v === true, todo: () => 'ไม่ต้องแก้ ระบบเราคืนเงินที่มาช้าเองอยู่แล้ว แค่จะไม่เกิด' },
  paid_after_expiry: { guess: 1, about: 'สแกนไว้ก่อน ลิงก์หมดอายุ แล้วเพิ่งจ่าย', we: 'เงินยังเข้าได้', is: yes('เงินเข้า', 'เงินไม่เข้า'), same: (v) => v === true, todo: () => 'ไม่ต้องแก้ ระบบเรารับมือไว้แล้ว แค่จะไม่เกิด' },
  paid_twice: { guess: 1, about: 'ลิงก์เดียวมีเงินเข้าสำเร็จ 2 ก้อน', we: 'เกิดได้', is: (v) => `เงินเข้า ${v} ก้อน`, same: (v) => v === 2, todo: () => 'ไม่ต้องแก้ ระบบเราคืนก้อนที่เกินเองอยู่แล้ว แค่จะไม่เกิด' },
  close_again: { guess: 3, about: 'สั่งปิดลิงก์ที่ปิดไปแล้ว', we: 'รับคำสั่ง ไม่ว่าลิงก์อยู่ในสถานะไหน', is: taken, same: refusal('taken'), todo: () => 'ไม่ต้องแก้ เราถามสถานะลิงก์เองทุกครั้งหลังสั่งปิด' },
  close_expired: { guess: 3, about: 'สั่งปิดลิงก์ที่หมดอายุแล้ว', we: 'รับคำสั่ง ไม่ว่าลิงก์อยู่ในสถานะไหน', is: taken, same: refusal('taken'), todo: () => 'ไม่ต้องแก้ เราถามสถานะลิงก์เองทุกครั้งหลังสั่งปิด' },
  close_paid: { guess: 3, about: 'สั่งปิดลิงก์ที่จ่ายแล้ว', we: 'รับคำสั่ง ไม่ว่าลิงก์อยู่ในสถานะไหน', is: taken, same: refusal('taken'), todo: () => 'ไม่ต้องแก้ เราถามสถานะลิงก์เองทุกครั้งหลังสั่งปิด' },
  close_took: { guess: 3, about: 'สั่งปิดแล้วปิดจริงเมื่อไร', we: 'ช้ากว่าคำตอบราว 2 วินาที', is: secs, same: (v) => v <= 10_000, money: (v) => v > 60_000, todo: () => 'ช่วงที่ยังไม่ปิดลูกค้ายังจ่ายได้ ให้ฟรายเดย์ดูว่าต้องถามซ้ำถี่ขึ้นไหม' },
  more_than_left: { guess: 4, about: 'สั่งคืนเกินยอดที่เหลือ', we: 'ไม่รับ (400 API_VALIDATION_ERROR)', is: taken, same: refusal('400 API_VALIDATION_ERROR'), money: refusal('taken'), todo: (v, f) => (v === 'taken' ? 'Beam ยอมคืนเกิน ต้องพึ่งเพดานในฐานข้อมูลของเราอย่างเดียว ห้ามเปิดส่งเงินจริงก่อนตรวจซ้ำ' : f.more_than_left_known ? 'แก้ Beam จำลองให้ตอบรหัสนี้' : NEW_CODE) },
  nothing_left: { guess: 4, about: 'สั่งคืนอีกหลังคืนครบแล้ว', we: 'ไม่รับ (400 API_VALIDATION_ERROR)', is: taken, same: refusal('400 API_VALIDATION_ERROR'), money: refusal('taken'), todo: (v, f) => (v === 'taken' ? 'Beam ยอมคืนเกิน ห้ามเปิดส่งเงินจริงก่อนตรวจซ้ำ' : f.nothing_left_known ? 'แก้ Beam จำลองให้ตอบรหัสนี้' : NEW_CODE) },
refund_not_taken: { guess: 5, about: 'ยอดใน Beam น่าจะไม่พอคืน (เงินที่เข้าถูกหักค่าธรรมเนียมแล้ว)', we: 'ไม่รับ แต่ไม่รู้ว่าตอบรหัสอะไร', is: (v) => `ไม่รับ (${v})`, same: () => null, todo: () => 'ถาม Beam ว่ารหัสนี้คือยอดไม่พอใช่ไหม ถ้าใช่ เพิ่มในตัวเชื่อม (server/pay/beam.js) และใน Beam จำลอง' },
  the_rest: { guess: 5, about: 'คืนยอดที่เหลือทั้งหมดของเงิน 1 ก้อน', we: 'รับคำขอ ถ้ายอดใน Beam พอ', is: taken, same: (v) => (v === 'taken' ? true : null), todo: () => 'อาจเป็นเพราะยอดใน Beam ไม่พอ ถาม Beam ว่ารหัสนี้คืออะไร' },
  refused_key_again: { guess: 6, about: 'กุญแจกันส่งซ้ำที่ Beam เคยไม่รับคำขอ ใช้ซ้ำได้ไหม', we: 'ใช้ซ้ำได้', is: (v) => (v === null ? 'ลองไม่ได้ เพราะ Beam รับคำขอที่คิดว่าผิด' : /^201/.test(v) ? 'ใช้ซ้ำได้' : `ใช้ซ้ำไม่ได้ (${v})`), same: (v) => (v === null ? null : /^201/.test(v)), money: () => true, todo: () => 'ตอนยอดใน Beam ไม่พอ ระบบเราส่งซ้ำด้วยกุญแจเดิม ถ้า Beam จำคำตอบเดิมไว้ เติมเงินแล้วก็ยังไม่ผ่าน ต้องให้ตัวเชื่อมรู้จักรหัสยอดไม่พอ เพื่อเริ่มด้วยกุญแจใหม่' },
  /* ---------- what would cost money if it were not so ---------- */
  same_key_same_link: { about: 'ส่งคำขอสร้างลิงก์ซ้ำด้วยกุญแจเดิม', we: 'ได้ลิงก์เดิม', is: yes('ได้ลิงก์เดิม', 'ไม่ได้ลิงก์เดิม'), same: (v) => v === true, money: (v) => v !== true, todo: () => 'กุญแจกันซ้ำไม่กันจริง ลูกค้าอาจมี 2 ลิงก์ ห้ามเปิดรับเงินก่อนแก้' },
  same_key_same_refund: { about: 'ส่งคำขอคืนเงินซ้ำด้วยกุญแจเดิม', we: 'เป็นรายการคืนเดิม ไม่คืนสองครั้ง', is: (v) => (v === true ? 'รายการเดิม' : v === false ? 'เกิดรายการใหม่' : `ไม่รับ (${v})`), same: (v) => v === true, money: (v) => v === false, todo: (v) => (v === false ? 'คืนซ้ำได้เมื่อคำตอบหาย ห้ามเปิดส่งเงินจริงก่อนแก้' : 'ไม่คืนซ้ำ แต่รายการจะหยุดรอคน ให้ฟรายเดย์ดูตัวเชื่อม') },
  key_after_12_hours: { about: 'กุญแจกันส่งซ้ำหลัง 12 ชั่วโมง', we: 'ลืมแล้ว ถือเป็นคำขอใหม่', is: (v) => ({ same: 'ยังจำได้', new: 'ลืมแล้ว ได้ลิงก์ใหม่' }[v] ?? `ไม่รับ (${v})`), same: (v) => v === 'new', todo: () => 'ไม่ต้องแก้ ระบบเราหยุดส่งซ้ำก่อนครบ 11 ชั่วโมงอยู่แล้ว' },
  full_refund: { about: 'ยกเลิกแล้วคืนเต็มจำนวนด้วยบัตร ในวันที่จ่าย', we: 'คืนสำเร็จครั้งเดียว 90 บาท', is: (v) => v.map(([s, a]) => `${s} ${baht(a)}`).join(', '), same: (v) => sent(1)(v), money: (v) => !sent(1)(v), todo: () => 'ลูกค้าไม่ได้เงินคืนตามที่ควร ให้ฟรายเดย์ดูรายการนี้ก่อนเรื่องอื่น' },
  two_parts: { about: 'คืนบางส่วน 2 ครั้งจากเงินก้อนเดียว ในวันที่จ่าย', we: 'สำเร็จทั้งสองครั้ง ครั้งละ 30 บาท', is: (v) => v.map(([s, a]) => `${s} ${baht(a)}`).join(', '), same: (v) => sent(2)(v), money: (v) => !sent(2)(v), todo: () => 'การคืนส่วนต่างเข้าบัตรเมื่อเปลี่ยนวันใช้ไม่ได้ตามที่ทำไว้ ให้ฟรายเดย์ดูก่อนเปิด' },
  promptpay_refund: { about: 'คืนเต็มจำนวนของพร้อมเพย์', we: 'คืนสำเร็จครั้งเดียว 90 บาท', is: (v) => v.map(([s, a]) => `${s} ${baht(a)}`).join(', '), same: (v) => sent(1)(v), money: (v) => !sent(1)(v), todo: () => 'พร้อมเพย์คืนผ่าน Beam ไม่ได้ ต้องให้ทีมงานโอนคืน ให้ฟรายเดย์ดูก่อนเปิด' },
  promptpay_part: { about: 'คืนบางส่วนของพร้อมเพย์', we: 'ไม่รับ', is: taken, same: (v) => v !== 'taken', todo: () => 'คืนส่วนต่างของพร้อมเพย์ได้ด้วย จะเปิดให้ลูกค้าพร้อมเพย์เปลี่ยนวันแล้วได้เงินคืนก็ได้' },
  booking_after_declined: { about: 'การจองหลังบัตรจ่ายไม่ผ่าน', we: 'ยังรอจ่าย ไม่ยืนยัน', is: (v) => (v === 'awaiting_payment' ? 'ยังรอจ่าย' : v), same: refusal('awaiting_payment'), money: (v) => v === 'confirmed', todo: () => 'ยืนยันทั้งที่เงินไม่เข้า ห้ามเปิดก่อนแก้' },
  /* ---------- how it works ---------- */
  link_read: { about: 'อ่านลิงก์ที่เพิ่งสร้าง', we: 'ยอดและเลขอ้างอิงตรงกับที่ส่ง', is: yes('ตรง', 'ไม่ตรง'), same: (v) => v === true, money: (v) => v !== true, todo: () => 'ให้ฟรายเดย์ดูตัวเชื่อม' },
  link_time_kept: { about: 'เวลาหมดอายุที่ Beam เก็บ', we: 'ตรงกับที่ส่ง', is: (v) => (v < 1000 ? 'ตรง' : `ต่างไป ${secs(v)}`), same: (v) => v < 1000, todo: () => 'ลิงก์อาจหมดอายุไม่ตรงกับเวลาที่กันรถ ให้ฟรายเดย์ดู' },
  expired_after: { about: 'ลิงก์หมดอายุตรงเวลาไหม', we: 'ตรงเวลา', is: (v) => (v ? `ช้าไป ${secs(v)}` : 'ตรงเวลา'), same: (v) => v < 5000, todo: () => 'ช่วงนั้นลูกค้ายังจ่ายได้ ระบบเราถือเป็นเงินมาช้าและจัดการเอง' },
  return_to_this_computer: { about: 'ให้หน้าจ่ายพากลับมาที่เครื่องที่ลอง (localhost)', we: 'ได้', is: yes('ได้', 'ไม่ได้'), same: (v) => v === true, todo: () => 'ไม่กระทบเว็บจริง ซึ่งใช้ที่อยู่จริง' },
  amounts: { about: 'ยอดที่รับและไม่รับ', we: 'รับตั้งแต่ 1 บาท นอกนั้นไม่รับ (400)', is: list, same: (v) => /^201/.test(v['100']) && Object.entries(v).every(([k, x]) => k === '100' || k === 'หมดเวลาไปแล้ว' || /^400/.test(x)), todo: () => 'ระบบเราไม่ส่งยอดแบบนี้อยู่แล้ว แก้แค่ Beam จำลอง' },
  same_key_other_body: { about: 'กุญแจเดิมแต่คำขอต่างกัน', we: '412 IDEMPOTENCY_KEY_ERROR', is: String, same: refusal('412 IDEMPOTENCY_KEY_ERROR'), money: (v) => /^201/.test(v), todo: () => 'ให้ฟรายเดย์ดูตัวเชื่อม' },
  declined: { about: 'รหัสของบัตรที่ธนาคารไม่ให้ผ่าน', we: 'CH_CARD_DECLINED', is: String, same: refusal('CH_CARD_DECLINED'), todo: () => 'ไม่กระทบเงิน เก็บไว้ใช้ถ้าจะบอกเหตุผลลูกค้า' },
  link_after_declined: { about: 'ลิงก์หลังจ่ายไม่ผ่าน', we: 'ยังเปิดอยู่ จ่ายใหม่ได้', is: String, same: refusal('ACTIVE'), todo: () => 'ลูกค้าที่บัตรไม่ผ่านต้องได้ลิงก์ใหม่ ต้องแก้หน้าจ่ายเงิน' },
  part_refund: { about: 'คืนบางส่วนของบัตรในวันที่จ่าย', we: 'รับคำขอ', is: taken, same: refusal('taken'), money: (v) => v !== 'taken', todo: () => 'คืนส่วนต่างในวันเดียวกับที่จ่ายไม่ได้ ให้ฟรายเดย์ดูก่อนเปิด' },
refund_while_one_waits: { about: 'สั่งคืนอีกรายการของเงินก้อนเดียวกัน ระหว่างที่รายการแรกยังไม่จบ', we: 'ไม่รับ ให้รอ (422 REFUND_PENDING)', is: (v, f) => (v === 'taken' ? (f.one_waited_at_once ? 'รับทั้งที่รายการแรกยังไม่จบ' : 'รับ แต่รายการแรกจบไปก่อนแล้ว จึงยังสรุปไม่ได้') : taken(v)), same: (v, f) => (v === 'taken' && !f.one_waited_at_once ? null : v === '422 REFUND_PENDING'), money: (v) => v === 'taken', todo: (v, f) => (v === 'taken' ? (f.one_waited_at_once ? 'Beam ไม่กันรายการที่สอง และรายการที่ยังไม่จบอาจไม่ขึ้นในรายการบัญชี จึงอาจคืนซ้ำได้ ห้ามเปิดส่งเงินจริงก่อนแก้' : 'ลองกรณีนี้อีกครั้ง') : f.refund_while_one_waits_known ? 'แก้ Beam จำลองให้ตอบรหัสนี้' : NEW_CODE) },
  waiting_refund_in_list: { about: 'การคืนที่ยังไม่จบ ขึ้นในรายการบัญชีไหม', we: 'ไม่ขึ้น จนกว่าจะสำเร็จ', is: yes('ขึ้น หรือมีแถวที่อ่านไม่ออก', 'ไม่ขึ้น'), same: (v) => v === false, todo: () => 'ดีกว่าที่เดา ใช้ตรวจก่อนส่งได้ แต่แถวต้องอ่านออก' },
  refund_of_half_a_baht: { about: 'คืน 50 สตางค์ (หายอดคืนขั้นต่ำ)', we: 'ไม่รู้', is: taken, same: () => null, todo: (v) => (v === 'taken' ? 'ไม่มีขั้นต่ำที่กระทบเรา' : 'ระบบเราคืนอย่างน้อย 10 บาทเสมอ ไม่กระทบ') },
  not_allowed: { about: 'คืนเงินบัตรที่ Beam ไม่ให้คืน', we: 'ไม่รับ (403 OPERATION_NOT_ALLOWED_ERROR)', is: taken, same: refusal('403 OPERATION_NOT_ALLOWED_ERROR'), todo: (v, f) => (f.not_allowed_known ? 'แก้ Beam จำลองให้ตอบแบบนี้' : NEW_CODE) },
  not_allowed_ends: { about: 'ถ้ารับคำขอไว้ก่อน แล้วจบอย่างไร', we: '-', is: String, same: () => null, todo: () => 'แก้ Beam จำลองให้ตรง' },
  refund_fails: { about: 'คืนเงินไม่สำเร็จ', we: 'FAILED RE_PROCESSING_FAILED', is: String, same: refusal('FAILED RE_PROCESSING_FAILED'), money: (v) => /^succeeded/.test(v), todo: () => 'ให้ฟรายเดย์ดูรายการนี้' },
  refund_fails_ours: { about: 'ระบบของเราหลังคืนไม่สำเร็จ', we: 'จดว่าไม่ผ่าน แล้ววางรายการใหม่', is: (v) => v.join(', '), same: (v) => v[0] === 'failed' && v.length > 1, money: (v) => !(v[0] === 'failed' && v.length > 1), todo: () => 'ลูกค้าอาจไม่ได้เงินคืน ให้ฟรายเดย์ดูรายการนี้' },
  link_after_refund: { about: 'สถานะลิงก์หลังคืนเต็มจำนวน', we: 'REFUNDED หรือ VOIDED', is: String, same: (v) => ['REFUNDED', 'VOIDED'].includes(v), todo: () => 'ไม่กระทบ ระบบเราดูจากรายการเงิน ไม่ใช่จากลิงก์' },
  link_after_parts: { about: 'สถานะลิงก์หลังคืนบางส่วน', we: 'REFUNDED', is: String, same: refusal('REFUNDED'), todo: () => 'ไม่กระทบ ระบบเราดูจากรายการเงิน ไม่ใช่จากลิงก์' },
  same_day_refund_is: { about: 'คืนในวันที่จ่าย ลงบัญชีเป็นอะไร และเสียค่าธรรมเนียมไหม', we: 'REFUND ไม่มีค่าธรรมเนียมเพิ่ม', is: (v) => `${v.type} ยอด ${baht(v.gross)} ค่าธรรมเนียม ${baht(v.fee)} VAT ${baht(v.vat)} สุทธิ ${baht(v.net)}`, same: (v) => v.type === 'REFUND' && v.fee === 0, todo: (v) => (v.fee ? 'มีค่าธรรมเนียมตอนคืน ให้บอกโซ' : 'VOID นับเหมือน REFUND ระบบเรารับทั้งสองแบบแล้ว') },
  card_fee: { about: 'ค่าธรรมเนียมบัตรในรายการบัญชี', we: '3.25% บวก VAT 7%', is: (v) => `ยอด ${baht(v.gross)} ค่าธรรมเนียม ${baht(v.fee)} (${((v.fee / v.gross) * 100).toFixed(2)}%) VAT ${baht(v.vat)} สุทธิ ${baht(v.net)}`, same: (v) => Math.abs(v.fee / v.gross - 0.0325) < 0.0005, todo: () => 'ระบบทดลองอาจคิดไม่เท่าระบบจริง ไม่ต้องแก้โค้ด เพราะเราอ่านยอดจาก Beam' },
  refund_took: { about: 'คืนบัตรใช้เวลาเท่าไรจนถึง "สำเร็จ"', we: 'ไม่รู้', is: secs, same: () => null, todo: () => 'ไม่ต้องแก้ · "สำเร็จ" แปลว่าธนาคารรับเรื่อง ไม่ใช่ลูกค้าได้เงิน' },
  promptpay_refund_took: { about: 'คืนพร้อมเพย์ใช้เวลาเท่าไรจนถึง "สำเร็จ"', we: 'ไม่รู้', is: secs, same: () => null, todo: () => 'ไม่ต้องแก้ · "สำเร็จ" แปลว่าธนาคารรับเรื่อง ไม่ใช่ลูกค้าได้เงิน' },
  left: { about: 'เปิด QR แล้วทิ้งไว้', we: 'รายการค้าง (PENDING)', is: String, same: refusal('PENDING'), todo: () => 'ไม่ต้องแก้ ระบบเราไม่ถือว่ารายการที่ค้างคือเงินเข้า' },
  refund_of_pending: { about: 'สั่งคืนเงินที่ยังไม่เข้า', we: 'ให้รอ (422 CHARGE_PENDING)', is: taken, same: refusal('422 CHARGE_PENDING'), money: refusal('taken'), todo: () => 'ให้ฟรายเดย์ดูตัวเชื่อม' },
  otp_wrong: { about: 'รหัสของบัตรที่ใส่ OTP ผิด', we: 'CH_AUTHENTICATION_FAILED', is: String, same: refusal('CH_AUTHENTICATION_FAILED'), todo: () => 'ไม่กระทบเงิน' },
  refund_of_nothing: { about: 'สั่งคืนเงินก้อนที่ไม่มีอยู่', we: 'ไม่รับ (404 NOT_FOUND_ERROR)', is: taken, same: refusal('404 NOT_FOUND_ERROR'), todo: () => 'ให้ฟรายเดย์ดูตัวเชื่อม' },
  not_there: { about: 'ถามหาเลขที่ไม่มี', we: '404 NOT_FOUND_ERROR', is: list, same: (v) => all(v, refusal('404 NOT_FOUND_ERROR')), todo: () => NEW_CODE },
  wrong_key: { about: 'กุญแจผิด', we: '401 INVALID_CREDENTIALS_ERROR', is: String, same: refusal('401 INVALID_CREDENTIALS_ERROR'), todo: () => 'ให้ฟรายเดย์ดูตัวเชื่อม' },
  list_read: { about: 'อ่านรายการบัญชี', we: 'อ่านออกทุกแถว', is: yes('อ่านออกทุกแถว', 'มีแถวที่อ่านไม่ออก'), same: (v) => v === true, money: (v) => v !== true, todo: () => 'การคืนเงินจะหยุดรอคน และเทียบยอดไม่ได้ ให้ฟรายเดย์ดูตัวเชื่อม' },
  list_101: { about: 'ขอรายการบัญชีเกิน 100 แถว', we: '400 API_VALIDATION_ERROR', is: String, same: refusal('400 API_VALIDATION_ERROR'), todo: () => 'ไม่ต้องแก้ เราขอครั้งละ 100' },
  /* ---------- the messages ---------- */
  messages: { about: 'การแจ้งที่ได้รับจริง', we: 'จ่าย คืน และรายการบัญชี ครบ', is: (v) => v.join(', ') || 'ไม่มี', same: (v) => ['charge.succeeded', 'payment_link.paid', 'refund.succeeded', 'transaction.created'].every((x) => v.includes(x)), todo: () => 'ตรวจว่าเลือกครบทุกแบบในหน้า Webhook Settings แล้วหรือยัง' },
  messages_read: { about: 'ลายเซ็นของการแจ้ง', we: 'ตรงกับ HMAC Key', is: yes('ตรงทุกฉบับ', 'มีฉบับที่ไม่ผ่าน หรือไม่ได้รับ'), same: (v) => v === true, money: (v) => v !== true, todo: () => 'ถ้าวาง HMAC Key ถูกแล้วยังไม่ผ่าน การยืนยันการจองจะช้าลง ให้ฟรายเดย์ดู' },
  messages_wait: { about: 'การแจ้งมาถึงช้าสุดหลังเกิดเรื่อง', we: 'ไม่รู้', is: (v) => (v === null ? 'ไม่ได้รับ' : secs(v)), same: () => null, todo: () => 'ไม่ต้องแก้ เราถามเองด้วย' },
  messages_times: { about: 'เราตอบว่ารับไม่ได้ Beam ส่งใหม่เมื่อไร', we: 'ส่งใหม่เอง ห่างขึ้นเรื่อยๆ', is: (v) => (v.length ? v.map(secs).join(', ') : 'ยังไม่ส่งใหม่ในเวลาที่รอ'), same: (v) => v.length > 0, todo: () => 'ถ้าไม่ส่งใหม่ เรายังรู้จากการถามเอง' },
  messages_from: { about: 'การแจ้งมาจากที่อยู่ไหน', we: 'ไม่รู้', is: (v) => v.join(', ') || 'ไม่รู้', same: () => null, todo: () => 'เก็บไว้ถาม Beam ว่าเป็นชุดที่อยู่ถาวรไหม' },
};
const NEVER = { close_never: 'สั่งปิดลิงก์แล้วไม่ปิดภายใน 1 นาที', expired_never: 'ลิงก์ไม่หมดอายุภายใน 3 นาทีหลังถึงเวลา', payment_not_in_list: 'เงินที่เข้าไม่ขึ้นในรายการบัญชีภายใน 2 นาที', refund_not_in_list: 'เงินที่คืนไม่ขึ้นในรายการบัญชีภายใน 2 นาที', messages_never: 'รอการแจ้งแล้วไม่ครบ' };
/** what cannot be tried from here at all */
export const ASK_BEAM = ['ลูกค้าโต้แย้งรายการกับธนาคาร (chargeback): มีการแจ้งไหม และเลขรายการเป็นเลขของเงินก้อนเดิมหรือเลขใหม่ (ที่เราเดา: ไม่มีการแจ้ง และใช้เลขเดิม)', 'ยอดคงเหลือใน Beam ไม่พอคืนเงิน: ตอบรหัสอะไร และดูยอดผ่าน API ได้ไหม',
  'คืนเงินบัตรบางส่วนหลังวันที่จ่าย และคืนหลังจ่ายเกิน 60 วัน', 'การแจ้งส่งใหม่ 10 ครั้งกินเวลารวมเท่าไร', 'กำหนดเวลาที่ลูกค้าได้เงินคืนจริง ทั้งบัตรและพร้อมเพย์', 'บัตรและพร้อมเพย์จากธนาคารจริง: ระบบทดลองใช้บัตรทดลองเท่านั้น'];

const row = (cells) => `| ${cells.map((c) => String(c).replaceAll('|', '/').replaceAll('\n', ' ')).join(' | ')} |`, table = (head, rows) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');
/** → [{ about, we, is, how: 'same' | 'differs' | 'money' | 'learned', todo }] */
export function compare(found) {
  const out = [];
  for (const [name, f] of Object.entries(FINDINGS)) {
    if (!Object.hasOwn(found, name)) continue; const v = found[name], same = f.same(v, found), how = same ? 'same' : same === null ? 'learned' : f.money?.(v) ? 'money' : 'differs';
    out.push({ name, guess: f.guess ?? null, about: f.about, we: f.we, is: f.is(v, found), how, todo: how === 'same' ? 'ไม่ต้องแก้' : f.todo(v, found) });
  }
  for (const [name, about] of Object.entries(NEVER)) if (found[name]) out.push({ name, guess: null, about, we: 'ไม่เกิด', is: 'เกิด', how: 'money', todo: 'ให้ฟรายเดย์ดูก่อนเปิดรับเงินจริง' });
  for (const x of found.unread ?? []) out.push({ name: 'unread', guess: null, about: `ตัวเชื่อมอ่านคำตอบของ Beam ไม่ออก (${x})`, we: 'อ่านออก', is: 'อ่านไม่ออก', how: 'money', todo: 'แก้ server/pay/beam.js ก่อนเปิดรับเงินจริง' });
  return out;
}
/** nothing of these may be in a report. secrets: the keys themselves */
export function leaks(text, secrets = []) {
  if (secrets.some((s) => s && text.includes(s))) return 'a key'; if (/\S@\S+\.\S/.test(text)) return 'an address'; if (/(?:\d[ -]?){12,}/.test(text)) return 'a long number';
  if (/(?:\+66|\b0)[ -]?[689]\d[ -]?\d{3}[ -]?\d{4}\b/.test(text)) return 'a phone number'; if (/https?:\/\//.test(text)) return 'an address of a page'; return null;
}
export function report({ found, cases, mode, at, secrets }) {
  const all = compare(found), of = (h) => all.filter((x) => x.how === h), rows = (l) => table(['เรื่อง', 'ที่เราเดา', 'ที่ Beam ตอบจริง', 'ต้องแก้อะไร'], l.map((x) => [x.guess ? `${x.about} (ข้อเดาที่ ${x.guess})` : x.about, x.we, x.is, x.todo])), part = (title, l) => (l.length ? [`## ${title}`, '', rows(l), ''] : []);
  const name = { done: 'ลองแล้ว', skipped: 'ข้าม', failed: 'ไม่จบ', later: 'ยังไม่ถึงเวลา', todo: 'ยังไม่ได้ลอง' };
  const text = [`# ผลลองกับ Beam ${mode === 'mock' ? 'จำลอง (ซ้อมเท่านั้น ไม่ใช่คำตอบของ Beam จริง)' : 'ระบบทดลอง (Playground)'}`, '', `${at} · ลองแล้ว ${cases.filter((c) => c.status === 'done').length} จาก ${cases.length} กรณี · ไม่มีเงินจริง`, '',
    of('money').length ? `**ต่างจากที่เดาและกระทบเงิน ${of('money').length} เรื่อง** ดูตารางแรก` : 'ในกรณีที่ลองแล้ว ยังไม่พบเรื่องที่ต่างจากที่เดาแล้วกระทบเงิน', '',
    ...part('ต่างจากที่เดา และกระทบเงิน', of('money')), ...part('ต่างจากที่เดา แต่ไม่กระทบเงิน', of('differs')), ...part('เรื่องที่เพิ่งรู้', of('learned')), ...part('ตรงกับที่เดา', of('same')),
    '## กรณีที่ลอง', '', table(['กรณี', 'ผล'], cases.map((c) => [c.title, `${name[c.status]}${c.why ? ` (${c.why})` : ''}`])), '', '## ลองเองไม่ได้ ต้องถาม Beam', '', ...ASK_BEAM.map((x) => `- ${x}`), ''].join('\n');
  const bad = leaks(text, secrets); if (bad) throw new Error(`the report was not written: there is ${bad} in it`);
  return text;
}
