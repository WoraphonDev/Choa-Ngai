/* An amount of money as it is paid, given back or transferred, on every page and in every email: "฿30", and "฿30.50" when it is not whole baht.
   In baht. What comes in may be off by a hair (90.00000001): it is taken to the satang first. */
export const exactBaht = (n) => { const satang = Math.round((Number(n) || 0) * 100) || 0, digits = satang % 100 ? 2 : 0; return `฿${(satang / 100).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`; };
