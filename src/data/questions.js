/* Sample questions travellers asked the demo shops, with the shop's answer (the shops are made up). They follow what each
   shop offers, so an answer never contradicts the shop's page. Used by the seed (db/seed/demo.sql, shop.questions) and by
   the sample-data mode. Each question is in Thai or English, as a traveller would write it; the shop answers in the same. */
import { addDays, iso } from './catalog.js';

/* [facility (or '' for every shop), Thai question, Thai answer, English question, English answer]; {open}/{close} = hours */
const POOL = [
  ['port', 'รับรถที่สนามบินได้ไหมครับ เครื่องลงประมาณสามทุ่ม', 'ได้ครับ ร้านส่งรถที่สนามบินและท่าเรือ ส่งเลขเที่ยวบินในแชตไว้ล่วงหน้า พนักงานจะรอที่ทางออกครับ',
    'Can you deliver the bike to the airport? My flight lands around 9pm.', 'Yes, we deliver to the airport and the pier. Send us your flight number in the chat and we will meet you at arrivals.'],
  ['nopassport', 'ต้องทิ้งพาสปอร์ตไว้ที่ร้านไหมคะ', 'ไม่ต้องค่ะ ร้านถ่ายสำเนาพาสปอร์ตและเก็บเงินมัดจำเป็นเงินสด คืนเต็มจำนวนตอนคืนรถค่ะ',
    'Do I have to leave my passport at the shop?', "No. We take a copy of your passport and a cash deposit, which you get back in full when you return the bike."],
  ['late', 'คืนรถหลังร้านปิดได้ไหม เที่ยวบินกลับตีหนึ่ง', 'ได้ครับ นัดเวลาในแชตไว้ก่อน พนักงานจะมารับรถคืนให้ ไม่มีค่าใช้จ่ายเพิ่มครับ',
    'Can I return the bike after closing time? My flight home is at 1am.', 'Yes. Arrange a time with us in the chat and someone will meet you. There is no extra charge.'],
  ['card', 'จ่ายค่าเช่าด้วยบัตรเครดิตได้ไหม', 'ได้ครับ รับ Visa และ Mastercard ที่ร้าน ส่วนเงินมัดจำรับเป็นเงินสดหรือโอนครับ',
    'Can I pay the rental with a credit card?', 'Yes, we take Visa and Mastercard at the shop. The deposit is cash or bank transfer.'],
  ['rain', 'มีเสื้อกันฝนให้ไหมคะ', 'มีค่ะ ให้เสื้อกันฝนฟรีทุกคัน ใส่ไว้ใต้เบาะให้แล้วค่ะ',
    'Do you have rain jackets?', "Yes, every bike comes with a free rain poncho. It's under the seat."],
  ['luggage', 'ฝากกระเป๋าเดินทางไว้ที่ร้านระหว่างเช่าได้ไหม', 'ได้ครับ ฝากได้ฟรีตลอดระยะเวลาเช่า ร้านมีห้องเก็บของที่ล็อกได้ครับ',
    'Can I leave my suitcase at the shop while I ride?', 'Yes, free for as long as you rent. We have a locked storage room.'],
  ['', 'ต้องมีใบขับขี่สากลไหมครับ', 'ต้องมีครับ ใบขับขี่รถจักรยานยนต์ของไทย หรือใบขับขี่สากล (IDP) ที่มีหมวดรถจักรยานยนต์ ถ้าไม่มีประกันจะไม่คุ้มครองครับ',
    'Do I need an international driving permit?', 'Yes: a Thai motorcycle licence, or an IDP with the motorcycle category. Without one the insurance does not cover you.'],
  ['', 'ร้านเปิดกี่โมงคะ รับรถเช้ามากได้ไหม', 'ร้านเปิด {open}–{close} น. ค่ะ ถ้าต้องการรับก่อนเวลาเปิด ทักแชตมานัดก่อนได้ค่ะ',
    'What time do you open? Can I pick up very early?', 'We are open {open}–{close}. For an earlier pick-up, message us and we will try to arrange it.'],
  ['', 'มีหมวกกันน็อกให้กี่ใบ', 'ให้ 2 ใบต่อคันครับ ทำความสะอาดทุกครั้งที่คืน ถ้าต้องการหมวกเต็มใบแจ้งได้ครับ',
    'How many helmets do I get?', 'Two per bike, cleaned after every rental. Full-face helmets are available if you ask.'],
];

const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** two or three answered questions for a shop: { id, q, a, lang, askedAt, answeredAt }, newest answer first */
export function sampleQuestions(shop) {
  const fit = POOL.filter(([f]) => !f || shop.facilities.includes(f)), h = hash(shop.id), n = 2 + (h % 2);
  const pick = [...fit].sort((a, b) => hash(shop.id + a[1]) - hash(shop.id + b[1])).slice(0, n);
  const fill = (s) => s.replace('{open}', shop.open).replace('{close}', shop.close);
  return pick.map(([, qTh, aTh, qEn, aEn], i) => {
    const en = (h >>> i) % 3 === 0, asked = addDays(new Date(), -(8 + ((h >>> (i + 2)) % 50) + i * 9));
    return { id: `sq-${shop.id}-${i}`, q: en ? qEn : qTh, a: fill(en ? aEn : aTh), lang: en ? 'en' : 'th',
      askedAt: `${iso(asked)}T09:00:00+07:00`, answeredAt: `${iso(asked)}T${String(10 + (i % 8)).padStart(2, '0')}:30:00+07:00` };
  }).sort((a, b) => b.answeredAt.localeCompare(a.answeredAt));
}
