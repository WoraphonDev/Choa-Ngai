/* When a traveller has the booking fee back, in the one place it is written (KickRent spec 3.2, C-1337): said before they pay, in the question before they
   cancel, in the emails about a refund and in the help page's answer ({refund.time}, faqs.js), so they never differ. Counted from when it is sent back, in the banks' working days.
   How long PromptPay takes is not known yet, so no number of days is promised: put it here when it is. */
export const REFUND_TIME = {
  th: 'เงินคืนเข้าช่องทางที่จ่าย บัตร: คืนก่อน 20:00 น. ของวันที่จ่าย ได้เงินใน 1–3 วันทำการ หลังจากนั้น 30–45 วันทำการ · พร้อมเพย์: แล้วแต่ธนาคาร',
  zh: '退款按原支付方式退回。银行卡：在付款当天 20:00 前退款，1–3 个工作日到账；之后为 30–45 个工作日。PromptPay：视银行而定',
  en: 'Refunds go back the way you paid. Card: 1–3 working days if refunded before 20:00 on the day you paid, 30–45 working days after that. PromptPay: it depends on the bank',
};
/** the difference of new dates, which goes to the card alone and is a part of what was paid (3.3): not promised any sooner on the day they paid, as the provider has not said that it is */
export const PART_REFUND_TIME = {
  th: 'เงินเข้าบัตรใน 30–45 วันทำการ แล้วแต่ธนาคาร',
  zh: '款项将在 30–45 个工作日内退回银行卡，视银行而定',
  en: 'It reaches your card in 30–45 working days, depending on your bank',
};
/** what our team transfers to a bank account, as the provider can no longer send it back (3.15, 0148) */
export const HAND_REFUND_TIME = {
  th: 'ปกติทีมงานโอนภายใน 5 วันทำการหลังคุณใส่บัญชี ได้เงินครบทุกบาท เราออกค่าโอน บัญชีต่างประเทศ ธนาคารปลายทางอาจหักค่ารับโอนเอง',
  zh: '通常在您填写账户后 5 个工作日内由我们的团队转账。我们承担转账费，您将收到全额；境外账户的收款银行可能自行收取入账费',
  en: 'Our team usually transfers it within 5 working days after you add your account. You get the full amount and we pay the transfer fee. A bank abroad may charge its own fee to receive it',
};
