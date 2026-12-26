/* The questions people ask say what round 1 does (0105): confirmed once the booking fee is paid, a late cancellation costs
   the fee and nothing else, new dates only while cancelling is free, no special price. And the sample data's copy
   (src/data/faqs.js) says the same as the database. Run: npm run test:api */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { connect } from '../db.js';

const src = readFileSync(new URL('../../src/data/faqs.js', import.meta.url), 'utf8');
const from = src.indexOf('[', src.indexOf('DEMO_FAQS =')), SAMPLE = JSON.parse(src.slice(from, src.indexOf('\n];', from) + 2));

test('the answers of the help page are the ones of round 1, in the database and in the sample data', { skip: !process.env.DATABASE_ADMIN_URL && 'set DATABASE_ADMIN_URL' }, async (t) => {
  const adminDb = connect(process.env.DATABASE_ADMIN_URL, { max: 1 });
  t.after(() => adminDb.end());
  const rows = await adminDb`select code, status, answer_th, answer_en, answer_zh from content.faqs where archived_at is null`;
  for (const f of SAMPLE) {
    const r = rows.find((x) => x.code === f.code);
    assert.deepEqual([r?.status, r?.answerTh, r?.answerEn, r?.answerZh], ['published', f.answerTh, f.answerEn, f.answerZh], f.code);
  }
  const say = (code) => { const f = SAMPLE.find((x) => x.code === code); return [f.answerTh, f.answerEn, f.answerZh]; };
  const each = (code, words) => say(code).forEach((s, i) => assert.match(s, words[i], `${code} ${i}`));
  each('cancel_free', [/ไม่คืนค่าจอง ร้านไม่คิดค่ายกเลิก/, /booking fee is not refunded\. The shop charges no cancellation fee/, /预订费不予退还。商家不收取取消费/]);
  each('guaranteed', [/เมื่อจ่ายค่าจองแล้ว/, /Once you pay the booking fee/, /支付预订费后/]);
  each('change_dates', [/ก่อนหมดเวลายกเลิกฟรี/, /while you can still cancel for free/, /免费取消期限内/]);
  each('extend_rental', [/ไม่คืนค่าจอง ค่าเช่าของวันที่ต่อทั้งหมดจ่ายที่ร้าน/, /cannot be cancelled or moved, and their booking fee is not refunded/, /不能取消或更改日期，预订费不予退还/]);
  for (const f of SAMPLE) for (const s of [f.answerTh, f.answerEn, f.answerZh]) assert.doesNotMatch(s, /ราคาพิเศษ|special-price|特价/, f.code);
});
