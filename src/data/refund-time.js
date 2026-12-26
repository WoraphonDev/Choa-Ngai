/* When a traveller has the booking fee back, in the one place it is written (KickRent spec 3.2, C-1337): said before they pay, in the question before they
   cancel, in the emails about a refund and in the help page's answer ({refund.time}, faqs.js), so they never differ. Counted from when it is sent back, in the banks' working days.
   How long PromptPay takes is not known yet, so no number of days is promised: put it here when it is. */
export const REFUND_TIME = {
  th: 'เงินคืนเข้าช่องทางที่จ่าย บัตร: คืนก่อน 20:00 น. ของวันที่จ่าย ได้เงินใน 1–3 วันทำการ หลังจากนั้น 30–45 วันทำการ · พร้อมเพย์: แล้วแต่ธนาคาร',
  zh: '退款按原支付方式退回。银行卡：在付款当天 20:00 前退款，1–3 个工作日到账；之后为 30–45 个工作日。PromptPay：视银行而定',
  en: 'Refunds go back the way you paid. Card: 1–3 working days if refunded before 20:00 on the day you paid, 30–45 working days after that. PromptPay: it depends on the bank',
};
