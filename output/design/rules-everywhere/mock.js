/* Mockup · what is left of phase 4 (docs/DATA-SOURCE-AUDIT.md ข้อ 8): the shop's rules in the booking confirmation
   email and on the traveller's booking page, and ready answers the shop lets send themselves (msg.quick_replies
   is_auto_reply, keywords). ?o=A|B, &phone for 375 px. The emails are the real email (server/messages.js) with the
   new part added (email-A.html, email-B.html, made by the scratchpad's mail-mock.mjs). */
import '@gecko-ui-kit/tokens/style.css';
import '@gecko-ui-kit/tokens/page.css';
import '@gecko-ui-kit/components/style.css';
import '@gecko-ui-kit/overlays/style.css';
import '/src/styles.css';
import * as C from '@gecko-ui-kit/components';

const q = new URLSearchParams(location.search), o = q.get('o') || 'A', phone = q.has('phone');
const ic = (n) => C.icon(n);

const RULES = [
  ['droplet', 'น้ำมัน', 'รับรถน้ำมันเต็มถัง คืนเต็มถัง · ขาดคิด ฿40 ต่อ 1/4 ถัง'],
  ['pin', 'ระยะทางและพื้นที่', 'ไม่จำกัดระยะทาง · ออกต่างจังหวัดได้ แจ้งร้านก่อน'],
  ['user', 'อายุผู้ขับขี่', '18 ปีขึ้นไป · รถ 300 cc ขึ้นไป 21 ปีขึ้นไป'],
  ['clock', 'คืนรถช้า', 'ผ่อนผัน 1 ชม. จากนั้น ฿50/ชม. · เกิน 4 ชม. คิด 1 วัน'],
  ['tag', 'ชำระเงินที่ร้าน', 'เงินสด · โอน / พร้อมเพย์ · บัตรเครดิต/เดบิต'],
  ['chat', 'พนักงานพูด', 'ไทย · English'],
];

const OPT = {
  A: { tag: 'แบบ A · ใส่ในส่วนที่มีอยู่', title: 'บอกเฉพาะกฎที่มีผลกับเงิน ในส่วนที่ลูกค้าอ่านอยู่แล้ว',
    sub: 'อีเมลและหน้าการจองเพิ่ม 3 บรรทัด (น้ำมัน คืนช้า วิธีจ่าย) ใต้ "วันรับรถ" พร้อมลิงก์ดูกฎทั้งหมด · ร้านตั้งคำค้นของคำตอบในช่องเดียว คั่นด้วยจุลภาค' },
  B: { tag: 'แบบ B · ส่วน "กฎของร้าน" แยก', title: 'กฎทั้ง 6 เรื่องเป็นส่วนของตัวเอง เหมือนในหน้าร้าน',
    sub: 'อีเมลมีหัวข้อ "กฎของร้าน" และหน้าการจองมีการ์ด "กฎของร้าน" ครบทุกเรื่อง · คำค้นของคำตอบเป็นป้าย เพิ่มทีละคำ มีคำแนะนำ และรายการบอกว่าข้อไหนตอบเอง' },
}[o];

/* ---------- 1. the email ---------- */
const email = () => `<div class="screen"><span class="mk__tag">1 · อีเมลยืนยันการจอง (ส่วนที่ใส่เส้นประคือส่วนใหม่)</span>
  <iframe class="frame" src="./email-${o}.html" title="email" data-email></iframe></div>`;

/* ---------- 2. the traveller's booking page (การจองของฉัน) ---------- */
const checks = () => `<section class="gk-card" style="padding:20px 22px">
  <h2 class="cn-h3" style="margin:0">สิ่งที่ต้องเตรียมวันรับรถ</h2>
  <ul class="cn-checks">
    <li>${ic('card')}<span>บัตรประชาชนหรือพาสปอร์ต และใบขับขี่รถจักรยานยนต์ตัวจริง (ชาวต่างชาติใช้ใบขับขี่สากล)</span></li>
    <li>${ic('key')}<span>หมายเลขการจองและรหัส PIN ด้านบน</span></li>
    <li>${ic('wallet')}<span>เงินมัดจำ ฿1,000 (ได้คืนเมื่อคืนรถ) และค่าเช่า ฿810${o === 'A' ? ' <span class="newl" style="margin:0;padding:1px 6px">จ่ายได้ด้วย เงินสด · โอน / พร้อมเพย์ · บัตรเครดิต/เดบิต</span>' : ''}</span></li>
    <li>${ic('image')}<span>ถ่ายรูปสภาพรถรอบคันร่วมกับพนักงานก่อนออกจากร้าน</span></li>
    ${o === 'A' ? `<li class="newl">${ic('droplet')}<span>คืนรถน้ำมันเต็มถัง ขาดคิด ฿40 ต่อ 1/4 ถัง</span></li>
    <li class="newl">${ic('clock')}<span>คืนช้า: ผ่อนผัน 1 ชม. จากนั้น ฿50/ชม. · เกิน 4 ชม. คิด 1 วัน</span></li>
    <li class="newl">${ic('list')}<span><a style="color:var(--gk-accent-2);font-weight:600;text-decoration:underline">ดูกฎทั้งหมดของร้าน</a> <span class="note">(เปิดหน้าต่างทับหน้านี้ ไม่เปลี่ยนหน้า)</span></span></li>` : ''}
  </ul></section>`;
