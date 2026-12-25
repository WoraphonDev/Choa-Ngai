/* A moment in words: always Thailand's day and clock, where the shops are, whatever the phone is set to (bugs ลค-02, ลค-27).
   Every page of the customer and shop sites turns a time from the API into a day, a clock or a date here (ui.js dTime and
   dShort are made of these); src/thai-time.test.js finds one that formats a time by itself. */
import { LOCALE } from './i18n.js';

const TH = 7 * 36e5;   // no summer time in Thailand
const at7 = (at) => new Date(new Date(at).getTime() + TH).toISOString();
/** 'YYYY-MM-DD' and 'HH:MM' */
export const thaiDay = (at) => at7(at).slice(0, 10);
export const thaiClock = (at) => at7(at).slice(11, 16);
/** as Intl writes it · opt: { day: 'numeric', month: 'short', … } */
export const thaiDate = (at, opt, locale = LOCALE) => new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Bangkok', ...opt }).format(new Date(at));
