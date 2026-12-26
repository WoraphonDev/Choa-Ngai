/* "1 adults", "1 days": an English text written for many, with a 1 in it. Every English text of the site is filled with 1 here, and no word may be
   left in the plural after it; and the texts written in the code itself (emails, bells, search pages) go through count() or say both forms. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import en from './i18n/en.js';
import business from './i18n/partner-business-en.js';
import partner from './i18n/partner-en.js';
import { count, onePlural, translate, useDicts } from './i18n/translate.js';

const ROOT = new URL('../', import.meta.url);
/* ends in s and is no plural: "1 is already booked", "1 business day" */
const VERB = /^(is|was|has|as|always|takes|needs|brings|offers|keeps|pulls|shows|opens|closes|stays|business|this|its|gets|counts|adds|picks|delivers|collects|goes|does|less)$/;
/** the plurals left right after a 1 */
const left = (text) => [...text.matchAll(/(?<![\d.,])1(?:<\/b>)? ((?:[a-z'-]+ ){0,2}?)([a-z]+s|children|people)\b/g)]
  .filter(([, between, word]) => !VERB.test(word) && !between.trim().split(' ').some((w) => VERB.test(w) || /^(and|or|for|of|from|to|on|at|in|with|the|a|day|bike|shop|booking|person|photo|was|late|hr)$/.test(w) || /^[a-z]+'s$/.test(w))).map(([all]) => all);

test('it sees what it looks for', () => {
  assert.deepEqual(['1 adults', '1 more days', '<b>1</b> bikes', '1 verified shops', '1 children', '1 people', '21 days', '1.5 days', '1 day', '1 is ours', '1 shop with bikes'].map((x) => left(x).length), [1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]);
});
test('every English text filled with 1 reads as one', () => {
  const bad = [];
  for (const [name, words] of Object.entries({ en, partner, business })) for (const v of Object.values(words)) { const x = left(onePlural(v.replace(/\{\w+\}/g, '1'))); if (x.length) bad.push(`${name}: ${x.join(', ')} ← ${v}`); }
  assert.deepEqual(bad, []);
});
test('the words asked for, and what stays as it is', () => {
  useDicts('en', partner, business, en);
  for (const [th, one, two] of [['ผู้ใหญ่ {n}', '1 adult', '2 adults'], ['เด็ก {n}', '1 child', '2 children'], ['{n} วัน', '1 day', '2 days'], ['{n} คัน', '1 bike', '2 bikes'], ['{n} คน (เหมา)', '1 person (private)', '2 people (private)']]) assert.deepEqual([1, 2].map((n) => translate('en', th, { n })), [one, two]);
  assert.match(translate('en', 'มีทริปรอตรวจครบ {n} ทริปแล้ว รอทีมงานตรวจก่อน', { n: 1 }), /1 trip waiting/);
  assert.equal(translate('th', '{n} วัน', { n: 1 }), '1 วัน');
  assert.deepEqual(['1 bookings are waiting', '11 days', '1.5 days', '0.1 bikes'].map(onePlural), ['1 booking is waiting', '11 days', '1.5 days', '0.1 bikes']);
  assert.deepEqual([count(1, 'child'), count(3, 'child'), count(1, 'person'), count(0, 'person'), count('1', 'hour'), count(2, 'day')], ['1 child', '3 children', '1 person', '0 people', '1 hour', '2 days']);
});
test('no text in the code puts a number straight before a plural', () => {
  /* what may: not said to anyone (the database's intervals), or never 1 */
  const FINE = [/months`\}::interval/, /`\$\{keepDays\} days`|within \$\{keepDays\} days/, /=== 1 \?/];
  const bad = [], re = /\$\{[^{}]*\} (?:more |extra |free |other |new )?(?:adults|children|days|bikes|people|persons|trips|bookings|shops|hours|minutes|messages|reviews|photos|seats|nights|weeks|months|passkeys|models)\b/;
  for (const dir of ['server/', 'src/']) for (const f of readdirSync(new URL(dir, ROOT), { recursive: true })) {
    if (!f.endsWith('.js') || /(^|\/)test\/|\.test\.js$|i18n\//.test(f)) continue;
    readFileSync(new URL(`${dir}${f}`, ROOT), 'utf8').split('\n').forEach((line, i) => { if (re.test(line) && !FINE.some((x) => x.test(line))) bad.push(`${dir}${f}:${i + 1} ${line.match(re)[0]}`); });
  }
  assert.deepEqual(bad, []);
});
