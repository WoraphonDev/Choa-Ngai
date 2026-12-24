/* The full tax invoice of a booking (booking.tax_invoices, 0082), what the pages and the server both work out. The shop
   issues it itself. Amounts are satang. Prices include VAT, so the value and the VAT are worked back from what is paid;
   the deposit is given back, so it is not on the paper. */

/** what is paid (VAT in it) → { base, vat }, to the satang, adding up exactly */
export const splitVat = (total) => { const base = Math.round((total * 100) / 107); return { base, vat: total - base }; };

/** a Thai tax ID: 13 digits, the last one a check digit */
export const validTaxId = (s) => {
  if (!/^\d{13}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(s[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(s[12]);
};

/** the lines of the paper [{ kind: 'bike' | 'addon', name, qty, price, amount }]: they add up to what is paid, or it is one line that does */
export const paperLines = (items, discount, total) => (items.reduce((n, i) => n + i.amount, 0) - discount === total ? { items, discount }
  : { items: [{ kind: 'rent', name: '', qty: 1, price: total, amount: total }], discount: 0 });

/** what a shop may ask the customer to correct (tax_invoices.fix_reason) */
export const FIX_REASONS = ['tax_id', 'name', 'address'];
export const MAX_DOC_NO = 30, MAX_TAX_PDF = 5 * 1024 * 1024;

/** has the shop been paid the rent: online when booking, or at the shop at pick-up */
const received = (b) => (b.paymentMode === 'pay_now' ? !['awaiting_payment', 'cancelled'].includes(b.status) : !!b.pickedUpAt);
/**
 * where a request stands, from its own status and its booking { status, paymentMode, pickedUpAt }:
 *   later  not paid yet, so the shop cannot issue it · todo  the shop can issue it · fix  back with the customer
 *   done   issued · credit  issued, then the booking was cancelled · gone  cancelled before it was issued
 */
export const taxState = (status, b) => {
  const off = b.status === 'cancelled' || (b.status === 'no_show' && !received(b));
  if (status === 'issued') return off ? 'credit' : 'done';
  if (off) return 'gone';
  return status === 'fix' ? 'fix' : received(b) ? 'todo' : 'later';
};
/** may the traveller still ask for one: until the bikes are back (tax_invoices_customer_insert) */
export const mayAskTax = (b) => ['awaiting_payment', 'confirmed', 'picked_up'].includes(b.status);

/** the number after this one: NW-2569-0043 → NW-2569-0044 */
export const nextNo = (no) => (/\d/.test(no) ? no.replace(/(\d+)(\D*)$/, (_, n, rest) => String(BigInt(n) + 1n).padStart(n.length, '0') + rest) : `${no}-2`);

/** 115271 → หนึ่งพันหนึ่งร้อยห้าสิบสองบาทเจ็ดสิบเอ็ดสตางค์ */
export const bahtText = (satang) => {
  const D = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'], P = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
  const six = (n, more) => {
    const s = String(n);
    return [...s].map((c, i) => {
      const p = s.length - 1 - i, d = Number(c);
      if (!d) return '';
      if (p === 1) return `${d === 1 ? '' : d === 2 ? 'ยี่' : D[d]}สิบ`;
      return !p && d === 1 && (n > 10 || more) ? 'เอ็ด' : D[d] + P[p];
    }).join('');
  };
  const read = (n) => (n >= 1e6 ? `${read(Math.floor(n / 1e6))}ล้าน${n % 1e6 ? six(n % 1e6, true) : ''}` : six(n));
  const b = Math.floor(satang / 100), s = satang % 100;
  return `${b ? `${read(b)}บาท` : s ? '' : 'ศูนย์บาท'}${s ? `${read(s)}สตางค์` : 'ถ้วน'}`;
};

/** 0105556012341 → 0-1055-56012-34-1, as it is printed */
export const taxIdText = (id) => String(id || '').replace(/^(\d)(\d{4})(\d{5})(\d{2})(\d)$/, '$1-$2-$3-$4-$5');
