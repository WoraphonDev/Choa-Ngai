/* The words of the back office's history (หลังบ้าน › ประวัติการแก้ไข, ภาพรวม, a shop's page): what each action, field, value and place it was done
   from is called in Thai. What the code writes into sys.audit_log is in English names; a new one needs its word here.
   audit-words.test.js reads every place in server/ and deploy/ that writes there, and the API tests look at what they really wrote
   (server/test/hold-world.js): either fails on a name with no word. Free of the page, so both can load it. */
import { exactBaht } from '../../data/baht.js';
import { BRAND } from '../../data/brand.js';
import { CHOICES, choiceName } from '../../data/choices.js';

export const ACTION = {
  'shop.contact_text_told': 'แจ้งร้านให้แก้ข้อความ', 'shop.signal_talk': 'คุยกับร้านเรื่องสัญญาณ', 'shop.signal_warn': 'เตือนร้าน', 'shop.badge_given': 'ให้ป้ายร้านแนะนำ', 'shop.badge_warned': 'เตือนเรื่องป้าย', 'shop.badge_cleared': 'ล้างคำเตือนเรื่องป้าย', 'shop.badge_ended': 'ถอดป้ายตามเกณฑ์', 'shop.badge_removed': 'ทีมงานถอดป้าย', 'shop.badge_allowed': 'ยกเลิกการถอดป้าย', 'booking.return_for_shop': 'กดคืนรถแทนร้าน', 'shop.suspend': 'ระงับร้าน', 'shop.reinstate': 'เปิดร้านอีกครั้ง', 'review.hide': 'ซ่อนรีวิว', 'review.show': 'แสดงรีวิวอีกครั้ง',
  'question.hide': 'ซ่อนคำถาม', 'question.show': 'แสดงคำถามอีกครั้ง', 'application.contacted': 'ติดต่อผู้สมัครแล้ว', 'application.approved': 'อนุมัติใบสมัคร',
  'application.rejected': 'ไม่อนุมัติใบสมัคร', 'application.new': 'ย้อนใบสมัครเป็นใหม่', 'application.archive': 'เอาใบสมัครออก (สแปม)',
  'shop.create': 'สร้างร้านจากใบสมัคร', 'shop.open': 'เปิดร้านใหม่', 'shop.return': 'ส่งร้านกลับให้แก้', 'shop.archive': 'ยกเลิกร้านที่ยังไม่เปิด',
  'shop.profile': 'ร้านแก้ข้อมูลร้าน', 'shop.request_open': 'ร้านส่งให้ทีมตรวจ', 'fleet.add': 'ร้านเพิ่มรุ่นรถ', 'fleet.remove': 'ร้านเอารุ่นรถออก', 'fleet.update': 'ร้านแก้รุ่นรถและราคา',
  'shop.details': 'ร้านแก้เบอร์ เวลา หรือมัดจำ', 'shop.change_request': 'ร้านขอแก้ชื่อหรือที่ตั้ง', 'shop.change_withdraw': 'ร้านยกเลิกคำขอแก้ข้อมูล',
  'shop.change_approve': 'อนุมัติการแก้ข้อมูลร้าน', 'shop.change_reject': 'ไม่อนุมัติการแก้ข้อมูลร้าน', 'photo.add': 'ร้านเพิ่มรูป', 'photo.remove': 'ร้านลบรูป',
  'photo.order': 'ร้านเรียงรูปใหม่', 'photo.hide': 'ซ่อนรูปร้าน',
  'application.document.view': 'เปิดดูเอกสารผู้สมัคร', 'booking.overbooking_escalated': 'จองซ้อนเกินเวลา แจ้งลูกค้าแล้ว',
  'booking.overbooking': 'ร้านจัดการจองซ้อน', 'booking.move': 'ลูกค้าย้ายการจองไปร้านอื่น', 'pms.connect': 'ร้านเชื่อมต่อ PMS', 'pms.disconnect': 'ร้านเลิกเชื่อมต่อ PMS', 'application.document.add': 'ผู้สมัครส่งเอกสาร', 'application.document.remove': 'ผู้สมัครเอาเอกสารออก',
  'booking.cancel': 'ยกเลิกการจอง', 'booking.change_dates': 'เปลี่ยนวันเช่า', 'booking.picked_up': 'ส่งมอบรถ', 'booking.returned': 'รับรถคืน',
  'booking.extension_accepted': 'ยืนยันเช่าต่อ', 'booking.extension_declined': 'ไม่รับเช่าต่อ', 'booking.extension_sold_out': 'กดยืนยันเช่าต่อแต่รถไม่พอ',
  'booking.no_show': 'ลูกค้าไม่มารับรถ', 'booking.paid_late': 'เงินเข้าหลังเวลารับรถ ต้องคืนเงิน', 'booking.note': 'บันทึกในการจอง', 'booking.chat_view': 'เปิดดูแชตการจอง',
  'inventory.update': 'แก้วันว่างหรือราคารายวัน', 'inventory.bulk': 'แก้วันว่างหลายวัน', 'long_stay.update': 'แก้ราคาเช่ายาว', 'bike.create': 'เพิ่มรถ',
  'pms.update': 'แก้การเชื่อมต่อ PMS', 'pms.launch_close': 'ตัดการเชื่อมต่อ PMS ทุกร้าน (ก่อนเปิดใช้จริง)', 'pms.launch_close_undo': 'ย้อนการตัดการเชื่อมต่อ PMS', 'package.create': 'สร้างแพ็กเกจ', 'package.update': 'แก้แพ็กเกจ', 'package.publish': 'เปิดแพ็กเกจ',
  'package.paused': 'พักแพ็กเกจ', 'package.withdrawn': 'ถอนแพ็กเกจ', 'tour.create': 'สร้างทริป', 'tour.update': 'แก้ทริป', 'tour.publish': 'ส่งทริปให้ตรวจ',
  'tour.published': 'เปิดทริป', 'tour.paused': 'พักทริป', 'tour.withdrawn': 'ถอนทริป', 'tour.departure_open': 'เปิดรอบทริป', 'tour.departure_close': 'ปิดรอบทริป',
  'tour_booking.cancel': 'ยกเลิกการจองทริป', 'tour_booking.attended': 'ลูกค้ามาร่วมทริป',
  'shop.hours': 'ร้านแก้เวลาเปิดปิด', 'shop.language': 'ร้านเปลี่ยนภาษา', 'shop.auto_reply': 'ร้านตั้งข้อความตอบอัตโนมัติ', 'shop.cancel_policy': 'ร้านแก้นโยบายยกเลิก',
  'shop.addon': 'ร้านแก้ของเสริม', 'shop.closure_add': 'ร้านเพิ่มวันหยุด', 'shop.note': 'บันทึกการติดต่อร้าน', 'shop.promote': 'ตั้งเป็นร้านแนะนำ',
  'shop.team_invite': 'ร้านชวนคนเข้าทีม', 'shop.team_invite_revoke': 'ร้านยกเลิกคำชวน', 'shop.team_join': 'เข้าร่วมทีมร้าน', 'shop.team_remove': 'ร้านเอาคนออกจากทีม',
  'shop.team_role': 'ร้านเปลี่ยนบทบาทในทีม', 'shop.commission': 'เปลี่ยนค่าคอม', 'shop.commission_launch': 'ปรับค่าคอมทุกร้านเป็น 0% (วันเปิดใช้จริง)', 'shop.commission_launch_undo': 'ย้อนการปรับค่าคอมวันเปิดใช้จริง', 'shop.commission_deal': 'ตั้งค่าคอมโปร', 'shop.commission_deal_cancel': 'ยกเลิกค่าคอมโปร',
  'shop.closing': 'หยุดรับจองเพื่อปิดร้าน', 'shop.closing_cancel': 'ยกเลิกการปิดร้าน', 'shop.close': 'ปิดร้านถาวร', 'shop.reopen': 'เปิดร้านที่ปิดแล้ว',
  'complaint.open': 'เปิดเรื่องร้องเรียน', 'complaint.update': 'แก้เรื่องร้องเรียน', 'complaint.close': 'ปิดเรื่องร้องเรียน', 'complaint.reopen': 'เปิดเรื่องร้องเรียนอีกครั้ง',
  'shop.sign_in_reset': 'ล้างวิธีเข้าเว็บร้าน', 'customer.block': 'บล็อกลูกค้า', 'customer.unblock': 'เลิกบล็อกลูกค้า', 'review.reply': 'ร้านตอบรีวิว', 'review.reply_removed': 'ร้านลบคำตอบรีวิว',
  'question.answer': 'ร้านตอบคำถาม', 'question.answer_removed': 'ร้านลบคำตอบ', 'tip.create': 'ร้านเขียนเคล็ดลับ', 'tip.publish': 'เปิดเคล็ดลับ',
  'tip.unpublish': 'ซ่อนเคล็ดลับ', 'tip.withdraw': 'ร้านถอนเคล็ดลับ', 'application.needs_fix': 'ส่งใบสมัครกลับให้แก้',
  'catalog.create': 'เพิ่มในรายการกลาง', 'catalog.update': 'แก้รายการกลาง', 'catalog.archive': 'เอาออกจากรายการกลาง', 'catalog.restore': 'คืนในรายการกลาง', 'catalog.photo': 'เปลี่ยนรูปปกจุดหมาย', 'catalog.photo_reset': 'กลับไปใช้รูปเริ่มต้นของจุดหมาย',
  'catalog.model_photo': 'เพิ่มหรือเปลี่ยนรูปรุ่นรถ', 'catalog.model_photo_remove': 'ลบรูปรุ่นรถ', 'catalog.model_photo_reset': 'กลับไปใช้รูปเริ่มต้นของรุ่นรถ',
  'setting.change': 'เปลี่ยนการตั้งค่า', 'staff.add': 'เพิ่มทีมงาน', 'staff.change': 'เปลี่ยนสิทธิ์ทีมงาน', 'staff.remove': 'เอาทีมงานออก', 'staff.owner_set': 'ตั้งเจ้าของ', 'staff.backup_code': 'เข้าด้วยรหัสสำรอง', 'staff.backup_codes_made': 'สร้างรหัสสำรองชุดใหม่', 'payment.refund_approved': 'อนุมัติเงินออก', 'payment.decided': 'ตัดสินเงินที่รอคน', 'payment.link_left_open': 'ลิงก์จ่ายเงินที่เลิกใช้แล้วยังเปิดอยู่',
  'staff.passkey_remove': 'ลบพาสคีย์ทีมงาน', 'staff.two_factor_on': 'เปิดยืนยันสองขั้น', 'staff.two_factor_off': 'ปิดยืนยันสองขั้น', 'user.closed': 'ปิดบัญชีผู้ใช้',
  'business.approve': 'อนุมัติบัญชีรับเงิน', 'business.reject': 'ส่งบัญชีรับเงินกลับให้แก้', 'business.book.view': 'เปิดดูสมุดบัญชีร้าน', 'business.vat.view': 'เปิดดูใบ ภ.พ.20 ของร้าน',
  'business.identity.save': 'ร้านส่งข้อมูลผู้ประกอบการ', 'business.vat.save': 'ร้านส่งทะเบียน VAT', 'business.payout.save': 'ร้านส่งบัญชีรับเงิน', 'business.vat.end': 'ร้านแจ้งว่าไม่ได้จด VAT แล้ว',
  'business.vat.recheck': 'ทะเบียน VAT ต้องตรวจใหม่', 'business.payout.recheck': 'บัญชีรับเงินต้องตรวจใหม่',
  'business.identity.approve': 'อนุมัติผู้ประกอบการ', 'business.identity.reject': 'ส่งข้อมูลผู้ประกอบการกลับให้แก้', 'business.vat.approve': 'อนุมัติทะเบียน VAT', 'business.vat.reject': 'ส่งทะเบียน VAT กลับให้แก้',
  'invoice.issue': 'ออกใบแจ้งหนี้', 'invoice.record_payment': 'บันทึกรับชำระ', 'charge_draft.create': 'ร่างค่าธรรมเนียม', 'charge_draft.void': 'ยกเลิกร่างค่าธรรมเนียม',
  'ads.click_spike': 'คลิกโฆษณาพุ่งผิดปกติ', 'area_content.create': 'เขียนคู่มือจุดหมาย', 'area_content.update': 'แก้คู่มือจุดหมาย', 'area_content.draft': 'เก็บคู่มือจุดหมายเป็นร่าง', 'area_content.reviewed': 'ตรวจคู่มือจุดหมายแล้ว', 'area_content.published': 'เผยแพร่คู่มือจุดหมาย',
  'bike.update': 'แก้ข้อมูลรถ', 'bike.archive': 'เอารถออก', 'walk_in.add': 'จดเช่าหน้าร้าน', 'walk_in.dates': 'แก้วันเช่าหน้าร้าน', 'walk_in.out': 'ส่งรถเช่าหน้าร้าน', 'walk_in.extend': 'เช่าต่อหน้าร้าน', 'walk_in.return': 'รับคืนรถเช่าหน้าร้าน', 'walk_in.cancel': 'ยกเลิกเช่าหน้าร้าน', 'booking.cannot_supply': 'ร้านแจ้งว่าจัดรถให้ไม่ได้', 'booking.undo_no_show': 'แก้กลับจากไม่มารับรถ', 'booking.limit_hit': 'จองค้างถึงขีดจำกัด',
  'booking.fee_refund_recorded': 'บันทึกคืนค่าจอง', 'booking.holds_rollback': 'ยกเลิกการกันรถที่ค้าง (ถอยรุ่น)', 'booking_money.create': 'สร้างรายการเงินของการจอง', 'booking_money.reconcile': 'ตรวจรายการเงินกับผู้ให้บริการ', 'booking_money.approve': 'อนุมัติรายการเงินของการจอง', 'booking_money.send': 'ส่งรายการเงินไปผู้ให้บริการ', 'booking_money.result': 'ผลรายการเงินจากผู้ให้บริการ',
  'choice.create': 'เพิ่มตัวเลือก', 'choice.update': 'แก้ตัวเลือก', 'choice.order': 'เรียงตัวเลือกใหม่', 'choice.archive': 'เอาตัวเลือกออก', 'choice.restore': 'คืนตัวเลือก',
  'faq.create': 'เพิ่มคำถามที่พบบ่อย', 'faq.update': 'แก้คำถามที่พบบ่อย', 'faq.publish': 'เผยแพร่คำถามที่พบบ่อย', 'faq.unpublish': 'เลิกเผยแพร่คำถามที่พบบ่อย', 'faq.order': 'เรียงคำถามที่พบบ่อยใหม่', 'faq.archive': 'เอาคำถามที่พบบ่อยออก', 'faq.restore': 'คืนคำถามที่พบบ่อย',
  'package.unpublish': 'เอาแพ็กเกจลงจากเว็บ', 'package.reject': 'ไม่อนุมัติแพ็กเกจ', 'package.pending': 'ส่งแพ็กเกจให้ตรวจ', 'package.published': 'เปิดขายแพ็กเกจ', 'pms.map_unit': 'จับคู่รุ่นรถกับ PMS',
  'reply.create': 'เพิ่มคำตอบสำเร็จรูป', 'reply.update': 'แก้คำตอบสำเร็จรูป', 'reply.order': 'เรียงคำตอบสำเร็จรูปใหม่', 'reply.archive': 'ลบคำตอบสำเร็จรูป',
  'shop.addon_add': 'ร้านเพิ่มบริการเสริม', 'shop.addon_remove': 'ร้านเอาบริการเสริมออก', 'shop.closure_remove': 'ร้านลบวันหยุด', 'shop.notify_prefs': 'เปลี่ยนการแจ้งเตือนของตัวเอง',
  'shop.rules': 'ร้านแก้กฎและแพ็กเกจ', 'shop.services': 'ร้านแก้บริการ', 'shop.team_decline': 'ไม่รับคำเชิญเข้าทีม',
  'sponsor.create': 'เพิ่มผู้สนับสนุน', 'sponsor.update': 'แก้ผู้สนับสนุน', 'sponsor.logo': 'เปลี่ยนโลโก้ผู้สนับสนุน', 'sponsor.logo_remove': 'ลบโลโก้ผู้สนับสนุน', 'sponsor.image': 'เปลี่ยนภาพโฆษณา', 'sponsor.image_remove': 'ลบภาพโฆษณา',
  'sponsor.pause': 'พักการแสดงผู้สนับสนุน', 'sponsor.resume': 'แสดงผู้สนับสนุนต่อ', 'sponsor.archive': 'เอาผู้สนับสนุนออก', 'sponsor.restore': 'คืนผู้สนับสนุน',
  'staff.passkey_add': 'เพิ่ม passkey ทีมงาน', 'tax_invoice.fix': 'ร้านขอให้แก้ข้อมูลใบกำกับภาษี', 'tax_invoice.issue': 'ร้านออกใบกำกับภาษี', 'tip.reject': 'ไม่อนุมัติเคล็ดลับ',
  'tour.unpublish': 'เอาทริปลงจากเว็บ', 'tour.reject': 'ไม่อนุมัติทริป', 'tour.pending': 'ส่งทริปให้ตรวจ', 'tour.photo_add': 'เพิ่มรูปทริป', 'tour.photo_remove': 'ลบรูปทริป', 'tour_booking.no_show': 'ลูกค้าไม่มาร่วมทริป',
  'staff.setup_made': 'สร้างรหัสตั้งค่าทีมงาน', 'staff.setup_reset': 'ล้างวิธีเข้าทีมงาน', 'staff.setup_used': 'ใช้รหัสตั้งค่า', 'staff.setup_failed': 'ใส่รหัสตั้งค่าผิดครบ',
  'payment.refund_not_planned': 'ยังวางการคืนเงินไม่ได้', 'payment.refund_not_received': 'หยุดคืนเงินที่ผู้ให้บริการไม่มี', 'payment.refund_reopened': 'เปิดเรื่องคืนเงินอีกครั้ง', 'payment.undecided': 'เงินเข้าแล้วแต่ยังตัดสินไม่ได้', 'payment.refund_mismatch': 'ผลการคืนไม่ตรงกับที่ส่ง', 'payment.refund_conflict': 'ผลการคืนที่จบแล้วเปลี่ยนไป', 'payment.refund_unknown': 'คืนเงินแล้วไม่รู้ผล', 'payment.refund_not_ours': 'มีการคืนเงินที่ไม่ได้มาจากระบบ', 'payment.disputed': 'ลูกค้าโต้แย้งรายการกับธนาคาร', 'payment.sending_paused': 'พักการส่งเงินคืน',
  'payment.review': 'เงินเข้าแล้วรอคนตรวจ', 'payment.refund_planned': 'จดว่าต้องคืนเงินเต็มจำนวน', 'payment.refund_split': 'พบว่าคืนไปแล้วบางส่วน แยกส่วนที่เหลือไว้รออนุมัติ', 'payment.link_refused': 'ผู้ให้บริการไม่รับคำขอสร้างลิงก์จ่ายเงิน', 'payment.doubtful': 'รายการจ่ายที่อ่านไม่ออก', 'payment.stuck': 'งานเงินทำซ้ำแล้วยังไม่สำเร็จ',
  'payment.message_unread': 'ผู้ให้บริการรับเงินแจ้งเรื่องที่อ่านไม่ออก', 'payment.message_differs': 'ผู้ให้บริการรับเงินแจ้งเรื่องเดิมไม่ตรงกัน',
  'payment.payout_account': 'ลูกค้าใส่บัญชีรับเงินคืน', 'payment.payout_opened': 'เปิดดูเลขบัญชีของลูกค้า', 'payment.transfer_approved': 'อนุมัติให้โอนคืนเอง', 'payment.transfer_done': 'บันทึกว่าโอนคืนแล้ว', 'payment.transfer_failed': 'บันทึกว่าโอนคืนไม่สำเร็จ', 'payment.slip_opened': 'เปิดดูสลิปโอนคืน', 'payment.refund_twice': 'ลูกค้าอาจได้เงินคืนสองทาง', 'payment.payout_entered': 'ใส่บัญชีรับเงินคืนแทนลูกค้า', 'payment.off_rule_over': 'คืนนอกกติกากลายเป็นการคืนเต็ม', 'payment.payout_not_sent': 'เปิดเลขบัญชีแล้วแต่ยังไม่ได้โอน', 'payment.answered_for': 'ตอบแทนคนที่เปิดเลขบัญชีไปโอน', 'payment.payout_refused': 'ไม่รับบัญชีที่ลูกค้าใส่', 'payment.refund_while_open': 'ผู้ให้บริการแจ้งว่าคืนแล้วระหว่างโอนเอง',
};
export const FIELD = {
  back: 'คืนไปแล้ว', left: 'เหลือที่ต้องคืน',
  quantity: 'จำนวนคัน', outWalkIn: 'ออกเช่าหน้าร้าน',
  owner: 'เจ้าของ', waiting: 'ค่าที่รอมีผล', alone: 'อนุมัติคนเดียว', needs: 'ต้องอนุมัติเพราะ', what: 'ตัดสินว่า', at: 'เมื่อ', payments: 'เงินที่เข้าแต่ละก้อน', refunded: 'คืนไปแล้ว', disputes: 'รายการโต้แย้ง', seen: 'ผู้ให้บริการยืนยันแล้ว', payment: 'ยอดที่จ่ายเข้ามา', heard: 'รู้เมื่อ', returned: 'คืนเสร็จแล้ว', told: 'แจ้งทีมงานไปแล้ว',
  status: 'สถานะ', rate: 'อัตรา', reason: 'เหตุผล', startsOn: 'ตั้งแต่', endsOn: 'ถึง', closesOn: 'วันปิด', price: 'ราคา', units: 'จำนวนคัน',
  cancelFee: 'ค่ายกเลิก', who: 'ใครขอ', bookings: 'การจอง', cancelled: 'ยกเลิก', notified: 'แจ้งแล้ว', name: 'ชื่อ', phone: 'เบอร์', value: 'ค่า', returnAt: 'กำหนดคืน', days: 'จำนวนวัน',
  nameTh: 'ชื่อไทย', nameEn: 'ชื่ออังกฤษ', titleTh: 'หัวข้อไทย', titleEn: 'หัวข้ออังกฤษ', title: 'หัวข้อ', areaName: 'ย่าน', address: 'ที่อยู่', lat: 'ละติจูด', lng: 'ลองจิจูด', email: 'อีเมล', language: 'ภาษา',
  amount: 'ยอดเงิน', total: 'ยอดรวม', deposit: 'มัดจำ', depositPerBike: 'มัดจำต่อคัน', dueAt: 'กำหนดจ่าย', issuedOn: 'วันที่ออก', docNo: 'เลขเอกสาร', from: 'จาก', to: 'ถึง', pickAt: 'เวลารับ', openTime: 'เวลาเปิด', closeTime: 'เวลาปิด',
  role: 'บทบาท', model: 'รุ่นรถ', plate: 'ทะเบียน', kind: 'ชนิด', code: 'รหัส', note: 'บันทึก', remark: 'หมายเหตุ', services: 'บริการ', rules: 'กฎของร้าน', plans: 'แพ็กเกจราคา', week: 'เวลาแต่ละวัน', deals: 'ราคาเช่ายาว',
  risky: 'รายการเสี่ยง', hidden: 'ซ่อน', archived: 'เอาออก', active: 'เปิดใช้', on: 'เปิด', enabled: 'เปิดใช้', channel: 'ช่องทาง', event: 'เรื่อง', source: 'ที่มา', refNo: 'เลขการจอง', bookingRef: 'เลขการจอง', ref: 'เลขอ้างอิง',
  cannotSupply: 'จัดรถให้ไม่ได้', pmsStatus: 'สถานะ PMS', reviewNote: 'เหตุผลที่ส่งกลับ', decision: 'ผลการตรวจ', pinChecked: 'ตรวจ PIN', handover: 'บันทึกส่งมอบ', signInMethod: 'วิธีเข้าสู่ระบบ', twoFactor: 'ยืนยันสองขั้น', passkeys: 'จำนวน passkey',
  blocked: 'บล็อก', shops: 'จำนวนร้าน', settings: 'ค่าที่ตั้ง', width: 'กว้าง', height: 'สูง', photo: 'รูป', bid: 'ราคาต่อคลิก', dailyBudget: 'งบต่อวัน', minDays: 'จำนวนวันขั้นต่ำ', openRequested: 'ขอเปิดร้าน',
  accountName: 'ชื่อบัญชี', adTextEn: 'ข้อความโฆษณาอังกฤษ', adTextTh: 'ข้อความโฆษณาไทย', adTitleEn: 'หัวข้อโฆษณาอังกฤษ', adTitleTh: 'หัวข้อโฆษณาไทย', ads: 'โฆษณา', agreed: 'ลูกค้ายินยอม', answer: 'คำตอบ', answerEn: 'คำตอบอังกฤษ',
  answerTh: 'คำตอบไทย', answerZh: 'คำตอบจีน', app: 'แอปยืนยันตัว', applicationId: 'ใบสมัคร', area: 'ย่านหรือสถานที่', asking: 'ขอเพิ่ม', assigneeId: 'ผู้รับเรื่อง', attempts: 'จำนวนครั้งที่ลอง', audiences: 'ใครเลือกได้',
  auto: 'ตอบอัตโนมัติ', balanceAfter: 'ยอดค้างหลังรับ', bankAccountNo: 'เลขบัญชี', bankCode: 'ธนาคาร', base: 'อัตราปกติ', basePricePerDay: 'ราคาต่อวัน', baseUrl: 'ที่อยู่ระบบ PMS', bell: 'กระดิ่ง', bikeTypeId: 'ประเภทรถ',
  bikePapers: 'ภาษีหรือ พ.ร.บ. รถ', bikes: 'รถ', body: 'เนื้อหา', bookSha256: 'รหัสไฟล์สมุดบัญชี', booking: 'การจอง', bookingId: 'การจอง', bookingNew: 'การจองใหม่', bookingCancelled: 'การจองที่ยกเลิก', bookingDates: 'เปลี่ยนวัน',
  bookingAddons: 'เพิ่มบริการเสริม', bookingExtension: 'ขอเช่าต่อ', overbooking: 'จองซ้อน', taxInvoice: 'ใบกำกับภาษี', returnOverdue: 'เลยกำหนดคืน', tourBooked: 'จองทริป', tourCancelled: 'ยกเลิกทริป', message: 'ข้อความ', review: 'รีวิว',
  question: 'คำถาม', changeResult: 'ผลคำขอแก้ข้อมูล', teamNotice: 'ประกาศจากทีมงาน', branchCode: 'เลขสาขา', building: 'อาคาร', by: 'โดย', byteSize: 'ขนาดไฟล์', captionTh: 'คำบรรยายไทย', categoryCode: 'หมวด',
  centreNameEn: 'ชื่อจุดศูนย์กลางอังกฤษ', centreNameTh: 'ชื่อจุดศูนย์กลางไทย', changes: 'รายการที่เปลี่ยน', chargePer: 'คิดราคาต่อ', charges: 'ค่าใช้จ่ายตอนคืน', city: 'จุดหมาย', cityId: 'จุดหมาย', clicks: 'จำนวนคลิก', color: 'สี',
  commissionPreferredRate: 'ค่าคอมร้านแนะนำเดิม', commissionRate: 'ค่าคอม', complete: 'ครบ', connections: 'การเชื่อมต่อ', cost: 'ค่าใช้จ่าย', ctaEn: 'ข้อความปุ่มอังกฤษ', ctaTh: 'ข้อความปุ่มไทย', damage: 'ความเสียหาย', damageCharge: 'ค่าเสียหาย',
  day: 'วัน', depositAmount: 'มัดจำ', depositMethod: 'วิธีวางมัดจำ', depositReturned: 'มัดจำที่คืน', descriptionEn: 'คำอธิบายอังกฤษ', descriptionTh: 'คำอธิบายไทย', detail: 'รายละเอียด', detailEn: 'รายละเอียดอังกฤษ', detailTh: 'รายละเอียดไทย',
  discountPct: 'ส่วนลด (%)', discounts: 'ส่วนลด', district: 'อำเภอ', docSha256: 'รหัสไฟล์เอกสาร', docs: 'เอกสารที่ตรวจ', documents: 'เอกสาร', draftId: 'ร่างยอดเรียกเก็บ', dueDays: 'ให้เวลาแก้ (วัน)', dueOn: 'กำหนดชำระ',
  engineCc: 'เครื่องยนต์ (ซีซี)', powerKw: 'กำลังเครื่อง (กิโลวัตต์)', entityType: 'ประเภทผู้ประกอบการ', facebook: 'Facebook', failing: 'เกณฑ์ที่ไม่ผ่าน', feeDays: 'ค่ายกเลิก (วัน)', fields: 'ช่องที่ต้องแก้', fleetLineId: 'รุ่นรถของร้าน', flex: 'ยืดหยุ่น', freeFromDays: 'ฟรีเมื่อเช่าตั้งแต่ (วัน)',
  freeLeft: 'วันฟรีที่เหลือ', fuel: 'น้ำมัน', fuelCharge: 'ค่าน้ำมัน', fuelPolicy: 'กฎน้ำมัน', fuelPricePerQuarter: 'ค่าน้ำมันต่อ 1/4 ถัง', full: 'ประกันเต็ม', gear: 'เกียร์', groupCode: 'หมวด', guest: 'ลูกค้า',
  hours: 'ชั่วโมง', houseNo: 'บ้านเลขที่', how: 'วิธี', icon: 'ไอคอน', id: 'เลขอ้างอิง', ids: 'ลำดับใหม่', image: 'รูป', imageKey: 'ไฟล์ภาพ', instagram: 'Instagram',
  insuranceExpiresOn: 'พ.ร.บ. หมดอายุ', invoiceId: 'ใบแจ้งหนี้', isActive: 'เปิดใช้', isIsland: 'เป็นเกาะ', isOnSale: 'เปิดขาย', isPopularFilter: 'ตัวกรองยอดนิยม', items: 'สิ่งที่ต้องแก้', key: 'ช่อง', keywords: 'คำที่ใช้จับ',
  km: 'เลขไมล์ (กม.)', kmPerDay: 'ระยะทางต่อวัน (กม.)', languages: 'ภาษาที่พูดได้', lastError: 'ข้อผิดพลาดล่าสุด', lateCharge: 'ค่าคืนช้า', lateFeePerHour: 'ค่าคืนช้าต่อชั่วโมง', lateFullDayHours: 'ช้าเกินกี่ชั่วโมงคิด 1 วัน', lateGraceMinutes: 'ผ่อนผันคืนช้า (นาที)', leftPlus: 'ออกจากพลัส',
  legalName: 'ชื่อตามทะเบียน', line: 'LINE', lines: 'รุ่นรถ', list: 'รายการ', logoKey: 'ไฟล์โลโก้', marks: 'รอยเดิม', max: 'สูงสุด', mayLeaveProvince: 'ออกนอกจังหวัดได้', mime: 'ชนิดไฟล์',
  minAge: 'อายุขั้นต่ำ', minAgeBigBike: 'อายุขั้นต่ำบิ๊กไบค์', minRentalDays: 'เช่าขั้นต่ำ (วัน)', minutes: 'นาที', missing: 'ที่ยังขาด', mode: 'โหมด', modelName: 'ชื่อรุ่น', modelYear: 'ปีรถ', models: 'รุ่นรถ',
  month: 'เดือน', moo: 'หมู่', movedTo: 'ย้ายไปการจอง', n: 'จำนวน', nameZh: 'ชื่อจีน', nonref: 'ไม่คืนเงิน', nonrefPct: 'ส่วนลดแบบไม่คืนเงิน (%)', noteEn: 'บันทึกอังกฤษ', noteTh: 'บันทึกไทย',
  number: 'เลขเอกสาร', odometer: 'เลขไมล์', odometerKm: 'เลขไมล์ (กม.)', offerEn: 'ข้อเสนออังกฤษ', offerTh: 'ข้อเสนอไทย', open: 'เปิด', operationId: 'รายการเงิน', outFuel: 'น้ำมันตอนส่งมอบ', outRef: 'การจองที่รถออกอยู่',
  outbox: 'งานที่รอส่ง', outcome: 'ผล', owners: 'จำนวนเจ้าของที่แจ้ง', paid: 'จ่ายแล้ว', paidOn: 'วันที่รับเงิน', paused: 'พักการแสดง', payMethods: 'วิธีรับเงิน', payoutMethod: 'ช่องทางรับเงิน', photos: 'รูป',
  picture: 'เปิดดูรูป', placements: 'ที่แสดงโฆษณา', plateNo: 'ทะเบียน', plateProvince: 'จังหวัดของทะเบียน', plus: 'พลัส', policy: 'แบบการยกเลิก', postcode: 'รหัสไปรษณีย์', preferred: 'ร้านแนะนำแบบเดิม', pricePerDay: 'ราคาต่อวัน',
  priceSource: 'ที่มาของราคา', promoCode: 'โค้ดส่วนลด', promoOn: 'โปรเปิดอยู่', promoSince: 'เริ่มโปร', promptpayId: 'พร้อมเพย์', province: 'จังหวัด', questionEn: 'คำถามอังกฤษ', questionTh: 'คำถามไทย', questionZh: 'คำถามจีน',
  providerId: 'เลขอ้างอิงผู้ให้บริการ', reversed: 'ถูกตีกลับ', reasonCode: 'เหตุผล', reasons: 'เหตุผล', registeredAddress: 'ที่อยู่ตามทะเบียน', registeredOn: 'วันที่จดทะเบียน', removed: 'เอาออก', rentalDays: 'จำนวนวันเช่า', replaced: 'ไฟล์เดิมที่แทน', reply: 'คำตอบ', road: 'ถนน',
  rowVersion: 'รุ่นของข้อมูล', scope: 'ขอบเขต', seats: 'ที่นั่ง', section: 'หัวข้อ', setArchivedAt: 'เวลาเอาออก', setEndsOn: 'วันสิ้นสุดที่ตั้ง', sha256: 'รหัสไฟล์', shop: 'ร้าน', shopAskedNoFee: 'ร้านขอไม่คิดค่ายกเลิก',
  showsWhen: 'แสดงเมื่อ', slot: 'รถคันที่', slug: 'ชื่อในลิงก์', soi: 'ซอย', sortOrder: 'ลำดับ', staffNote: 'ข้อความจากทีมงาน', statusNote: 'หมายเหตุสถานะ', stopSell: 'ปิดการขาย', subdistrict: 'ตำบล',
  subtotal: 'ยอดก่อน VAT', taglineEn: 'คำอธิบายสั้นอังกฤษ', taglineTh: 'คำอธิบายสั้นไทย', tankLitres: 'ความจุถัง (ลิตร)', taxExpiresOn: 'ภาษีรถหมดอายุ', taxId: 'เลขประจำตัวผู้เสียภาษี', tier: 'ระดับ', tiktok: 'TikTok', totalAmount: 'ยอดรวม',
  unitsTotal: 'จำนวนคัน', until: 'จนถึง', url: 'ลิงก์', vat: 'VAT', vatRegistered: 'จด VAT', waiveReason: 'เหตุผลที่ยกเว้น', waived: 'ยกเว้น', was: 'สถานะเดิม', weekday: 'วันในสัปดาห์',
  bodySha256: 'แฮชของเนื้อหา', resourceStatus: 'สถานะที่แจ้ง', referenceId: 'เลขอ้างอิงของเรา', sourceId: 'เลขลิงก์', why: 'เพราะ', said: 'สถานะที่แจ้ง', refund: 'เลขการคืนเงิน', known: 'รู้จักเงินก้อนนี้',
  rows: 'รายการที่อ่านไม่ออก', owed: 'ยอดที่ต้องคืน', real: 'คืนเงินจริง', simulated: 'คืนเงินจำลอง', times: 'จำนวนครั้งที่พัก', before: 'รายการคืนก่อนหน้า',
  changed: 'เปลี่ยนจากบัญชีเดิม', enough: 'อนุมัติครบแล้ว', bankRef: 'เลขอ้างอิงธนาคาร', slip: 'แฮชของสลิป', approvedBy: 'ผู้อนุมัติ', bounced: 'เงินเด้งกลับหลังโอน', oldAccount: 'โอนเข้าบัญชีเดิมของลูกค้า', confirmed: 'สิ่งที่เปลี่ยนไปและยืนยันแล้ว', twice: 'ลูกค้าอาจได้เกิน', again: 'เปิดซ้ำจากคนอื่น', insteadOf: 'ตอบแทน', refusedWhy: 'ไม่รับเพราะ',
};
export const VALUE = {
  reading: 'กำลังดึงรายการ', matching: 'กำลังจับคู่รายการ', dispute_done: 'จบเรื่องโต้แย้ง', decided: 'ตัดสินแล้ว', done: 'เสร็จแล้ว', no_answer: 'ไม่ได้คำตอบ', check: 'ให้ถามผู้ให้บริการ', number: 'ใส่เลขการคืน', off_rule: 'คืนนอกกติกา', retry: 'ลองคืนใหม่', cannot: 'คืนผ่านผู้ให้บริการไม่ได้จริง', not_refunded: 'ยังไม่ได้คืน', never_came: 'ปิดเรื่องโดยไม่คืน เงินไม่เคยเข้า', dates_lower: 'คืนส่วนต่างเพราะเปลี่ยนวัน', after_review: 'เงินที่รอตรวจ', close: 'ปิดเรื่องโต้แย้งโดยไม่คืน', reopen: 'เปิดเรื่องโต้แย้งกลับ', refund_anyway: 'คืนต่อหลังลูกค้าโต้แย้ง', dispute: 'คืนต่อหลังลูกค้าโต้แย้ง',
  active: 'เปิดอยู่', suspended: 'ระงับ', pending: 'รอเปิด', closing: 'กำลังปิด', closed: 'ปิดแล้ว', confirmed: 'ยืนยันแล้ว', picked_up: 'รับรถแล้ว', booked: 'จดไว้', out: 'ส่งรถแล้ว',
  returned: 'คืนรถแล้ว', cancelled: 'ยกเลิก', no_show: 'ไม่มารับรถ', awaiting_payment: 'รอจ่ายเงิน', payment_expired: 'หมดเวลาจ่าย', new: 'ใหม่', contacted: 'ติดต่อแล้ว', approved: 'อนุมัติ',
  rejected: 'ไม่อนุมัติ', needs_fix: 'ส่งกลับให้แก้', open: 'เปิด', hidden: 'ซ่อน', published: 'เผยแพร่', shown: 'แสดง',
  paid: 'จ่ายแล้ว', sent: 'ส่งแล้ว', maintenance: 'ซ่อมบำรุง', draft: 'ร่าง', reviewed: 'ตรวจแล้ว', in_review: 'กำลังตรวจ', waiting_shop: 'รอร้านตอบ', waiting_customer: 'รอลูกค้าตอบ', answered: 'ตอบแล้ว', attended: 'มาแล้ว', accepted: 'ยืนยันแล้ว', declined: 'ไม่รับ',
  sold_out: 'รถไม่พอ', expired: 'หมดอายุ', waiting: 'รอคำตอบ', withdrawn: 'ถอนแล้ว', connected: 'เชื่อมต่อแล้ว', disconnected: 'เลิกเชื่อมต่อแล้ว', error: 'มีปัญหา', submitted: 'ส่งให้ตรวจ', paused: 'พักไว้',
  issued: 'ออกแล้ว', requested: 'ขอแล้ว', fix: 'ขอให้แก้', void: 'ยกเลิก', ready: 'พร้อมเช่า', repair: 'ซ่อมอยู่', succeeded: 'สำเร็จ', failed: 'ไม่สำเร็จ', processing: 'กำลังดำเนินการ',
  not_required: 'ไม่ต้องส่ง PMS', synced: 'ส่งเข้า PMS แล้ว', conflict: 'จองซ้อน', resolved: 'จัดการแล้ว', owner: 'เจ้าของ', manager: 'ผู้จัดการ', staff: 'พนักงาน', support: 'ซัพพอร์ต', admin: 'แอดมิน',
  guest: 'ลูกค้า', customer: 'ลูกค้า', shop: 'ร้าน', team: 'ทีมงาน', platform: 'ทีมงาน', system: 'ระบบ', shop_right: 'ร้านทำถูกต้อง', partial_refund: 'คืนเงินบางส่วน', full_refund: 'คืนเงินเต็มจำนวน',
  customer_pays: 'ลูกค้าจ่าย', replaced: 'หารถได้แล้ว', cancel: 'ยกเลิกการจอง', cannot_supply: 'ร้านจัดรถให้ไม่ได้', not_answered: 'ลูกค้าไม่เลือกก่อนเวลารับรถ', last_booking_over: 'การจองสุดท้ายจบแล้ว', not_recorded: 'ไม่ได้บันทึก', payment_received_after_pickup: 'เงินเข้าหลังเวลารับรถ', yesterday: 'เมื่อวาน',
  person: 'บุคคลธรรมดา', company: 'นิติบุคคล', promptpay: 'พร้อมเพย์', bank: 'ธนาคาร', cash: 'เงินสด', transfer: 'โอนเงิน', card: 'บัตร', wallet: 'วอลเล็ต', stripe: 'Stripe',
  passport: 'พาสปอร์ต', none: 'ไม่มี', refund: 'คืนเงิน', free: 'ยกเลิกฟรีจนถึงเวลารับรถ', flex24: 'ฟรีถึง 24 ชม.', mod48: 'ฟรีถึง 48 ชม.', strict7: 'ฟรีถึง 7 วัน', custom: 'ร้านกำหนดเอง', same: 'คืนเท่าที่รับ',
  full: 'คืนเต็มถัง', day: 'วัน', rental: 'การเช่า', base: 'ราคาปกติ', pct: 'ปรับเป็นเปอร์เซ็นต์', price: 'ราคา', manual: 'กำหนดเอง', semi: 'กึ่งอัตโนมัติ', auto: 'อัตโนมัติ',
  off: 'ไม่ขาย', model: 'ตามรุ่น', pms: 'PMS', chounngang: `ตั้งในเว็บ ${BRAND}`, mock: 'ระบบทดลอง', main: 'หลัก', gold: 'ทอง', partner: 'พาร์ทเนอร์', feed: 'ผลค้นหา',
  detail: 'หน้าร้าน', saved: 'ร้านที่บันทึก', payments_on: 'เปิดจ่ายออนไลน์', payments_off: 'ปิดจ่ายออนไลน์', file: 'ไฟล์', form: 'กรอกในเว็บ', passkey: 'passkey', totp: 'แอปยืนยันตัว', backup_code: 'รหัสสำรองของแอป', email: 'อีเมล',
  phone: 'เบอร์โทร', google: 'Google', line: 'LINE', dev: 'เครื่องทดลอง', other: 'อื่นๆ', city: 'ทั้งจุดหมาย', district: 'ย่าน', place: 'สถานที่', th: 'ไทย',
  en: 'อังกฤษ', zh: 'จีน', launch: 'ช่วงเปิดเว็บ', later: 'หลังช่วงเปิดเว็บ', id: 'บัตรประชาชน', business: 'เอกสารธุรกิจ', insurance: 'ประกัน', score: 'คะแนน', rentals: 'จำนวนการเช่า',
  cancels: 'การยกเลิก', returns: 'การคืนรถ', chat: 'การตอบแชต', documents: 'เอกสาร', identity: 'ผู้ประกอบการ', payout: 'บัญชีรับเงิน', vat: 'VAT', tax_id: 'เลขผู้เสียภาษี', name_th: 'ชื่อไทย',
  name_en: 'ชื่ออังกฤษ', area: 'ย่าน', address: 'ที่อยู่', description_th: 'คำอธิบายไทย', description_en: 'คำอธิบายอังกฤษ', service_note: 'หมายเหตุบริการ', photo_caption: 'คำบรรยายรูป', closure_reason: 'เหตุผลวันหยุด', addon_name: 'ชื่อบริการเสริม',
  addon_note: 'หมายเหตุบริการเสริม', review_reply: 'คำตอบรีวิว', question_answer: 'คำตอบคำถาม', area_tip: 'เคล็ดลับ', package_title: 'ชื่อแพ็กเกจ', trip_title: 'ชื่อทริป', trip_summary: 'รายละเอียดทริป', trip_itinerary: 'กำหนดการทริป', trip_includes: 'สิ่งที่รวมในทริป',
  trip_excludes: 'สิ่งที่ไม่รวมในทริป', trip_meeting: 'จุดนัดพบ', trip_pickup: 'พื้นที่รับ', trip_label: 'ชื่อรอบทริป', too_many_open_bookings: 'การจองค้างครบจำนวน', too_many_open_bikes: 'รถค้างครบจำนวน', too_late: 'เลยเวลาแล้ว', account_closed: 'บัญชีปิดแล้ว', too_many_open_bikes_at_shop: 'รถร้านเดียวกันครบจำนวน', too_many_expired_holds: 'กันรถแล้วไม่จ่ายหลายครั้ง',
  playground: 'ทดลอง', live: 'เงินจริง', creating: 'กำลังสร้าง', disabled: 'ปิดแล้ว', applied: 'ใช้กับการจองแล้ว', review: 'ต้องให้คนตรวจ', planned: 'รอส่งคืน', needs_approval: 'รออนุมัติ', sending: 'กำลังส่ง', unknown: 'ไม่รู้ผล',
  booking: 'การจอง', dates: 'เปลี่ยนวัน', part: 'วันที่ต่อ', late: 'เงินเข้าหลังหมดเวลา', duplicate: 'จ่ายซ้ำ', no_link: 'หาลิงก์จ่ายเงินไม่พบ', shop_closed: 'ร้านปิด', limits: 'การจองค้างครบจำนวน', change_over: 'การเปลี่ยนวันจบไปแล้ว', amount_mismatch: 'ยอดไม่ตรง', disputed: 'ลูกค้าโต้แย้งกับธนาคาร', another_refund: 'มีการคืนที่ไม่ได้มาจากระบบ',
  shape: 'รูปแบบไม่ตรง', new_kind: 'เรื่องชนิดใหม่', amount: 'ยอดเงิน', currency: 'สกุลเงิน', event: 'ชื่อเรื่อง', merchant: 'ร้านค้าของเรา', method: 'วิธีจ่าย', status: 'สถานะ', time: 'เวลา', type: 'ชนิด',
  SUCCEEDED: 'สำเร็จ', FAILED: 'ไม่สำเร็จ', PENDING: 'รอผล', PAID: 'จ่ายแล้ว', ACTIVE: 'เปิดอยู่', EXPIRED: 'หมดอายุ', DISABLED: 'ปิดแล้ว', VOIDED: 'ยกเลิก', REFUNDED: 'คืนเงินแล้ว',
  transferred: 'ทีมงานโอนคืนแล้ว', twice_done: 'จัดการเรื่องได้เงินสองทางแล้ว', off_rule_withdrawn: 'ถอนคำขอคืนนอกกติกา', account_changed: 'ลูกค้าเปลี่ยนบัญชีแล้ว', refunded: 'คืนเงินแล้วหรือกำลังคืน', not_received: 'ผู้ให้บริการไม่มีเงินก้อนนี้', account_refused: 'ทีมงานไม่รับบัญชีนี้แล้ว', slip_used: 'สลิปไฟล์นี้เคยใช้กับการโอนครั้งอื่นแล้ว', not_theirs: 'มีคนแจ้งว่าลูกค้าไม่ได้ใส่เอง', name_mismatch: 'ชื่อบัญชีไม่ตรงกับชื่อผู้จอง', said_failed: 'เคยบันทึกว่าโอนไม่สำเร็จ', approval_lapsed: 'คำอนุมัติเลิกนับแล้ว', not_sent: 'ยังไม่ได้โอน',
};
/** where it was done from (program_name) */
export const SOURCE = {
  'server:make-owner': 'คำสั่งบนเครื่องเซิร์ฟเวอร์',
  'api:admin': 'หลังบ้าน', 'api:partner': 'เว็บร้าน', 'api:customer': 'เว็บลูกค้า', 'api:me': 'บัญชีผู้ใช้', 'api:account': 'บัญชีผู้ใช้',
  'api:auth': 'เข้าสู่ระบบ', 'worker:pms': 'ระบบ PMS', 'worker:payments': 'ระบบ (รับชำระเงิน)', 'worker:shops': 'ระบบ (อัตโนมัติ)',
  'worker:reminders': 'ระบบ (อัตโนมัติ)', 'worker:badge': 'ระบบ (ป้ายร้านแนะนำ)', 'worker:cannot-supply': 'ระบบ (อัตโนมัติ)', 'deploy:launch-commission': 'สคริปต์ก่อนเปิดใช้จริง', 'deploy:launch-pms': 'สคริปต์ก่อนเปิดใช้จริง',
  'deploy/rollback-holds.sh': 'สคริปต์ถอยรุ่น', 'deploy/README.md': 'ทำตามคู่มือติดตั้ง', 'deploy/make-admin.sh': 'คำสั่งบนเครื่องเซิร์ฟเวอร์',
};

