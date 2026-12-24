/* What the owner's payout form sends (partner-business.js) · saved: the account the shop has now, null when it has none */
export const digits = (s) => String(s || '').replace(/[\s-]/g, '');

/** PromptPay needs no bank account; one the shop gave before stays on the page as the backup, to change or to clear,
    whichever way it was paid until now */
export const hasBackup = (saved) => !!saved?.bankAccountNo;

export const payoutBody = (v, saved) => {
  const bank = v.payoutMethod === 'bank', keep = bank || hasBackup(saved);   // typed and not saved, then PromptPay chosen: not shown, not sent
  return { payoutMethod: v.payoutMethod, promptpayId: bank ? '' : digits(v.promptpayId), bankCode: (keep && v.bankCode) || null,
    bankAccountNo: keep ? digits(v.bankAccountNo) : '', accountName: v.accountName.trim() };
};
