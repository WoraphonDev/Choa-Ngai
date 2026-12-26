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
  /* round 2 (0135): paid at the provider's page, a payment that is late, and when a refund comes, which no answer writes itself */
  for (const code of ['pay_online', 'pay_at_shop']) each(code, [/ด้วยบัตรหรือพร้อมเพย์บนหน้าของผู้ให้บริการชำระเงิน เว็บเราไม่เห็นและไม่เก็บเลขบัตร/, /on the payment provider's page\. We never see or keep your card number/, /支付服务商的页面.*不保存您的卡号/]);
  each('paid_not_confirmed', [/ไม่ต้องจ่ายซ้ำ.*คืนเงินเต็มจำนวน/, /Do not pay again.*refund you in full/, /请勿重复付款.*全额退款/]); assert.deepEqual(say('refund_when'), Array(3).fill('{refund.time}'));
  each('documents', [/รถ 400 cc ขึ้นไป หรือกำลัง 35 กิโลวัตต์ขึ้นไป ต้องมีใบขับขี่บิ๊กไบค์/, /400 cc or more, or 35 kW or more, need a big-bike licence/, /400cc 及以上或功率 35 千瓦及以上/]);
  each('shop_payments', [/ไม่เห็นยอดค่าจอง.*อาจกลับมายืนยันได้/, /does not see its amount.*may be confirmed after all/, /看不到预订费金额.*可能会恢复确认/]);
  for (const f of SAMPLE) for (const s of [f.answerTh, f.answerEn, f.answerZh]) assert.doesNotMatch(s, /วันทำการ|working days|工作日|%/, f.code);
  /* an answer our team has written themselves is left alone, in that language alone, and so is a question of theirs with the same code */
  const sql = readFileSync(new URL('../../db/migrations/0135_fee_words.sql', import.meta.url), 'utf8').replace(/^(BEGIN|COMMIT);$/gm, '').split('-- เหมือน 0093')[0], was = /\('pay_at_shop', 'en', \$z\$(.*?)\$z\$/s.exec(sql)[1];
  await adminDb.begin(async (tx) => {
    await tx`update content.faqs set answer_th = 'ทีมงานเขียนเอง', answer_en = ${was} where code = 'pay_at_shop'`; await tx`update content.faqs set answer_en = 'Our own words' where code = 'refund_when'`; await tx.unsafe(sql);
    const [a] = await tx`select answer_th, answer_en from content.faqs where code = 'pay_at_shop'`, [b] = await tx`select answer_en from content.faqs where code = 'refund_when'`;
    assert.deepEqual([a.answerTh, a.answerEn, b.answerEn], ['ทีมงานเขียนเอง', say('pay_at_shop')[1], 'Our own words']); throw new Error('as it was');
  }).catch((e) => { if (e.message !== 'as it was') throw e; });
  for (const f of SAMPLE) for (const s of [f.answerTh, f.answerEn, f.answerZh]) assert.doesNotMatch(s, /ราคาพิเศษ|special-price|特价/, f.code);
});