/* values the team names itself (หลังบ้าน › รายการตัวเลือก), and the sections of a guide */
const LIST = { reasonCode: ['cancel_reason', 'close_reason'], reason: ['cancel_reason', 'close_reason', 'reject_reason'], reasons: ['reject_reason'], items: ['reject_reason'], kind: ['case_kind'], outcome: ['case_outcome'], channel: ['contact_channel'], bankCode: ['bank'], docs: ['handover_doc'], groupCode: ['faq_group'], categoryCode: ['sponsor_category'] };
const SECTION = { intro: 'ภาพรวม', roads: 'ถนนและการขับขี่', documents: 'ใบขับขี่ หมวกกันน็อก และประกัน', fuel: 'น้ำมัน', seasons: 'ฤดูกาล', tips: 'เคล็ดลับ' };
/* what people typed, and names of things: shown as they are */
const TYPED = /^(name|title|body|question|answer|description|detail|note|remark|address|legal|caption|cta|offer|tagline|ad(Text|Title)|keywords?$|code$|slug$|icon$|model$|models$|area$|id$|ids$|promo)/;
/** a field that holds one of a set of names, so every value of it needs a word */
export const isTyped = (k) => TYPED.test(camel(k));
export const camel = (k) => String(k).replace(/[._]([a-z])/g, (_, c) => c.toUpperCase());

