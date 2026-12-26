/* Hiding contacts in what people type (server/lib/contact-mask.js, KickRent spec 3.6). The codes are the test cases of
   the full set: C- customer, S- shop. Cases about the chat itself (who sees what, the bell, pictures) come with the chat. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkShopText, findContacts, isGoogleMapsLink, maskContacts } from '../lib/contact-mask.js';
import { newRef } from '../lib/pricing.js';

const TH = { contact: 'ช่องทางติดต่อจะแสดงเมื่อจ่ายค่าจองแล้ว', link: 'ซ่อนลิงก์เพื่อความปลอดภัย' };
const EN = { contact: 'Contact details appear once the booking fee is paid', link: 'Link hidden for your safety' };
const before = (t, words = TH) => maskContacts(t, { mode: 'before', words }).text;
const after = (t, words = TH) => maskContacts(t, { mode: 'after', words }).text;
/* [code, text, what must be gone, its kind] → exactly that is replaced and the rest stays */
const hides = (rows) => { for (const [code, text, secret, kind] of rows) test(`${code} hides ${JSON.stringify(secret)}`, () => {
  assert.equal(before(text), text.replace(secret, () => TH.contact));
  if (kind) assert.deepEqual(findContacts(text).map((x) => [x.kind, x.text]), [[kind, secret]]);
}); };
const keeps = (rows) => { for (const [code, text] of rows) test(`${code} keeps ${JSON.stringify(text)}`, () => {
  assert.deepEqual(findContacts(text), []); assert.equal(before(text), text); assert.equal(after(text), text);
}); };

const call = (code, n) => [code, `โทรมาที่ ${n} ได้เลย`, n, 'phone'];
hides([
  call('C-0797 C-0810 C-0811', '0812345678'), call('C-0798', '081-234-5678'), call('C-0799', '081 234 5678'), call('C-0800', '08 1-234 5678'),
  call('C-0801', '0 8 1 2 3 4 5 6 7 8'), call('C-0802', '+66 81 234 5678'), call('C-0803', '66812345678'), call('C-0804', '053-123-456'),
  call('C-0805', '081.234.5678'), call('C-0806', '(081) 234-5678'), call('C-0807', '๐๘๑๒๓๔๕๖๗๘'), call('C-0808', '+44 7911 123456'), call('C-0809', '08123\n45678'),
  ...[['S-0366', '0812345678'], ['S-0367', '081-234-5678'], ['S-0368', '089 765 4321'], ['S-0369', '08 1-234 5678'], ['S-0370', '0 9 1 8 7 6 5 4 3 2'], ['S-0371', '081.234.5678'],
    ['S-0372', '+66 81 234 5678'], ['S-0373', '๐๘๑๒๓๔๕๖๗๘'], ['S-0374', '+44 7911 123456'], ['S-0375', '053-123-456']].map(([c, n]) => [c, `โทร ${n} ได้เลย`, n, 'phone']),
  ['C-0844', 'โทรหาร้านได้ที่ 081-234-5678', '081-234-5678', 'phone'], ['S-0427', 'เบอร์ผม 0898765432', '0898765432', 'phone'],
  ['C-0871 C-0875 C-0877', '081-234-5678', '081-234-5678', 'phone'], ['S-0420 S-0422 S-0425 S-0435', 'โทร 0812345678', '0812345678', 'phone'],
  ['C-0883', 'ร้านดี โทร 081-234-5678', '081-234-5678', 'phone'],

  ['C-0812 S-0376', 'line: somchai99', 'somchai99', 'account'], ['C-0813', 'ไลน์ somchai99', 'somchai99', 'account'], ['C-0814 S-0377', 'แอดไลน์ somchai_99 นะ', 'somchai_99', 'account'],
  ['C-0815 S-0378', 'ไอดีไลน์ @chiangmaibike', '@chiangmaibike', 'account'], ['C-0816 S-0379', 'WhatsApp: somchai.bike', 'somchai.bike', 'account'],
  ['C-0817', 'ig: somchai_bike', 'somchai_bike', 'account'], ['S-0380', 'IG somchai_bike', 'somchai_bike', 'account'],
  ['C-0845', 'แอดไลน์ chiangmaibike', 'chiangmaibike', 'account'], ['C-0884', 'ร้านดี ไลน์ somchai99', 'somchai99', 'account'],

  ['C-0818 S-0381', 'somchai@example.com', 'somchai@example.com', 'email'], ['C-0819 S-0382', 'SOMCHAI@EXAMPLE.COM', 'SOMCHAI@EXAMPLE.COM', 'email'],
  ['C-0820', 'somchai.bike+rent@example.co.th', 'somchai.bike+rent@example.co.th', 'email'], ['C-0821', 'somchai @ example.com', 'somchai @ example.com', 'email'],
  ['S-0383', 'somying @ example.com', 'somying @ example.com', 'email'], ['C-0846', 'ส่งมาที่ shop@example.com', 'shop@example.com', 'email'],

  ['C-0822 S-0384', 'https://example.com/pay', 'https://example.com/pay', 'link'], ['C-0823', 'HTTP://EXAMPLE.COM', 'HTTP://EXAMPLE.COM', 'link'],
  ['C-0824', 'www.example.com', 'www.example.com', 'link'], ['C-0825 S-0385', 'example.com/pay', 'example.com/pay', 'link'], ['C-0826 S-0386', 'bit.ly/abc123', 'bit.ly/abc123', 'link'],
  ['C-0827 S-0387', 'line.me/ti/p/abc', 'line.me/ti/p/abc', 'link'], ['C-0828', 'wa.me/66812345678', 'wa.me/66812345678', 'link'],
  ['C-0829 S-0388', 'facebook.com/somchaibike', 'facebook.com/somchaibike', 'link'],
  ['C-0830 C-0873 S-0389', 'https://maps.app.goo.gl/abc123', 'https://maps.app.goo.gl/abc123', 'link'],
  ['C-0847', 'จ่ายที่ https://example.com/pay', 'https://example.com/pay', 'link'], ['C-0885', 'ร้านดี ดูที่ https://example.com', 'https://example.com', 'link'],
]);