const rulesCard = () => `<section class="new"><dl class="gk-card cn-rules" style="grid-template-columns:max-content minmax(0,1fr)">
  <div style="border-top:0"><dt style="font-weight:700;font-size:var(--gk-fs-md)">กฎของร้าน</dt><dd class="note">กฎตามวันที่จอง 18 ธ.ค. 2026 · ร้านแก้กฎภายหลังไม่มีผลกับการจองนี้</dd></div>
  ${RULES.map(([i, t, d]) => `<div><dt>${ic(i)}${t}</dt><dd>${d}</dd></div>`).join('')}</dl></section>`;
const trip = () => `<div class="screen"><span class="mk__tag">2 · หน้าการจองของลูกค้า › การจองของฉัน</span>
  <div class="col">${o === 'A' ? `<div class="new">${checks()}</div>` : checks() + rulesCard()}</div></div>`;

/* ---------- 3. the shop's ready answers: send by itself ---------- */
const tok = (t) => `<span class="cn-qr__tok">${t}</span>`;
const list = () => o === 'B' ? `<div class="gk-card card0">
  ${[['รับทราบ', 'รับทราบครับ เตรียมรถไว้ให้ตามที่แจ้งครับ', null], ['ส่งรถถึงที่พัก', `ส่งรถถึงที่พักได้ครับ ค่าบริการ ${tok('ค่าส่งรถ')} แจ้งชื่อที่พักได้เลยครับ`, ['ส่งรถ', 'ที่พัก', 'deliver', 'hotel']],
     ['มัดจำ', `มัดจำ ${tok('มัดจำ')} ต่อคัน คืนเต็มจำนวนตอนคืนรถครับ`, null], ['ที่ตั้งร้าน', `ร้านอยู่ตามแผนที่นี้ครับ ${tok('ลิงก์แผนที่')}`, ['อยู่ไหน', 'ที่ตั้ง', 'where', 'location']]]
    .map(([t, b, k]) => `<div class="qr" style="grid-template-columns:minmax(0,1fr) auto"><div><b>${t}</b> ${k ? `<span class="gk-tag" style="background:var(--gk-accent-soft);color:var(--gk-accent-2)">${ic('send')} ตอบเอง</span>` : ''}<small>${b}</small>${k ? `<small>คำค้น: ${k.join(', ')}</small>` : ''}</div>
      <span class="acts">${C.iconBtn('arrowR', 'เลื่อนขึ้น', { size: 'sm', cls: 'cn-qr__up' })}${C.iconBtn('edit', 'แก้', { size: 'sm' })}</span></div>`).join('')}</div>` : '';
