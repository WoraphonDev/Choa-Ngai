/* A traveller's message that asks for nothing: only thanks, "noted" or an emoji. It does not start the clock of "ตอบแชตทัน"
   (0102, server/lib/shop-badge.js): else every chat that ends with "ขอบคุณครับ" would count as answered late.
   One list for Thai, English and Chinese. A message with anything else in it, a question mark too, counts as usual. */
export const COURTESY = [
  // ไทย
  'ขอบคุณ', 'ขอบคุน', 'ขอบใจ', 'ขอบพระคุณ', 'รับทราบ', 'ทราบแล้ว', 'เข้าใจแล้ว', 'โอเค', 'โอเช', 'ได้เลย', 'ได้', 'ดีเลย', 'เยี่ยม', 'ตกลง', 'แล้วเจอกัน', 'เจอกัน',
  'มากๆ', 'มาก', 'เลย', 'นะ', 'จ้า', 'จ้ะ', 'ค่า', 'ค่ะ', 'คะ', 'ครับผม', 'ครับ', 'คับ', 'ฮะ', 'ๆ', 'แล้ว', 'อีกครั้ง',
  // English
  'thank you', 'thank u', 'thanks', 'thank', 'thankyou', 'thx', 'ty', 'cheers', 'ok', 'okay', 'okey', 'okie', 'k', 'noted', 'got it', 'great', 'perfect', 'cool', 'nice', 'awesome', 'good',
  'alright', 'all right', 'sure', 'see you', 'see you soon', 'see you then', 'very much', 'so much', 'a lot', 'again', 'understood', 'yes', 'will do', 'no problem',
  // 中文
  '谢谢', '謝謝', '多谢', '多謝', '感谢', '感謝', '非常', '好的', '好', '收到', '知道了', '明白', '了解', '可以', '没问题', '沒問題', '您', '你', '了', '啦', '哦', '的',
];
const fold = (t) => String(t ?? '').normalize('NFKC').toLowerCase();
const escaped = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/* longest first; an English word ends where the word does */
const WORDS = [...COURTESY].sort((a, b) => b.length - a.length).map((w) => (/^[a-z ]+$/.test(w) ? `(?<![a-z])${escaped(w).replace(/ /g, '\\s+')}(?![a-z])` : escaped(w)));
const ALL = new RegExp(WORDS.join('|'), 'g');

/** is the message nothing but thanks, "noted" or emoji? */
export const isCourtesy = (text) => {
  const t = fold(text);
  if (!t.trim() || /[?？]/.test(t)) return false;
  return !/[\p{L}\p{N}]/u.test(t.replace(/[0-9#*]\uFE0F?\u20E3/gu, '').replace(ALL, ' '));
};
