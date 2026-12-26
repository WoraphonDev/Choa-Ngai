/* The chat's room, the same for a traveller and a shop: the kit's chat with what this site adds. Words that stand in for
   something hidden read in the visit's language, Google Maps links open, pictures show in place, and a message that did not
   go says so and can be sent again (bug S-0365): it is only "sent" once the server has kept it. */
import * as C from '@gecko-ui-kit/components';
import { lightbox, toast } from '@gecko-ui-kit/overlays';
import { HIDDEN_CONTACT, HIDDEN_IMAGE, HIDDEN_LINK } from './data/chat-words.js';
import { BRAND, esc, icon } from './ui.js';
import { errorText } from './error-words.js';
import { T } from './i18n.js';
import { SETTINGS } from './config.js';

const WORDS = [[HIDDEN_CONTACT, T('[ช่องทางติดต่อจะแสดงเมื่อจ่ายค่าจองแล้ว]')], [HIDDEN_LINK, T('[ซ่อนลิงก์เพื่อความปลอดภัย]')], [HIDDEN_IMAGE, T('[ซ่อนรูป เพราะไม่มีการจองที่ยืนยันกับร้านนี้]')]];
export const chatText = (text) => WORDS.reduce((s, [th, here]) => s.replaceAll(th, here), String(text ?? ''));
/** a message in one line, for the list of conversations */
export const chatPreview = (m) => (m.image ? T('ส่งรูป') : chatText(m.text));
/** the usual trick is a made-up payment page sent in the shop's name (KickRent 3.13) */
export const safePay = () => T('{brand} และร้านจะไม่ขอให้จ่ายเงินหรือกรอกบัตรผ่านแชต LINE หรือ WhatsApp', { brand: BRAND });
/** the line over the chat: what is hidden before a booking is confirmed, or from the shop once the days after the return are over
    (one side may still read the other), and that nobody asks for money here. side: who reads it */
export const chatNote = (side, { open, sendOpen }) => {
  const n = SETTINGS['booking.contact_days'];
  const hidden = !open && !sendOpen ? T('เบอร์โทร LINE อีเมล ลิงก์ และรูป ส่งถึงกันได้หลังการจองยืนยัน')
    : side === 'guest' && !sendOpen ? T('คืนรถเกิน {n} วันแล้ว ร้านไม่เห็นเบอร์โทร LINE อีเมล และรูปของคุณในแชตนี้', { n })
    : side === 'shop' && !open ? T('คืนรถเกิน {n} วันแล้ว เบอร์โทร LINE อีเมล และรูปของลูกค้าจึงถูกซ่อน', { n }) : '';
  return `<p class="cn-chat__safe">${icon('lock')}<span>${hidden ? `${hidden} · ` : ''}${esc(safePay())}</span></p>`;
};