test('C-0831 S-0390 several in one message: each is hidden and the rest stays', () => {
  for (const start of ['รถพร้อมไหม', 'รถพร้อมครับ'])
    assert.equal(before(`${start} 081-234-5678 หรือไลน์ somchai99 ราคา 750 บาท`), `${start} ${TH.contact} หรือไลน์ ${TH.contact} ราคา 750 บาท`);
});

keeps([
  ['C-0795', 'พรุ่งนี้มีรถว่างไหม'], ['C-0796', 'มีครับ วันละ 250 บาท'],
  ['C-0832 S-0391', 'ค่าเช่า 3 วัน 2,500 บาท มัดจำ 3000'], ['C-0833 S-0392', 'มีวันละ 250 300 350 บาท'], ['C-0834', 'งบ 200-250-280 บาท'],
  ['C-0835 S-0393', 'รับ 25/12/2026 คืน 28-12-2569'], ['C-0836 S-0394', '01-12-2026 09:00 ถึง 03-12-2026 18:00'], ['C-0837 S-0395', 'ว่าง 08:30 12:45 17:00'],
  ['C-0838 S-0397', 'Honda PCX160 ทะเบียน 1กข 1234 เชียงใหม่'], ['C-0839 S-0398', '99/12 ม.3 ต.สุเทพ อ.เมือง 50200'], ['C-0840 S-0399', 'จอง online ก่อน deadline 18:00'],
  ['C-0841 S-0400', 'เจอกัน @ สนามบิน 10.30 น.ครับ'], ['S-0396', 'การจอง 2612.123.456 พร้อมแล้ว'], ['C-0843', 'ศูนย์แปดหนึ่ง สองสามสี่ ห้าหกเจ็ดแปด'],
  ['S-0447', 'เปิด 08:00-20:00 เริ่ม 250 บาท อยู่ 99/12 ม.3 50200'],
  // the same kinds of text written other ways
  ['price', 'ลดให้ +200 300 400 บาท'], ['price', 'มัดจำ 0 600 700 800 บาท'], ['price', '฿1,500-฿2,000 / 10,000 บาท'], ['price', 'ราคา 2500 3000 3500 4000'], ['price', '66 800 900 500 บาท'], ['price', 'size 0 50 100 150 200'],
  ['date', 'ว่างวันที่ 06 07 08 09 10'], ['date', '05 06 07 08 9'], ['date', 'ว่าง 08/12 09/12 10/12 11/12'], ['date', 'ว่าง 08-12 09-12 10-12 11-12'], ['date', '09-12-2026 10 คัน'], ['date', '09 12 2026 10 โมง'],
  ['date', '2026-12-25 2026-12-28'], ['date', '01-12-26 ถึง 03-12-26 09.00'], ['date', '09/12-12/12 10 คัน'], ['date', 'รับ ๒๕/๑๒/๒๕๖๙ เวลา ๐๙:๐๐'],
  ['time', 'ว่าง 08.30 12.45 17.00'], ['time', 'เปิด 09.00-18.00 10 คัน'], ['time', '08:00-20:00 10 คัน'], ['time', '09:00 - 18:00 02 03'],
  ['number', 'เลขผู้เสียภาษี 0505512345678'], ['number', 'เลขผู้เสียภาษี 0-5055-12345-67-8'], ['number', 'การจอง 2612123456'], ['number', 'โทรถามเรื่อง 2612.123.456 ได้'],
  ['word', 'LINE or WhatsApp only please'], ['word', 'ทักไลน์มาได้ไหม'], ['word', 'line is fine'], ['word', 'online 24 ชม. pipeline headline1'], ['word', 'ไลน์ official ของร้าน'], ['word', 'จ่ายผ่าน LINE Pay 500 บาท'],
  ['word', 'ไลน์ 250 บาท'], ['word', 'line 10am'], ['word', 'line id card'], ['word', 'big5 rig_2'], ['word', 'เฟส 2 ของโครงการ'], ['word', 'ok.no problem, thanks.it is good'],
  ['place', 'Meet @ airport 10.30, see you @Nimman'], ['place', 'see you @ central.ok'], ['bike', 'Click125i Scoopy 110 PCX160 ADV350 รุ่นปี 2024'], ['file', 'ดูรูป photo.jpg v1.2.3 ลิตรละ 38.50'],
  ['language', 'Спасибо, буду в 10:00'], ['language', '你好。请问250泰铢吗？'], ['emoji', '👍🏽 ขอบคุณครับ 🏍️ 2 คัน'],
]);