const form = () => `<div class="gk-card drawer ${phone ? 'sheet' : ''}" style="padding:20px 22px">
  <div class="drawer__head"><h3>${o === 'B' ? 'คำตอบสำเร็จรูป' : 'แก้คำตอบ'}</h3>${C.iconBtn('close', 'ปิด', { size: 'sm' })}</div>
  ${list()}
  ${o === 'B' ? '<h3>แก้คำตอบ</h3>' : ''}
  ${C.field('หัวข้อบนปุ่ม', '<input class="gk-input" value="ส่งรถถึงที่พัก">')}
  ${C.field('ข้อความ', '<textarea class="gk-input">ส่งรถถึงที่พักได้ครับ ค่าบริการ {ค่าส่งรถ} แจ้งชื่อที่พักได้เลยครับ</textarea>')}
  <div class="kw"><span class="xs">แทรก:</span>${['เวลาเปิด', 'เวลาปิด', 'มัดจำ', 'ค่าส่งรถ', 'แผนที่'].map((t) => C.btn(t, { variant: 'ghost', attrs: 'data-s="sm"' })).join('')}</div>
  <div class="preview"><span class="xs">ลูกค้าจะเห็น</span>ส่งรถถึงที่พักได้ครับ ค่าบริการ ฿100 แจ้งชื่อที่พักได้เลยครับ</div>
  <div class="new" style="display:grid;gap:10px;padding:12px 14px">
    <label class="inl">${C.sw(true, 'ส่งให้ลูกค้าเอง')}<b>ส่งให้ลูกค้าเองเมื่อร้านเปิดตอบอัตโนมัติ</b></label>
    ${o === 'A'
      ? C.field('เมื่อข้อความลูกค้ามีคำว่า', '<input class="gk-input" value="ส่งรถ, ที่พัก, deliver, hotel">', 'คั่นแต่ละคำด้วยจุลภาค ไม่สนตัวพิมพ์เล็กใหญ่')
      : `${C.field('เมื่อข้อความลูกค้ามีคำว่า', `<div class="kw">${['ส่งรถ', 'ที่พัก', 'deliver', 'hotel'].map((k) => `<span class="gk-chip" aria-pressed="true">${k} ${ic('close')}</span>`).join('')}<input class="gk-input" placeholder="พิมพ์คำแล้วกด Enter" style="width:180px"></div>`)}
         <div class="kw"><span class="xs">คำแนะนำ:</span>${['โรงแรม', 'รีสอร์ต', 'pick up'].map((k) => `<span class="gk-chip">+ ${k}</span>`).join('')}</div>`}
    <p class="note">คำตอบที่ร้านตั้งเองมาก่อนคำตอบจากข้อมูลร้าน · ถ้าตรงหลายข้อ ส่งข้อที่อยู่บนสุด</p>
  </div>
  <div class="bar"><span></span><span class="l">${C.btn('ลบ', { variant: 'ghost' })}${C.btn('บันทึก', { variant: 'primary' })}</span></div></div>`;
const chat = () => `<div class="gk-card card0"><div class="bubs">
  <div class="bub">Can you deliver to my hotel? It's near Maya mall</div>
  <div class="bub me"><small>${ic('send')} ตอบอัตโนมัติ · นิมมาน วีลส์</small>ส่งรถถึงที่พักได้ครับ ค่าบริการ ฿100 แจ้งชื่อที่พักได้เลยครับ</div>
  <div class="bub">Do you speak Chinese?</div>
  <div class="bub me"><small>${ic('send')} ตอบอัตโนมัติ · จากกฎของร้าน (ทำแล้ว)</small>Our staff speak Thai, English.</div></div></div>`;
const replies = () => `<div class="screen"><span class="mk__tag">3 · ร้าน › ข้อความ › จัดการคำตอบสำเร็จรูป</span>${form()}</div>
  <div class="screen"><span class="mk__tag">4 · สิ่งที่ลูกค้าเห็นในแชท</span>${chat()}</div>`;

const both = `<div class="gk-card" style="padding:14px 18px;display:grid;gap:6px">
  <b>เหมือนกันทั้งสองแบบ</b>
  <span class="mut">• กฎในอีเมลและหน้าการจองคือ <b>กฎ ณ วันที่จอง</b> เก็บสำเนาไว้กับการจอง ร้านแก้กฎภายหลังไม่เปลี่ยนการจองเดิม และค่าน้ำมัน/ค่าคืนช้าตอนรับรถคืนคิดจากสำเนานี้</span>
  <span class="mut">• อีเมลภาษาอังกฤษใช้คำแปลชุดเดียวกับหน้าร้าน</span>
  <span class="mut">• ตอบอัตโนมัติจากกฎร้าน (น้ำมัน ระยะทาง อายุ คืนช้า วิธีจ่าย ภาษา) ทำเสร็จแล้ว ไม่ต้องเลือก</span></div>`;

document.getElementById('root').innerHTML = `<div class="${phone ? 'phone' : ''}"><div class="mk">
  <span class="mk__tag">${OPT.tag}</span>
  <div><div class="mk__title">${OPT.title}</div><p class="mut">${OPT.sub}</p></div>
  ${both}
  ${phone ? `${email()}${trip()}${replies()}` : `<div class="grid2"><div class="col">${email()}</div><div class="col">${trip()}${replies()}</div></div>`}
</div></div>`;
C.bindAll?.(document); C.animateBits?.(document);
const f = document.querySelector('[data-email]');
f.addEventListener('load', () => { f.style.height = `${f.contentDocument.documentElement.scrollHeight + 4}px`; });
