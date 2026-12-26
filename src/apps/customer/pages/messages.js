/* ข้อความ (#/messages/<shop>) — talk to a rental shop before and during a rental. Ported from KheePai's messages.js;
   here the other side is a shop, and the demo replies are worked out from that shop's own facts. */
import * as C from '@gecko-ui-kit/components';
import { cityOf, hoursLine, addonsOf } from '../../../data/catalog.js';
import { store, MY_SHOP } from '../../../store.js';
import { loginGate, needsLogin } from '../../../login.js';
import { baht, icon, esc, dShort } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { linkTo } from '../../shell.js';
import { chatNote, chatPreview, chatRoom, keepChat } from '../../../chat-room.js';
import { autoAnswer, AUTO_ACK } from '../../../data/auto-reply.js';
import { thaiClock } from '../../../thai-time.js';

const TONES = ['teal', 'amber', 'sky', 'rose', 'green', 'violet', 'indigo', 'slate'];
/** a shop as a person in the chat */
export const shopPerson = (shop) => ({ name: shop.name, tone: TONES[[...shop.id].reduce((n, c) => n + c.charCodeAt(0), 0) % TONES.length] });

/* what the shop answers in this demo: its own hours, deposit, delivery and cancellation terms (the same list the API answers with) */
const replyFor = (shop, text) => autoAnswer({ ...shop, addons: addonsOf(shop), manyPlans: store.manyPlans() }, text, T, baht) ?? T(AUTO_ACK);   // the shop's own add-on prices

function threadsList() {
  const t = store.threads();
  return Object.keys(t).map((id) => ({ shop: store.shop(id), last: t[id][t[id].length - 1] })).filter((x) => x.shop)
    .sort((a, b) => new Date(b.last?.time || 0) - new Date(a.last?.time || 0));
}
const openId = (route) => route?.params?.shop || '';

