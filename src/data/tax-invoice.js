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

/** days past the free ones (0100) are a booking of their own on to a rental: paid at the shop once they begin (0110) */
const isPart = (b) => !!(b.partOf || b.rentalId);
/** the bikes came back before they did: nothing was paid, so there is nothing to issue */
export const neverBegan = (b) => isPart(b) && b.status === 'returned' && !b.returnedAt;
/** has the shop been paid the rent: online when booking, or at the shop at pick-up */
const received = (b) => (isPart(b) ? b.status === 'picked_up' || (b.status === 'returned' && !!b.returnedAt) : b.paymentMode === 'pay_now' ? !['awaiting_payment', 'payment_expired', 'cancelled'].includes(b.status) : !!b.pickedUpAt);
/**
 * where a request stands, from its own status and its booking { status, paymentMode, pickedUpAt, taxCan, and of a part partOf or rentalId, returnedAt }:
 *   later  not paid yet, so the shop cannot issue it · todo  the shop can issue it · fix  back with the customer
 *   done   issued · credit  issued, then the booking was cancelled · gone  cancelled, never paid for or never begun (a part), before it was issued
 *   unable the shop may never issue it: its VAT registration does not cover the day it was paid
 * taxCan: what booking.tax_invoice_can (0082) says, 'yes' | 'wait' (our team checks the registration) | 'no'
 */
export const taxState = (status, b) => {
  const off = b.status === 'cancelled' || b.status === 'payment_expired' || neverBegan(b) || (b.status === 'no_show' && !received(b));
  if (status === 'issued') return off ? 'credit' : 'done';
  if (off) return 'gone';
  if (b.taxCan === 'no') return 'unable';
  return status === 'fix' ? 'fix' : received(b) ? 'todo' : 'later';
};
/** may the traveller still ask for one: until the bikes are back (tax_invoices_customer_insert), and never what the shop may not issue */
export const mayAskTax = (b) => ['awaiting_payment', 'confirmed', 'picked_up'].includes(b.status) && b.taxCan !== 'no';

/** the email the paper goes to, as the form and the server both check it (zod's own rule) */
export const validEmail = (s) => /^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/.test(s);

/**
 * the number after the shop's last one · was, now: the years (A.D.) of the day that one carries and of today
 *   NW-2569-0043 → NW-2569-0044, 001/2569 → 002/2569, and once the year is over NW-2570-0001, 001/2570
 * An issued number cannot be corrected: '' where it is not clear which part counts, and the shop types its own
 */
export const nextNo = (no, was, now = was) => {
  const parts = no.split(/(\d+)/), at = parts.map((_, i) => i).filter((i) => i % 2);   // the groups of digits are the odd ones
  if (!at.length) return `${no}-2`;
  const [last, prev, more] = at.slice(-3).reverse(), four = [was, was + 543].map(String), two = four.map((y) => y.slice(2));
  const endYear = parts[last - 1].endsWith('/') && !parts[last + 1];   // "001/2569", "001/69"
  let run = last, year = at.find((i) => i !== last && four.includes(parts[i])) ?? null;
  if (year === null && prev !== undefined && (four.includes(parts[last]) || (two.includes(parts[last]) && endYear))) {
    /* 001-2569 may be a branch and its number, 43/69 a book and its number, 001/12/2569 a number and its month */
    if (!endYear || (parts[last].length === 2 && parts[prev].length < 3) || (more !== undefined && /^(0?[1-9]|1[0-2])$/.test(parts[prev]))) return '';
    [run, year] = [prev, last];
  }
  let n = (BigInt(parts[run]) + 1n).toString();
  if (now !== was) {
    /* a year written some other way (NW69-0043, 2569120043), or a month between the year and the number */
    if (year === null ? at.some((i) => (i !== run || parts[i].length > 4) && [...four, ...two].some((y) => parts[i].startsWith(y))) : Math.abs(year - run) !== 2) return '';
    if (year !== null) { n = '1'; parts[year] = String(Number(parts[year]) + now - was).padStart(parts[year].length, '0').slice(-parts[year].length); }
  }
  parts[run] = n.padStart(parts[run].length, '0');
  return parts.join('');
};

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
