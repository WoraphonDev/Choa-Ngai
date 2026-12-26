/* Where the owner puts the keys of Beam's trial system, by hand and in Thai (keys.mjs keeps them):  node scripts/beam-playground/paste.mjs
   opened by a double click on a file outside the repository. Asked for one by one, not shown, tried at once, and not kept unless they are the trial system's. */
import { fileURLToPath } from 'node:url';
import { fileOf, odd, readKeys, removeKeys, saveKeys, tidy, tryKeys } from './keys.mjs';
import { Stopped, createTerminal } from './terminal.mjs';

export const WHY = {
  live: ['นี่คือกุญแจของระบบจริง ไม่ใช่ระบบทดลอง จึงไม่เก็บไว้', 'ระบบจริงใช้เงินจริง กุญแจจริงต้องอยู่บนเครื่องเซิร์ฟเวอร์จริงเท่านั้น', 'ให้เปิด playground-lighthouse.beamcheckout.com (มีคำว่า playground นำหน้า) แล้วคัดลอกใหม่'],
  wrong: ['Beam ไม่รู้จักกุญแจคู่นี้ จึงไม่เก็บไว้', 'ตรวจว่าคัดลอกมาครบ รหัสร้านค้ากับ API Key เป็นของบัญชีเดียวกัน และ API Key ยังเปิดใช้อยู่'],
  unsure: ['ระบบทดลองของ Beam ไม่รู้จักกุญแจคู่นี้ และตอนนี้ยังตรวจไม่ได้ว่าเป็นของระบบจริงหรือไม่ จึงไม่เก็บไว้', 'ตรวจว่าคัดลอกจาก playground-lighthouse.beamcheckout.com แล้วลองใหม่'],
  not_allowed: ['Beam รู้จักกุญแจนี้ แต่ยังไม่ให้ใช้ จึงไม่เก็บไว้', 'ถาม Beam ทาง LINE @beamcheckout ว่าบัญชีทดลองต้องเปิดสิทธิ์อะไรเพิ่ม'],
  account: ['บัญชีทดลองนี้ยังใช้งานไม่ได้ จึงไม่เก็บไว้', 'ดูในหน้า Lighthouse ว่ายังต้องทำขั้นไหน หรือถาม Beam ทาง LINE @beamcheckout'],
  busy: ['Beam ให้รอสักครู่ จึงยังไม่ได้ตรวจและยังไม่เก็บ', 'รอ 1 นาที แล้วลองใหม่'],
  no_answer: ['ติดต่อ Beam ไม่ได้ จึงยังไม่ได้ตรวจและยังไม่เก็บ', 'ตรวจอินเทอร์เน็ต แล้วลองใหม่'],
  strange: ['Beam ตอบมาในแบบที่ระบบไม่รู้จัก จึงยังไม่เก็บ', 'แจ้งฟรายเดย์ว่าตรวจกุญแจแล้วได้ข้อความนี้'],
};
const LOOK = { merchantId: 'รหัสร้านค้าไม่ครบหรือมีตัวแปลก', apiKey: 'API Key ไม่ครบหรือมีตัวแปลก', webhookKey: 'HMAC Key ไม่ครบหรือมีตัวแปลก' };

export async function paste({ term, env = process.env, fetch }) {
  const { say, ask, secret } = term, said = (why) => { const [first, ...rest] = WHY[why]; say('', `✗ ${first}`, ...rest.map((l) => `  ${l}`)); };
  const taken = async (question) => { const x = tidy(await secret(question)); say(x ? `  รับแล้ว ${x.length} ตัว` : '  ยังไม่ได้วางอะไร'); return x; };
  const check = async (k) => { say('', 'กำลังถาม Beam (ไม่มีเงินขยับ)…'); const r = await tryKeys(k, { fetch }); if (r.ok) say('✓ ใช้ได้ เป็นกุญแจของระบบทดลอง'); else said(r.why); return r.ok; };
  const both = async () => {
    say('', '1. รหัสร้านค้า (Merchant ID)', '   เปิด playground-lighthouse.beamcheckout.com แล้วไปที่ Settings › โปรไฟล์ร้านค้า (Merchant Profile)', '   กดคัดลอกที่ "รหัสร้านค้า"');
    const merchantId = await taken('   วางตรงนี้แล้วกด Enter (จะไม่ขึ้นบนจอ): ');
    say('', '2. API Key', '   เมนู Developers › แท็บ API Keys › กด Create API Key ตั้งชื่ออะไรก็ได้ แล้วกด Show เพื่อคัดลอก');
    const apiKey = await taken('   วางตรงนี้แล้วกด Enter (จะไม่ขึ้นบนจอ): ');
    const k = { merchantId, apiKey, webhookKey: '' }, bad = odd(k); if (bad) { say('', `✗ ${LOOK[bad]} ยังไม่ได้เก็บอะไร ลองคัดลอกใหม่`); return false; }
    if (!await check(k)) return false;
    const old = readKeys(env); saveKeys({ ...k, webhookKey: old?.merchantId === merchantId ? old.webhookKey : '' }, env);
    say('✓ เก็บกุญแจไว้ในเครื่องนี้แล้ว อ่านได้เฉพาะบัญชีของคุณบนเครื่องนี้', `  ที่เก็บ: ${fileOf(env)}`, '', 'ขั้นต่อไป: ดับเบิลคลิก "ลอง Beam ทดลอง.command"'); return true;
  };
  say('วางกุญแจของระบบทดลอง Beam', 'ใช้กุญแจจาก playground-lighthouse.beamcheckout.com เท่านั้น ไม่ใช่ของระบบจริง');
  for (;;) {
    const had = readKeys(env); let what = '1';
    if (had) {
      say('', 'มีกุญแจเก็บไว้แล้ว ต้องการทำอะไร', '  1 = วางกุญแจใหม่แทนของเดิม', '  2 = ตรวจว่ากุญแจที่เก็บไว้ยังใช้ได้', '  3 = ลบกุญแจออกจากเครื่องนี้', '  Enter = ปิด');
      what = await ask('เลือก: '); if (!what) return;
    }
    if (what === '1') { if (await both()) return; } else if (what === '2') await check(had);
    else if (what === '3') { if ((await ask('พิมพ์ ลบ เพื่อยืนยัน: ')) === 'ลบ') { removeKeys(env); say('✓ ลบออกจากเครื่องนี้แล้ว ถ้าไม่ใช้อีก ให้ลบ API Key ในหน้า Lighthouse ด้วย'); return; } say('ไม่ได้ลบ'); } else say('พิมพ์ 1, 2 หรือ 3');
    if (!had && (await ask('\nลองใหม่ไหม (Enter = ลองใหม่, n = ปิด): ')).toLowerCase() === 'n') return;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const term = createTerminal();
  try { await paste({ term }); } catch (e) { if (!(e instanceof Stopped)) { term.say('', `ทำต่อไม่ได้ (${e?.code ?? e?.name ?? 'error'}) แจ้งฟรายเดย์`); process.exitCode = 1; } else term.say('', 'หยุดแล้ว'); } finally { term.close(); }
}
