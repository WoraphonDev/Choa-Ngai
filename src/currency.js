/* The currency the customer site shows prices in. Shops price and charge in baht; another currency is a conversion
   for reading only, at the ECB's daily reference rate (GET /api/rates, server/rates.js), and the booking page and
   booking say what will be paid in baht. The shop's and the back office's sites are always in baht.
   The choice is kept in this browser (cn-cur) and, when signed in, on the account (core.users.currency). */
import { ADMIN, PARTNER } from './app-id.js';
import { CURRENCIES } from './currency-list.js';
import { LOCALE } from './i18n.js';

export { CURRENCIES };
const KEY = 'cn-cur';
const browser = typeof window !== 'undefined';
const shopSide = PARTNER || ADMIN;
const ok = (c) => CURRENCIES.some(([x]) => x === c);
const stored = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

/** true when this browser picked a currency (the account's is then told, not followed) */
export const chosenCurrency = () => ok(stored());
/** the rates in use: { date, rates: { USD: 0.0295, … } } per baht, or null (then everything shows in baht) */
export let RATES = null;
/** the currency prices show in now: the chosen one once its rate is known, else THB */
export let CUR = 'THB';
const want = browser && !shopSide && ok(stored()) ? stored() : 'THB';
if (want !== 'THB') {
  try {
    const r = await fetch('/api/rates', { signal: AbortSignal.timeout(2500) });
    if (r.ok) RATES = await r.json();
  } catch { /* no API or no rates: baht */ }
  if (RATES?.rates?.[want]) CUR = want;
}

const ZERO = new Set(['JPY', 'KRW', 'INR']);   // too small a unit for decimals to mean anything
const thbText = (n) => `฿${Math.round(Number(n) || 0).toLocaleString('en-US')}`;
/** an amount in baht as it is paid: always ฿ */
export const thb = thbText;
/** an amount in baht to the satang, for a sum whose lines must add up */
export const thbSatang = (n) => `${n < 0 ? '−' : ''}฿${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** an amount in baht shown in the chosen currency (whole units from 10 up, like the big booking sites) */
export function money(n) {
  if (CUR === 'THB') return thbText(n);
  const v = (Number(n) || 0) * RATES.rates[CUR], digits = ZERO.has(CUR) || Math.abs(v) >= 10 ? 0 : 2;
  return new Intl.NumberFormat(LOCALE.startsWith('th') ? 'th-TH' : 'en-GB', { style: 'currency', currency: CUR, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
}
/** "฿" or "US$": what the button in the top bar shows next to the code */
export const symbolOf = (c) => (c === 'THB' ? '฿' : new Intl.NumberFormat('en-GB', { style: 'currency', currency: c, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value || c);

/** pick a currency: kept here, told to the account (save), and the page drawn again in it */
export function setCurrency(c, { save } = {}) {
  if (!ok(c)) return;
  try { localStorage.setItem(KEY, c); } catch {}
  Promise.resolve(save?.(c)).catch(() => {}).finally(() => location.reload());
}
/** signed in: a browser that never chose uses the account's currency; one that chose tells the account */
export function followAccountCurrency(c, save) {
  if (!browser || shopSide || !ok(c) || c === want) return;
  if (!chosenCurrency()) { try { localStorage.setItem(KEY, c); } catch {} location.reload(); }
  else Promise.resolve(save?.(want)).catch(() => {});
}