test('C-0842 real booking numbers are never hidden', () => {
  for (let i = 0; i < 2000; i++) { const t = `เลขการจอง ${newRef()}`; assert.equal(before(t), t); }
});

test('C-0850 to C-0852, C-0874, C-0876, C-0878, S-0401 to S-0403, S-0423, S-0424, S-0426 after paying, numbers, accounts and email stay', () => {
  for (const t of ['081-234-5678', 'ไลน์ somchai99', 'line: somchai99', 'somchai@example.com', 'ลืมหมวกไว้ โทร 0812345678', 'โทร 0812345678', 'WhatsApp: somchai.bike']) assert.equal(after(t), t);
});

test('C-0853 C-0854 S-0404 after paying, a link is still hidden, with its own words', () => {
  assert.equal(after('จ่ายที่ https://example.com/pay'), `จ่ายที่ ${TH.link}`);
  assert.equal(after('โทร 0812345678 หรือ https://example.com/pay ครับ'), `โทร 0812345678 หรือ ${TH.link} ครับ`);
});

const MAPS = [['C-0855 S-0405', 'https://maps.app.goo.gl/abc123'], ['C-0856 S-0406', 'https://goo.gl/maps/abc123'], ['C-0857 S-0407', 'https://maps.google.com/?q=18.78,98.98'],
  ['C-0858 S-0408', 'https://www.google.com/maps/place/Chiang+Mai'], ['C-0859 S-0409', 'https://www.google.co.th/maps/place/Chiang+Mai'],
  ['no www', 'https://google.com/maps/@18.78,98.98,15z'], ['no scheme', 'maps.app.goo.gl/abc123'], ['capitals', 'HTTPS://MAPS.APP.GOO.GL/abc123'], ['Thai name', 'https://www.google.com/maps/place/ประตูท่าแพ/@18.78,98.99,17z']];
for (const [code, link] of MAPS) test(`${code} ${link} shows after paying and not before`, () => {
  for (const t of [link, `เจอกันที่ ${link} นะครับ`, `(${link}).`, ...(code === 'Thai name' ? [] : [`${link}ได้เลย`])]) { assert.equal(after(t), t); assert.equal(before(t), t.replace(link, TH.contact)); }
});