export const actionName = (a) => ACTION[a] || a;
export const fieldName = (k) => FIELD[camel(k)] || k;
/** the word for a value, or null when it is not one of ours */
export function valueName(v, key = '') {
  const k = camel(key);
  for (const list of LIST[k] || []) if ((CHOICES[list] || []).some((c) => c.code === v)) return choiceName(list, v);
  if (k === 'section') return SECTION[v] ?? null;
  return Object.hasOwn(VALUE, v) ? VALUE[v] : null;
}
/* what is kept in satang: shown as money. `refund` is the number of a refund as well, which is text */
const MONEY = new Set(['amount', 'total', 'totalAmount', 'subtotal', 'deposit', 'depositAmount', 'depositPerBike', 'depositReturned', 'basePricePerDay', 'pricePerDay', 'price', 'fee', 'cancelFee', 'cost', 'bid', 'dailyBudget', 'fuelCharge', 'lateCharge', 'damageCharge', 'fuelPricePerQuarter', 'lateFeePerHour', 'owed', 'real', 'simulated', 'twice', 'refund', 'refunded', 'paid', 'back', 'left', 'payment', 'returned', 'balanceAfter', 'vat']);
export const isMoney = (k) => MONEY.has(camel(k));
/** any value as the history shows it: words for ours, days and times, and an object field by field. at: { day(iso), time(iso) } */
export function valueText(v, key = '', at = { day: String, time: String }) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'ใช่' : 'ไม่';
  if (typeof v === 'number' && isMoney(key)) return exactBaht(v / 100);
  if (Array.isArray(v)) return v.length ? v.map((x) => valueText(x, key, at)).join(', ') : '—';
  if (typeof v === 'object') return Object.entries(v).map(([k, x]) => `${fieldName(k)}: ${valueText(x, k, at)}`).join(' · ') || '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return at.day(`${v}T12:00:00+07:00`);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v)) return `${at.day(v)} ${at.time(v)}`;
  return (typeof v === 'string' && !isTyped(key) && valueName(v, key)) || String(v);
}
/** what is in these rows of the history with no word here: { action, before, after, programName }[] → the names, for the tests */
export function unnamed(rows) {
  const out = new Set();
  const look = (v, key) => {
    if (Array.isArray(v)) v.forEach((x) => look(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (!Object.hasOwn(FIELD, camel(k)) && !/\./.test(k) && !/^\d+$/.test(k)) out.add(`field ${k}`); look(x, k); }
    else if (typeof v === 'string' && NAMES.has(camel(key)) && /^[a-z][a-z0-9_]*$/.test(v) && valueName(v, key) === null) out.add(`value ${key}=${v}`);
  };
  for (const r of rows) {
    if (!Object.hasOwn(ACTION, r.action)) out.add(`action ${r.action}`);
    if (r.programName && !Object.hasOwn(SOURCE, r.programName)) out.add(`source ${r.programName}`);
    look(r.before, ''); look(r.after, '');
  }
  return [...out].sort();
}
/* the fields that hold one of a set of names */
const NAMES = new Set(['status', 'was', 'role', 'who', 'how', 'by', 'source', 'channel', 'outcome', 'reasonCode', 'reasons', 'items', 'missing', 'failing', 'fields', 'signInMethod', 'pmsStatus', 'handover', 'deposit', 'depositMethod', 'fuelPolicy', 'policy',
  'payoutMethod', 'entityType', 'chargePer', 'scope', 'section', 'tier', 'placements', 'payMethods', 'language', 'languages', 'mode', 'priceSource', 'gear', 'docs', 'showsWhen', 'audiences', 'bankCode', 'groupCode', 'categoryCode', 'cancelledBy']);
