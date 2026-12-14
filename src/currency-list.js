/* The currencies a traveller can see prices in (all in the ECB's daily reference rates, which the API uses: server/rates.js).
   [ISO code, Thai name, English name] — baht first; the rest roughly by how many of our travellers use them. */
export const CURRENCIES = [
  ['THB', 'บาทไทย', 'Thai baht'],
  ['USD', 'ดอลลาร์สหรัฐ', 'US dollar'],
  ['EUR', 'ยูโร', 'Euro'],
  ['GBP', 'ปอนด์สเตอร์ลิง', 'British pound'],
  ['CNY', 'หยวนจีน', 'Chinese yuan'],
  ['JPY', 'เยนญี่ปุ่น', 'Japanese yen'],
  ['KRW', 'วอนเกาหลีใต้', 'South Korean won'],
  ['AUD', 'ดอลลาร์ออสเตรเลีย', 'Australian dollar'],
  ['SGD', 'ดอลลาร์สิงคโปร์', 'Singapore dollar'],
  ['MYR', 'ริงกิตมาเลเซีย', 'Malaysian ringgit'],
  ['HKD', 'ดอลลาร์ฮ่องกง', 'Hong Kong dollar'],
  ['INR', 'รูปีอินเดีย', 'Indian rupee'],
  ['CHF', 'ฟรังก์สวิส', 'Swiss franc'],
  ['SEK', 'โครนาสวีเดน', 'Swedish krona'],
  ['CAD', 'ดอลลาร์แคนาดา', 'Canadian dollar'],
  ['NZD', 'ดอลลาร์นิวซีแลนด์', 'New Zealand dollar'],
];
