/* The bank account a refund is transferred to by the team (KickRent spec 3.15; 0148): what may be given, and whether its name is the booker's. */
import { z } from 'zod';
import { COUNTRY_CODES } from '../../src/data/countries.js';
import { personName } from './http.js';

const line = (min, max) => personName(max).pipe(z.string().min(min));
/* a letter with a mark on it is the letter: banks write names without them */
const PLAIN = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };
const TITLE_TH = /^(เด็กหญิง|เด็กชาย|นางสาว|นาย|นาง|น\.\s*ส\.|ด\.\s*ช\.|ด\.\s*ญ\.|คุณ|ดร\.)\s*/, TITLE = /^(mr|mrs|ms|miss|mx|dr|prof|sir|madam|master)$/;
const words = (x, keep = () => true) => x.replace(/['’`.]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w && keep(w)).sort().join(' ');
const low = (x) => String(x).normalize('NFKC').toLowerCase().replace(/[ßæœøłđðþı]/g, (c) => PLAIN[c]).replace(/[a-z\p{Script=Latin}\u0300-\u036f]+/gu, (w) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '')).trim();
/** the name as it is and without its title: either may be how the other one is written */
const ways = (x) => { const a = low(x); return [words(a), words(a.replace(TITLE_TH, '')), words(a, (w) => !TITLE.test(w))].filter(Boolean); };
const SCRIPTS = [['th', /\p{Script=Thai}/u], ['latin', /\p{Script=Latin}/u], ['han', /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u], ['ko', /\p{Script=Hangul}/u], ['cyr', /\p{Script=Cyrillic}/u], ['ar', /\p{Script=Arabic}/u], ['he', /\p{Script=Hebrew}/u], ['in', /\p{Script=Devanagari}/u]];
const scriptsOf = (x) => SCRIPTS.filter(([, re]) => re.test(low(x))).map(([k]) => k);
/* near enough for a person to compare: words of one missing in the other (a middle name), or an initial in place of a word (J Smith). Never two different words, one for the other.
   At least 2 whole words agree, or the whole surname and the first name's initial */
const letters = (x) => [...words(low(x).replace(TITLE_TH, '').replace(/\./g, ' '), (w) => !TITLE.test(w)).split(' ')].filter(Boolean);
const initialOf = (a, b) => { const c = [...a.replace(/^[เแโใไ]/, '')], d = b.replace(/^[เแโใไ]/, ''); return c.length === 1 && d.startsWith(c[0]); };
function near(account, first, last) {
  const left = letters(account), firsts = letters(first), lasts = letters(last), lead = letters(String(first).trim().split(/\s+/)[0] ?? ''), mine = [...firsts, ...lasts], lost = [];
  let whole = 0, led = false;
  for (const w of mine) { const i = left.indexOf(w); if (i >= 0) { left.splice(i, 1); whole++; } else lost.push(w); }
  const surname = lasts.length > 0 && lasts.every((w) => !lost.includes(w));
  for (const w of [...lost]) { const i = left.findIndex((x) => initialOf(x, w) || initialOf(w, x)); if (i < 0) continue; left.splice(i, 1); lost.splice(lost.indexOf(w), 1); if (lead.includes(w)) led = true; }
  return (!left.length || !lost.length) && (whole >= 2 || (surname && led));
}
/** 'same': the booker's name, whatever its case, title and order · 'other_script': written in another language, or 'near': a middle name more or
    less, or initials; both for the one who approves to compare · 'other': another name. last: the surname as they booked, when it is known apart */
export function nameCheck(account, first, last = '') {
  const booker = `${first} ${last}`.trim(), b = ways(booker);
  if (ways(account).some((x) => b.includes(x))) return 'same';
  if (near(account, first, last)) return 'near';
  const [x, y] = [scriptsOf(account), scriptsOf(booker)];
  return x.length && y.length && !x.some((k) => y.includes(k)) ? 'other_script' : 'other';
}

/** ISO 13616: the check digits of an IBAN */
export const ibanOk = (x) => { const s = (x.slice(4) + x.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55)); let r = 0; for (const d of s) r = (r * 10 + Number(d)) % 97; return r === 1; };
const looksIban = (x) => /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(x);
const tight = z.string().max(80).transform((s) => s.replace(/[\s.-]/g, '').toUpperCase());
const base = { name: line(2, 120), accept: z.literal(true) };
export const AccountIn = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('thai'), ...base, bank: z.string().regex(/^[a-z][a-z0-9_]{1,29}$/), number: tight.pipe(z.string().regex(/^\d{10,15}$/, 'bad_account')) }),
  z.object({ kind: z.literal('foreign'), ...base, bank: line(2, 120), country: z.string().refine((c) => COUNTRY_CODES.includes(c), 'bad_country'),
    swift: tight.pipe(z.string().regex(/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'bad_swift')),
    number: tight.pipe(z.string().regex(/^[A-Z0-9]{4,34}$/, 'bad_account').refine((x) => !looksIban(x) || ibanOk(x), 'bad_iban')), address: line(5, 300) }),
]);