for (const [code, link] of [['C-0860 S-0410', 'https://example.com/google.com/maps'], ['C-0861 S-0411', 'https://google.com.example.com/maps'], ['C-0862 S-0412', 'https://www.google.com@example.com/maps'],
  ['C-0863 S-0413', 'https://maps.app.goo.gl.example.com/abc'], ['C-0864', 'https://google-maps.example.com/abc'], ['C-0865 S-0414', 'https://gооgle.com/maps'],
  ['C-0866 S-0415', 'https://www.google.com/url?q=https://example.com'], ['C-0867', 'https://bit.ly/abc123'], ['S-0416', 'https://bit.ly/maps123'], ['C-0868', 'https://pay.example/?u=google.com/maps'],
  ['C-0869', 'https://maps.apple.com/?q=18.78,98.98'],
  ['no scheme', 'www.google.com@example.com/maps'], ['up a folder', 'https://www.google.com/maps/../url?q=example.com'], ['up a folder, encoded', 'https://www.google.com/maps/%2e%2e/url?q=example.com'],
  ['backslash', 'https://maps.google.com\\@example.com/maps'], ['redirect', 'https://maps.google.com/url?q=example.com'], ['second address', 'https://www.google.com/maps?q=https://example.com'],
  ['second address, encoded', 'https://www.google.com/maps?q=https%3A%2F%2Fexample.com'], ['invisible', 'https://maps.goo\u200bgle.com/x'], ['full-width dot', 'https://www.google.com．example.com/maps'],
  ['port', 'https://maps.google.com:8443/maps'], ['mapsx', 'https://www.google.com/mapsx'], ['IP address', 'http://203.0.113.5/maps'], ['two joined', 'https://maps.app.goo.gl/abc,https://example.com']]) {
  test(`${code} ${link} is not Google Maps`, () => { assert.equal(after(link), TH.link); assert.equal(isGoogleMapsLink(link), false); });
}
test('Thai glued to a maps host makes it another host', () => assert.ok(after('https://maps.google.comไทย.example.com/maps').startsWith(TH.link)));

hides([
  ['invisible', 'โทร 081\u200b234\u2060\u00ad5678 นะ', '081\u200b234\u2060\u00ad5678', 'phone'], ['full-width', 'โทร ０８１２３４５６７８', '０８１２３４５６７８', 'phone'], ['keycaps', 'โทร 0️⃣8️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣ นะ', '0️⃣8️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣', 'phone'],
  ['O and l', 'โทร O8l-234-5678', 'O8l-234-5678', 'phone'], ['emoji between', '081🔥234🔥5678', '081🔥234🔥5678', 'phone'], ['long dash', '081–234—5678', '081–234—5678', 'phone'], ['slashes', '08/12/34/56/78', '08/12/34/56/78', 'phone'],
  ['starts like a booking number', '0812.345.678', '0812.345.678', 'phone'], ['0 after +66', '+66 (0)81-234-5678', '+66 (0)81-234-5678', 'phone'], ['00', '0044 7911 123456', '0044 7911 123456', 'phone'],
  ['price after', '+44 7911 123456 250 บาท', '+44 7911 123456', 'phone'], ['no 0', 'โทร 812345678', '812345678', 'phone'], ['no +, called', 'โทร 447911123456', '447911123456', 'phone'], ['no +, called', 'call me 415-555-26710', '415-555-26710', 'phone'], ['Bangkok', '02-123-4567', '02-123-4567', 'phone'],
  ['another country', '+372 5123 4567', '+372 5123 4567', 'phone'], ['glued', 'โทร0812345678ครับ', '0812345678', 'phone'], ['called baht', '0812345678 บาท', '0812345678', 'phone'],
  ['Cyrillic i, e', 'lіnе: somchai99', 'somchai99', 'account'], ['invisible', 'ไล\u200bน์ somchai99', 'somchai99', 'account'], ['spaced app', 'l i n e : somchai', 'somchai', 'account'], ['glued', 'ไลน์somchai99', 'somchai99', 'account'],
  ['Line id', 'LINE ID somchai', 'somchai', 'account'], ['whose', 'ไลน์ร้านคือ @cmbike', '@cmbike', 'account'], ['fb', 'Facebook: somchaibike', 'somchaibike', 'account'], ['app after', 'somchai99 (LINE)', 'somchai99', 'account'],
  ['(at)', 'somchai(at)gmail(dot)com', 'somchai(at)gmail(dot)com', 'email'], ['at dot', 'somchai99 at gmail dot com', 'somchai99 at gmail dot com', 'email'], ['full-width @', 'somchai＠example.com', 'somchai＠example.com', 'email'],
  ['Thai after', 'ดูที่ https://example.com/payได้เลย', 'https://example.com/pay', 'link'], ['Thai before', 'ดูที่example.comนะ', 'example.com', 'link'], ['(.)', 'example(.)com', 'example(.)com', 'link'], ['spaces', 'example . com', 'example . com', 'link'],
  ['hxxp', 'hxxps://example.com/a', 'hxxps://example.com/a', 'link'], ['invisible', 'exam\u200dple.com', 'exam\u200dple.com', 'link'], ['Thai name', 'ร้านเช่า.com', 'ร้านเช่า.com', 'link'],
]);

