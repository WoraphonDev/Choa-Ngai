/* When a traveller has the booking fee back, in the one place it is written (KickRent spec 3.2, C-1337): said before they pay, in the question before they
   cancel, and in the email about a cancellation, so the three never differ. Counted from when it is sent back, in the banks' working days.
   How long PromptPay takes is not known yet, so no number of days is promised: put it here when it is. */
export const REFUND_TIME = {
  th: 'เงินคืนเข้าช่องทางที่จ่าย บัตร: คืนก่อน 20:00 น. ของวันที่จ่าย ได้เงินใน 1–3 วันทำการ หลังจากนั้น 30–45 วันทำการ · พร้อมเพย์: แล้วแต่ธนาคาร',
  en: 'Refunds go back the way you paid. Card: 1–3 working days if refunded before 20:00 on the day you paid, 30–45 working days after that. PromptPay: it depends on the bank',
};