/* the server lets no other link through; asked again here, as a message from before 0096 is shown as it was typed */
const MAPS = /https:\/\/(?:maps\.app\.goo\.gl\/[\w-]+|goo\.gl\/maps\/[\w-]+|maps\.google\.com\/[^\s<>"'\u0e00-\u0e7f]*|(?:www\.)?google\.(?:com|co\.th)\/maps[/?][^\s<>"'\u0e00-\u0e7f]*)/g;
const linked = (html) => html.replace(MAPS, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
const SAY = { chat_images_closed: () => T('ส่งรูปได้หลังการจองยืนยัน'), too_many_messages: () => T('ส่งข้อความถี่เกินไป รอสักครู่แล้วส่งใหม่'), not_an_image: () => T('ไฟล์นี้ไม่ใช่รูป'), image_too_small: () => T('รูปเล็กเกินไป'), file_too_large: () => T('ไฟล์ใหญ่เกิน 15 MB') };

/**
 * chatRoom(el, { me, people, messages: [{ id, from, text, time, image }], time, canSendImages,
 *   send(text, key) → the message as kept { id, text, time }     sendImage(file, key) → the same with image
 *   closed: why nothing can be sent, in place of the box to write in
 *   imageOf(id) → an object URL, onSent(message) })
 */
export function chatRoom(el, { me, people, messages, time, canSendImages = false, closed = '', send, sendImage, imageOf, onSent }) {
  const urls = new Set();
  let dead = false, picked = null;   // picked: the picture on its way into the room
  const row = (id) => [...el.querySelectorAll('.gk-chat__row')].find((r) => r.dataset.id === String(id));
  const picture = (m) => {
    const box = row(m.id)?.querySelector('.gk-chat__text'); if (!box) return;
    box.innerHTML = `<span class="cn-chat__pic is-loading">${icon('image')}</span>`;
    imageOf(m.id).then((url) => {
      if (dead) { URL.revokeObjectURL(url); return; }
      urls.add(url);
      box.innerHTML = `<button type="button" class="cn-chat__pic" aria-label="${esc(T('ดูรูป'))}"><img src="${url}" alt="${esc(T('รูปในแชต'))}"></button>`;
      box.firstElementChild.addEventListener('click', (e) => lightbox([{ src: url, alt: T('รูปในแชต'), from: e.currentTarget }]));
      room.scrollToEnd();
    }).catch(() => { if (!dead) box.textContent = T('เปิดรูปไม่ได้'); });
  };
  const dress = (m) => {
    if (m.image) { picture(m); return; }
    const box = row(m.id)?.querySelector('.gk-chat__text'); if (box) box.innerHTML = linked(esc(chatText(m.text)).replace(/\n/g, '<br>'));
  };
  const room = C.chat(el, {
    me, people, time,
    messages: messages.map((m) => ({ ...m, text: m.image ? T('ส่งรูป') : chatText(m.text) })),
    onSend: async (text, m) => {
      m.key ||= newKey();   // sent again with the same key, a message is kept once
      if (picked) { m.file = picked; picked = null; }
      try {
        const got = m.file ? await sendImage(m.file, m.key) : await send(text, m.key);
        setTimeout(() => { if (!dead) { dress(got); onSent?.(got); } });   // once the kit has given the bubble its id
        return { id: got.id, time: new Date(got.time) };
      } catch (e) {
        const why = SAY[e?.code]?.() || errorText(e) || T('ส่งไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วกดส่งอีกครั้ง');
        if (!dead) toast(why, { warn: true });
        throw e;
      }
    },
  });
  messages.forEach(dress);
  /* nobody reads it any more: what was said stays, and why there is no box to write in */
  if (closed) {
    const form = el.querySelector('.gk-chat__compose');
    form.insertAdjacentHTML('beforebegin', `<p class="cn-chat__safe" data-closed>${icon('info')}<span>${esc(closed)}</span></p>`);
    form.style.display = 'none';
  } else if (canSendImages) {
    const form = el.querySelector('.gk-chat__compose'), input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*', hidden: true });
    form.insertAdjacentHTML('afterbegin', `<button type="button" class="cn-chat__attach" aria-label="${esc(T('ส่งรูป'))}">${icon('image')}</button>`);
    form.append(input);
    form.querySelector('.cn-chat__attach').addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const file = input.files[0]; input.value = ''; if (!file) return;
      if (file.size > 15 * 1024 * 1024) { toast(SAY.file_too_large(), { warn: true }); return; }
      picked = file; room.send(T('ส่งรูป'));
    });
  }
  return {
    add: (m) => { room.add({ ...m, text: m.image ? T('ส่งรูป') : chatText(m.text), time: new Date(m.time) }); dress(m); },
    send: (text) => room.send(text), status: room.status, typing: room.typing,
    destroy: () => { dead = true; urls.forEach((u) => URL.revokeObjectURL(u)); room.destroy(); },
  };
}
/** what is being written in a box: the text, where the cursor is or what is picked, and whether the keyboard is in it → put(box): the same in the one drawn after it */
export function writing(box, doc = document) {
  if (!box) return { put() {} };
  const { value, selectionStart: from, selectionEnd: to, selectionDirection: way, scrollTop } = box, here = doc.activeElement === box;
  return { put(now) {
    if (!now) return;
    if (value) { now.value = value; now.dispatchEvent(new Event('input', { bubbles: true })); }
    if (here) now.focus({ preventScroll: true });
    if (value && from != null) { now.setSelectionRange(from, to, way || 'none'); now.scrollTop = scrollTop; }
  } };
}
/**
 * A conversation left open while what may be read in it changes (a booking paid, cancelled, moved; the other side writing): read again
 * when the tab is looked at and every `every` ms, and drawn again only when something in it is different.
 *   read() → { open, sendOpen, messages } as kept now, or null · sync(): asks the server · redraw(): draws the page again
 *   seen(): what is in it has been read, told whenever it is looked at with something new in it
 * → { sending(promise): a message of one's own on its way, which the room draws itself; stop() }
 * What was typed and not sent stays in its box with the cursor where it was, and while a word is being put together (Thai, Chinese, Japanese
 * keyboards) nothing is drawn: it is once the word is done.
 */
export function keepChat({ store, read, sync, redraw, seen = () => {}, every = 30_000 }) {
  const snap = () => { const r = read(); return r && { open: !!r.open, sendOpen: !!r.sendOpen, said: new Map(r.messages.map((m) => [m.id, m.text])) }; };
  let was = snap(), gone = false, busy = 0, asking = false, timer = 0, composing = false;
  const box = () => document.querySelector('#cn-chat .gk-chat__compose textarea, #cn-chat .gk-chat__compose input:not([type=file])');
  const again = () => {
    const was0 = writing(box());
    stop(); redraw();
    was0.put(box());
  };
  /* own: only what one has just written is new */
  const check = (own = false) => {
    if (gone || busy || composing) return;
    if (document.visibilityState === 'visible') seen();
    const now = snap(); if (!was || !now) { was = now; return; }
    const other = now.open !== was.open || now.sendOpen !== was.sendOpen || [...was.said].some(([id, text]) => now.said.has(id) && now.said.get(id) !== text);
    if (other || (!own && [...now.said.keys()].some((id) => !was.said.has(id)))) { again(); return; }
    was = now;
  };
  const look = async () => {
    if (gone || asking || document.visibilityState !== 'visible') return;
    asking = true; try { await sync(); } catch { /* the next look tries again */ } finally { asking = false; }
  };
  const off = store.on(() => check());
  const compose = (e) => { if (e.target !== box()) return; composing = e.type === 'compositionstart'; if (!composing) setTimeout(check); };
  const stop = () => { gone = true; off?.(); clearInterval(timer); ['compositionstart', 'compositionend'].forEach((k) => document.removeEventListener(k, compose)); document.removeEventListener('visibilitychange', look); };
  document.addEventListener('visibilitychange', look);
  ['compositionstart', 'compositionend'].forEach((k) => document.addEventListener(k, compose));
  timer = setInterval(look, every); look();
  return { stop, sending: async (sent) => { busy++; try { return await sent; } finally { setTimeout(() => { busy--; check(true); }, 50); } } };
}
const newKey = () => { const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  return [...b].map((x, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + x.toString(16).padStart(2, '0')).join(''); };