hides(['kickrent.cm', 'chiangmai-bikes', 'nim.rides.cnx', 'kick_rent'].map((n) => ['a name with a sign', `IG ${n} นะ`, n, 'account']));
hides([['a name with a sign', 'my line kickrent.cm ok?', 'kickrent.cm', 'account'], ['a site after @', 'ดู @evil-pay.com/x', 'evil-pay.com/x', 'link']]);
keeps(['line up at 9am', 'line check-in at 9', 'line-by-line', 'the line pick-up point', 'LINE ok.thanks', 'IG photo.jpg', 'line e.g. this one', 'ไลน์ check-in ได้เลย'].map((t) => ['not a name', t]));

test('@name with no app: an account from a shop, left alone from a traveller', () => {
  const shop = (t) => maskContacts(t, { mode: 'before', words: TH, sender: 'shop' }).text;
  for (const n of ['@chiangmaibike', '@cm.bike', '@123abcd', '@99bike', '@BIKE', '＠chiangmaibike', '@somchai.bike']) for (const t of [`ทักมาที่ ${n} ได้เลย`, `ทัก${n}นะ`, `(${n}).`]) {
    assert.equal(shop(t), t.replace(n, TH.contact)); assert.equal(before(t), t); assert.equal(before(t), maskContacts(t, { mode: 'before', words: TH, sender: 'guest' }).text);
    assert.equal(maskContacts(t, { mode: 'after', words: TH, sender: 'shop' }).text, t);
    assert.deepEqual(checkShopText(t).kinds, ['account']);
  }
  for (const t of ['เจอกัน @ สนามบิน 10.30 น.ครับ', 'Meet @ airport', '@cmx', '2 คัน @1500 บาท', '@10.30', '@10am', '@10.00-18.00', 'ส่งที่ @สนามบิน']) assert.equal(shop(t), t);
  assert.equal(before('Meet @airport or @hotel'), 'Meet @airport or @hotel');
  assert.equal(shop('shop@example.com'), TH.contact);
  assert.equal(maskContacts('https://www.google.com/maps/place/A/@18.78,98.99,17z', { mode: 'after', words: TH, sender: 'shop' }).text, 'https://www.google.com/maps/place/A/@18.78,98.99,17z');
  for (const sender of ['customer', null]) assert.throws(() => findContacts('x', { sender }), TypeError);
});

test('two numbers side by side are both hidden', () => {
  assert.equal(before('0812345678/0898765432'), `${TH.contact}/${TH.contact}`);
  assert.equal(before('08123456780898765432'), TH.contact);
});

test('a link named as an account is still a link after paying', () => assert.equal(after('ไลน์ evil-pay.com'), `ไลน์ ${TH.link}`));

test('the words come from the caller, in any language, and what was hidden is not found again', () => {
  assert.equal(before('Call 0812345678 now', EN), `Call ${EN.contact} now`);
  assert.equal(after('See https://example.com now', EN), `See ${EN.link} now`);
  assert.equal(before('โทร 0812345678', { contact: '$& $1' }), 'โทร $& $1');
  for (const w of [TH, EN]) { const once = before('line: somchai99 0812345678 https://example.com a@example.com', w); assert.equal(before(once, w), once); }
});

test('an unknown mode or missing words is an error, never the text as it was', () => {
  for (const o of [undefined, {}, { mode: 'paid', words: TH }, { mode: 'before' }, { mode: 'before', words: { link: 'x' } }, { mode: 'after', words: { contact: 'x' } }]) assert.throws(() => maskContacts('0812345678', o), TypeError);
  for (const empty of ['', null, undefined]) { assert.equal(before(empty), empty); assert.deepEqual(findContacts(empty), []); }
});