export default {
  head: () => ({ title: T('ข้อความ'), sub: T('คุยกับร้านเช่าเรื่องจุดรับรถ เวลา เอกสาร และรายละเอียดอื่นๆ') }),
  body: (sub, app, route) => {
    if (needsLogin()) return loginGate(T('ข้อความของคุณ'));
    if (store.remote && store.chatsStale()) return `<div data-stale><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`;   // a booking just changed: nothing is shown as it was before
    let id = openId(route);
    if (id && store.shop(id)) store.thread(id);   // a first message to a new shop: the thread exists from now on
    const list = threadsList();
    if (!id && list.length && innerWidth > 760) id = list[0].shop.id;
    const shop = id && store.shop(id);
    const trip = shop && store.bookings().find((b) => b.shopId === shop.id && ['confirmed', 'riding'].includes(b.status));
    return `<div class="cn-inbox ${shop ? 'has-open' : ''}">
      <nav class="gk-card cn-inbox__list" aria-label="${T('บทสนทนา')}">
        ${list.length ? list.map(({ shop: s, last }) => `<a href="#/messages/${s.id}" class="cn-thread ${s.id === id ? 'is-on' : ''}" data-shop="${s.id}" ${s.id === id ? 'aria-current="true"' : ''}>
          ${C.av(shopPerson(s), '', true)}<span><b>${esc(s.name)}</b><small>${last ? (last.from === 'me' ? T('คุณ: ') : '') + esc(chatPreview(last)) : T('เริ่มบทสนทนา')}</small></span>
          <span class="cn-thread__meta">${last ? `<small>${dShort(last.time)}</small>` : ''}${s.id !== id && store.unread(s.id) ? C.badge(store.unread(s.id)) : ''}</span></a>`).join('') : C.empty('chat', T('ยังไม่มีข้อความ'), T('ทักร้านได้จากหน้าร้านหรือหน้าการจอง'))}
      </nav>
      <section class="gk-card cn-inbox__chat">
        ${shop ? `<header class="cn-chat__head"><a class="gk-iconbtn cn-chat__back" href="#/messages" aria-label="${T('กลับไปรายการข้อความ')}">${icon('chevL')}</a>
            ${C.cell(shopPerson(shop), `${shop.area}, ${cityOf(shop.city).name} · ${hoursLine(shop)}`)}
            <span class="cn-chat__links">${trip ? `<a class="gk-btn gk-btn--sm" href="#/trips/${trip.id}">${icon('calendar')}<span>${T('การจอง {ref}', { ref: esc(trip.id) })}</span></a>` : ''}<a class="gk-btn gk-btn--sm gk-btn--ghost" href="#/search/${shop.id}">${icon('store')}<span>${T('หน้าร้าน')}</span></a></span></header>
          <p class="cn-chat__demo">${icon('info')}${store.remote ? (store.canManage(shop.id) ? `${T('คุณเป็นพนักงานร้านนี้: ตอบข้อความนี้ได้ที่')} <a href="${linkTo('partner', 'inbox')}">${T('เว็บสำหรับร้าน › ข้อความ')}</a>` : T('ข้อความส่งถึงพนักงานของร้าน ร้านจะตอบกลับในเวลาทำการ'))
            : shop.id === MY_SHOP ? `${T('ร้านนี้คือร้านตัวอย่างฝั่งพาร์ตเนอร์: ตอบข้อความนี้ได้ที่')} <a href="${linkTo('partner', 'inbox')}">${T('เว็บสำหรับร้าน › ข้อความ')}</a>${store.autoReply() ? T(' (เปิดตอบอัตโนมัติอยู่)') : ''}` : T('เดโม: ร้านอื่นตอบอัตโนมัติจากข้อมูลของร้าน ลองถามเรื่องส่งรถ มัดจำ เวลาเปิด หรือการยกเลิก')}</p>
          ${store.remote ? chatNote('guest', store.chatOpen(shop.id)) : ''}<div id="cn-chat"></div>`
          : C.empty('chat', T('เลือกบทสนทนา'), T('เลือกร้านทางซ้ายเพื่อเริ่มคุย'))}
      </section>
    </div>`;
  },
  mount(el, sub, app) {
    const stale = el.querySelector('[data-stale]');
    if (stale) {
      let gone = false;
      const ask = () => store.sync('threads').then(() => {
        if (gone) return;
        if (!store.chatsStale()) { app.refresh(); return; }
        stale.innerHTML = `<p>${T('โหลดไม่ได้ ลองใหม่อีกครั้ง')}</p>${C.btn(T('ลองอีกครั้ง'), { attrs: 'data-again' })}`;
      });
      stale.addEventListener('click', (e) => { if (e.target.closest('[data-again]')) ask(); });
      ask();
      return () => { gone = true; };
    }
    const id = el.querySelector('.cn-thread.is-on')?.dataset.shop; if (!id) return;
    const shop = store.shop(id); store.markRead(id);
    let timer;
    const preview = (m) => { const sm = el.querySelector('.cn-thread.is-on > span small'); if (sm) sm.textContent = (m.from === 'me' ? T('คุณ: ') : '') + chatPreview(m); };
    const room = store.remote ? remoteRoom() : C.chat(el.querySelector('#cn-chat'), {
      me: 'me', people: { me: { name: T('คุณ'), tone: 'indigo' }, [id]: shopPerson(shop) },
      messages: store.thread(id).map((m) => ({ ...m, time: new Date(m.time) })),
      time: (d) => thaiClock(d),
      onSend: async (text) => {
        await new Promise((r) => setTimeout(r, 300));
        const m = { id: 'u' + Date.now(), from: 'me', text, time: new Date().toISOString(), status: 'sent' };
        store.addMessage(id, m); preview(m);
        clearTimeout(timer);
        /* the partner's own shop: the message waits in its inbox; a person answers (unless it turned on automatic replies) */
        if (id === MY_SHOP) { store.bumpPartnerInbox('me'); if (!store.autoReply()) return { id: m.id, time: new Date(m.time) }; }
        timer = setTimeout(() => {
          room.typing(shop.name);
          timer = setTimeout(() => {
            room.typing(false);
            const reply = { id: 'r' + Date.now(), from: id, text: replyFor(shop, text), time: new Date().toISOString() };
            store.addMessage(id, reply); preview(reply); room.add({ ...reply, time: new Date(reply.time) }); room.status(m.id, 'read');
          }, 1500);
        }, 600);
        return { id: m.id, time: new Date(m.time) };
      },
    });
    /* on the API the shop's own staff answer; nothing is made up here (only the shop's own automatic replies) */
    function remoteRoom() {
      const sent = ({ message: m, reply }) => {
        if (reply) {   // the shop turned on automatic replies: the answer came back with the message
          clearTimeout(timer);
          timer = setTimeout(() => {
            room.typing(shop.name);
            timer = setTimeout(() => { room.typing(false); preview(reply); room.add(reply); room.status(m.id, 'read'); store.markRead(id); }, 900);
          }, 400);
        }
        return m;
      };
      return chatRoom(el.querySelector('#cn-chat'), {
        me: 'me', people: { me: { name: T('คุณ'), tone: 'indigo' }, [id]: shopPerson(shop) }, canSendImages: store.chatOpen(id).sendOpen,
        messages: store.thread(id).map((m) => ({ ...m, time: new Date(m.time) })),
        time: (d) => thaiClock(d),
        send: async (text, key) => sent(await keep.sending(store.writeTo(id, text, key))), sendImage: async (file, key) => sent(await keep.sending(store.sendPicture(id, file, key))),
        imageOf: store.chatPicture, onSent: preview,
      });
    }
    const keep = store.remote ? keepChat({ store, read: () => ({ ...store.chatOpen(id), messages: store.thread(id) }), sync: () => store.sync('threads'), seen: () => store.markRead(id), redraw: () => app.refresh() }) : null;
    return () => { keep?.stop(); clearTimeout(timer); room?.destroy(); };
  },
};