test('S-0436 to S-0446 what a shop types: the kinds to take out', () => {
  assert.deepEqual(checkShopText('โทร 081-234-5678').kinds, ['phone']);
  assert.deepEqual(checkShopText('ไลน์ somchai99').kinds, ['account']);
  assert.deepEqual(checkShopText('somchai@example.com').kinds, ['email']);
  assert.deepEqual(checkShopText('www.example.com').kinds, ['link']);
  assert.deepEqual(checkShopText('https://maps.app.goo.gl/abc123').kinds, ['link']);
  const all = checkShopText('www.example.com a@example.com ไลน์ somchai99 โทร 081-234-5678');
  assert.equal(all.ok, false); assert.deepEqual(all.kinds, ['phone', 'account', 'email', 'link']);
  assert.deepEqual(checkShopText('เปิด 08:00-20:00 เริ่ม 250 บาท อยู่ 99/12 ม.3 50200'), { ok: true, kinds: [], found: [] });   // S-0447
});

/* a sign, an emoji or a new line between the app and the name, and the ways people misspell the app */
hides([
  ...['LINE 👉 nimman99', 'ไลน์\nnimman99', 'LINE / nimman99', 'LINE | nimman99', 'ไลน์, nimman99', 'LINE • nimman99', 'IG ➡️ nimman99', 'แอดไลน์ครับ 👇👇\nnimman99',
    'L!NE nimman99', 'LlNE nimman99', 'Iine nimman99', 'ลายน์ nimman99', 'ไล น์ nimman99', 'ไอ จี nimman99'].map((t) => ['app and name', t, 'nimman99', 'account']),
  ...['081+234+5678', '081 + 234 + 5678', '081........234........5678', '081-----234-----5678'].map((n) => ['number apart', `โทร ${n} นะ`, n, 'phone']),
  ...['line .me/ti/p/abc123', 'line . me/ti/p/~nimman', 'is.gd/abc12', 'is .gd/abc12'].map((u) => ['short link', `ดู ${u}`, u, 'link']),
]);
keeps([
  ...['คุยไลน์, english ok', 'LINE nimmanwheels', '81 234 5678', 'ส่งทางไลน์\nclick125i 2 คัน', 'LINE, PCX160 ว่างไหม', 'Can I pay with WeChat?\nCZ3035 13:40', 'line / room101', 'WhatsApp, soi12', 'LINE\n25dec 10am',
    'facebook / day2 trip', 'ไลน์, bkk1', 'ลายน้ำ nimman99', 'รวม 100+200+300', '081+100+200+300', 'โทรมาได้ 100+200+300', 'เปิด 09.00........20.00', 'หน้า 1........08........2569', 'add on line. me/my wife', 'is it ok. me/you'].map((t) => ['ordinary', t]),
]);

test('places are those of the original text', () => {
  const t = '👍 โทร 0️⃣812345678 ไล\u200bน์ somchai99';
  for (const x of findContacts(t)) assert.equal(t.slice(x.start, x.end), x.text);
  assert.deepEqual(findContacts(t).map((x) => x.kind), ['phone', 'account']);
});

/* the chat takes 4,000 characters (server/routes/customer.js). Ten times that must not take a hundred times as long either */
test('the longest chat message, and ten times that, is read quickly whatever is in it', () => {
  const bits = ['0', '0 ', '08', '081-', '1.', 'a', 'a.', 'a-', '-', '.', '@', 'a@', 'a@a.', ' ', '  .', '/', ':', '://', 'http://', 'www.', '(', '+', '+6 ', 'line ', 'line:', 'line\n', 'line 👉', 'line,', '+08', '0....', 'ไลน์', 'ไลน์ ', 'id ', 'ไลน์ id ', 'l i n e ', 'โทร ', 'ก', 'ก.', '\u200b', '0\u200b',
    '👍', 'о', '12/12 ', '09.00-', '0 0 ', 'o ', 'at ', 'a at ', ' dot ', 'a dot ', '[', '@a', '@.', '@a-', 'ig a.', 'https://google.com/maps/', '%25', '25-12-2026 ', '\n', 'ﷺ', 'x_'];
  bits.push('a.com/', 'a.com ', 'a.comก', 'https://a.com/ก');
  before(bits.join(' '));   // warm up
  for (const [size, limit] of [[4000, 250], [40000, 2500]]) for (const b of bits) for (const tail of size > 4000 ? ['!'] : ['', '!', '0812345678', '.com']) {
    const t = b.repeat(Math.ceil(size / b.length)).slice(0, size - tail.length) + tail, t0 = process.cpuUsage();
    before(t); maskContacts(t, { mode: 'after', words: TH, sender: 'shop' });
    const { user, system } = process.cpuUsage(t0), ms = (user + system) / 1000;   // this process's own time: a busy computer does not make the check slow
    assert.ok(ms < limit, `${JSON.stringify(b)} × ${size}: ${Math.round(ms)} ms`);
  }
});
