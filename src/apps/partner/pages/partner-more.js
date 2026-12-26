/* จัดการร้าน › ข้อความ and › โปรโมตร้าน — the two things a shop does on a booking site besides bikes and prices:
   answer guests (the extranet inbox), and decide how much visibility to buy (Preferred programme, sponsored places). */
import * as C from '@gecko-ui-kit/components';
import { toast } from '@gecko-ui-kit/overlays';
import { mountQuickReplies } from '../quick-replies.js';
import { chatNote, chatPreview, chatRoom, keepChat } from '../../../chat-room.js';
import { store, MY_SHOP } from '../../../store.js';
import { baht, icon, esc, dShort, dTime } from '../../../ui.js';
import { COMMISSION, SETTINGS } from '../../../config.js';
import { T } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';
import { criteriaHTML, lateHTML } from '../../../badge-view.js';
import { thaiClock } from '../../../thai-time.js';

const shop = () => store.shop(MY_SHOP);
const pct = (x) => `${+(x * 100).toFixed(2)}%`;
/* what the API says when it will not save (0029) */
const SAY = { owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้าน'), bid_out_of_range: T('ราคาต่อคลิกอยู่นอกช่วงที่ระบบรับ ลองโหลดหน้าใหม่'), no_badge: T('ร้านต้องมีป้ายร้านแนะนำก่อน'), badges_off: T('ตอนนี้ปิดการแสดงป้ายทั้งระบบชั่วคราว'), };
const failed = (err) => toast(SAY[err?.code] || errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true });

/* ---------- inbox ---------- */
let openGuest = '';   // the conversation on screen; kept while moving around the partner pages
let linked = '';      // ?t=<thread> from the shop's bell: opens that conversation once

/** the conversation that starts with the shop's own message; null when the two have one already */
const newChat = () => (first && !first.threadId ? { id: '', isNew: true, canWrite: first.canWrite, closed: first.closed, name: first.customer || T('ลูกค้า'), tone: 'teal', sub: T('การจอง {id}', { id: first.id }), open: first.open, sendOpen: first.sendOpen, messages: [] } : null);
let first = null;     // ?b=<booking>: { id, threadId, canWrite, customer, open, sendOpen }, for the message the shop sends before anybody wrote

const inbox = {
  load: async (route) => {
    const id = store.remote && route?.query?.get('b');
    first = id ? await store.bookingThread(id).then((r) => ({ id, ...r }), () => null) : null;
    if (first?.threadId) { openGuest = first.threadId; if (!store.guestThreads().some((t) => t.id === openGuest)) await store.sync('partner'); }
    return true;
  },
  head: () => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('ข้อความจากลูกค้า'), sub: T('ตอบคำถามก่อนจองและระหว่างเช่า ลูกค้าเห็นคำตอบในหน้าข้อความของตัวเอง ร้านที่ตอบเร็วได้รีวิวด้านการบริการดีกว่า') }),
  counts: () => ({ inbox: store.partnerUnread() }),
  body: (sub, app, route) => {
    const want = route?.query?.get('t') || '';
    if (want !== linked) { linked = want; if (want) openGuest = want; }
    const list = store.guestThreads();
    if (!list.some((t) => t.id === openGuest)) openGuest = innerWidth > 760 ? list[0]?.id || '' : '';
    const cur = newChat() || list.find((t) => t.id === openGuest);
    return `
    <div class="cn-inboxbar" data-rise>${C.sw(store.autoReply(), T('ตอบอัตโนมัติ'), 'data-auto')}<span><b>${T('ตอบอัตโนมัติสำหรับคำถามที่พบบ่อย')}</b><small>${T('เวลาเปิด มัดจำ ส่งรถ การยกเลิก ระบบตอบจากข้อมูลร้านทันที คุณตอบเพิ่มเองได้เสมอ')}</small></span></div>
    <div class="cn-inbox ${cur ? 'has-open' : ''}">
      <nav class="gk-card cn-inbox__list" aria-label="${T('บทสนทนากับลูกค้า')}">
        ${list.length ? list.map((t) => { const last = t.messages.at(-1); return `<button type="button" class="cn-thread ${t.id === openGuest && !cur?.isNew ? 'is-on' : ''}" data-guest="${t.id}" ${t.id === openGuest && !cur?.isNew ? 'aria-current="true"' : ''}>
          ${C.av({ name: t.name, tone: t.tone })}<span><b>${esc(t.name)}</b><small>${last ? (last.from === 'shop' ? `${T('ร้าน:')} ` : '') + esc(chatPreview(last)) : ''}</small></span>
          <span class="cn-thread__meta">${last ? `<small>${dShort(last.time)}</small>` : ''}${store.partnerUnread(t.id) ? C.badge(store.partnerUnread(t.id)) : ''}</span></button>`; }).join('') : C.empty('chat', T('ยังไม่มีข้อความ'), T('เมื่อลูกค้าทักมา ข้อความจะอยู่ที่นี่'))}
      </nav>
      <section class="gk-card cn-inbox__chat">
        ${cur ? `<header class="cn-chat__head"><button type="button" class="gk-iconbtn cn-chat__back" data-guest="" aria-label="${T('กลับไปรายการข้อความ')}">${icon('chevL')}</button>${C.cell({ name: cur.name, tone: cur.tone }, cur.sub)}</header>
          ${store.remote ? chatNote('shop', cur) : ''}${cur.isNew && !cur.canWrite ? `<div class="cn-chat__shut">${C.empty('chat', T('ยังไม่มีข้อความ'), cur.closed ? T('ลูกค้าปิดบัญชีแล้ว จึงส่งข้อความไม่ได้') : T('ร้านส่งข้อความก่อนได้เฉพาะการจองที่ยืนยันแล้ว กำลังเช่า หรือคืนรถไม่เกิน {n} วัน', { n: SETTINGS['booking.contact_days'] }))}</div>`
          : `<div id="cn-chat"></div>
          ${cur.closed ? '' : `<div class="cn-quick" data-quick aria-label="${T('คำตอบสำเร็จรูป')}"></div>`}`}`
          : C.empty('chat', T('เลือกบทสนทนา'), T('เลือกลูกค้าทางซ้ายเพื่อตอบ'))}
      </section>
    </div>`;
  },
  mount(el, sub, app) {
    const s = shop();
    el.querySelectorAll('[data-guest]').forEach((b) => b.addEventListener('click', () => {
      openGuest = b.dataset.guest;
      if (first) { first = null; history.replaceState(null, '', '#/inbox'); }
      app.refresh();
    }));
    C.bindSwitches(el.querySelector('.cn-inboxbar'), async (btn, on) => {
      try { await store.setAutoReply(on); toast(on ? T('เปิดตอบอัตโนมัติแล้ว') : T('ปิดตอบอัตโนมัติแล้ว'), { icon: on ? 'check' : 'pause' }); }
      catch (err) { failed(err); app.refresh(); }   // the switch goes back to what is saved
    });
    const cur = newChat() || store.guestThreads().find((t) => t.id === openGuest); if (!cur || (cur.isNew && !cur.canWrite)) return;
    if (!cur.isNew && store.partnerUnread(cur.id)) { store.markPartnerRead(cur.id); app.refreshCounts(); el.querySelector('.cn-thread.is-on .gk-badge')?.remove(); }
    const said = (m) => { const sm = el.querySelector('.cn-thread.is-on > span small'); if (sm) sm.textContent = `${T('ร้าน:')} ${chatPreview(m)}`; };
    const room = chatRoom(el.querySelector('#cn-chat'), {
      me: 'shop', people: { shop: { name: s.name, tone: 'teal' }, guest: { name: cur.name, tone: cur.tone } },
      messages: cur.messages.map((m) => ({ ...m, time: new Date(m.time), status: m.from === 'shop' ? 'read' : undefined })),
      time: (d) => thaiClock(d),
      closed: cur.closed ? T('ลูกค้าปิดบัญชีแล้ว จึงส่งข้อความไม่ได้') : '', canSendImages: store.remote && cur.sendOpen && !cur.isNew, onSent: cur.isNew ? () => { first = null; app.go(`inbox?t=${openGuest}`); } : said, imageOf: store.shopChatPicture, sendImage: (file, key) => store.sendShopPicture(cur.id, file, key),
      send: async (text, key) => {
        if (cur.isNew) { const r = await store.writeFirst(first.id, text, key); openGuest = r.threadId; return r.message; }
        if (store.remote) return keep.sending(store.shopReply(cur.id, text, key));
        const m = { id: 's' + Date.now(), text, time: new Date().toISOString() };
        store.shopReply(cur.id, m); return m;
      },
    });
    /* ready answers (msg.quick_replies, 0064) with the shop's facts filled in; "จัดการ" edits them in a drawer */
    const stopQuick = cur.closed ? () => {} : mountQuickReplies(el.querySelector('[data-quick]'), { shop: s, send: (text) => room.send(text) });
    const keep = store.remote && !cur.isNew ? keepChat({ store, read: () => store.guestThreads().find((t) => t.id === cur.id), sync: () => store.syncShopChats(), redraw: () => app.refresh() }) : null;
    return () => { keep?.stop(); stopQuick(); room?.destroy(); };
  },
};

/* ---------- visibility ---------- */

const promote = {
  head: () => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('โปรโมตร้าน'), sub: T('ป้ายจากผลงาน พลัสที่จ่ายเพื่ออันดับที่ดีขึ้น และโฆษณาที่จ่ายเมื่อมีคนกด ลูกค้าเห็นเสมอว่าอะไรที่ร้านจ่าย') }),
  body: () => {
    const p = store.promo(), a = store.promoStats();
    const rateNow = p.commissionRate ?? COMMISSION;
    return `
    <div class="cn-pgrid cn-pgrid--even">
      <section class="gk-card cn-promo" data-rise>
        <div class="cn-promo__head"><span class="cn-pref">${icon('sparkle')}${T('ร้านแนะนำ')}</span><span data-badgetag></span></div>
        <h2 class="cn-h3">${T('ป้ายร้านแนะนำจากผลงาน')}</h2>
        <p class="cn-p">${T('ร้านที่ผ่านเกณฑ์ครบทุกข้อได้ป้ายเอง ไม่ต้องสมัคร ป้ายแสดงบนการ์ดร้าน และร้านอยู่สูงขึ้นเมื่อลูกค้าเรียงแบบ "แนะนำ"')}</p>
        <dl class="cn-kv cn-kv--money"><div class="is-total"><dt>${T('ค่าใช้จ่ายของป้าย')}</dt><dd>${baht(0)}</dd></div></dl>
        <div data-badge><p class="cn-loading">${T('กำลังโหลด…')}</p></div>
        ${p.preferred ? `<div class="cn-badge__old"><p class="cn-small">${T('ร้านยังอยู่ในโปรแกรมเดิมที่จ่ายค่าคอม {pct} โปรแกรมนี้ไม่มีผลกับป้ายและอันดับแล้ว', { pct: pct(rateNow) })}</p>${C.btn(T('ออกจากโปรแกรมเดิม'), { size: 'sm', attrs: 'data-leave' })}</div>` : ''}
      </section>
      <section class="gk-card cn-promo ${p.plus ? 'is-on' : ''}" data-rise>
        <div class="cn-promo__head"><span class="cn-pref">${icon('sparkle')}${T('ร้านแนะนำพลัส')}</span>${C.sw(p.plus, T('เข้าร้านแนะนำพลัส'), `data-promo="plus" ${p.plus || p.recommended ? '' : 'disabled'}`)}</div>
        <h2 class="cn-h3">${T('จ่ายเพื่ออยู่ก่อนร้านแนะนำอื่น')}</h2>
        <p class="cn-p">${T('ร้านในพลัสอยู่ก่อนร้านแนะนำอื่นเมื่อลูกค้าเรียงแบบ "แนะนำ" ใช้ป้ายเดียวกัน และเขียนใต้ป้ายว่า "ร้านจ่ายเพื่ออันดับที่ดีขึ้น"')}</p>
        <dl class="cn-kv cn-kv--money"><div class="is-total"><dt>${T('ค่าพลัสต่อการจองที่คืนรถแล้ว')}</dt><dd>${pct(p.plusRate ?? SETTINGS['plus.rate'])}</dd></div></dl>
        <ul class="cn-terms"><li class="is-muted">${icon('info')}<span>${T('คิดจากค่าเช่าและบริการเสริมตอนจอง เช่น การจอง {a} ค่าพลัส {b}', { a: baht(750), b: `฿${(750 * (p.plusRate ?? SETTINGS['plus.rate'])).toFixed(2)}` })}</span></li>
          <li class="is-muted">${icon('info')}<span>${T('เก็บในใบแจ้งหนี้รายเดือน ไม่หักจากเงินที่ลูกค้าจ่ายที่ร้าน และลูกค้าไม่จ่ายเพิ่ม')}</span></li>
          <li class="is-muted">${icon('info')}<span>${T('คิดเฉพาะการจองใหม่ระหว่างอยู่ในพลัส ออกเมื่อไรก็ได้ การจองที่เกิดไปแล้วยังคิดเมื่อคืนรถ')}</span></li>
          ${p.recommended || p.plus ? '' : `<li class="is-muted">${icon('close')}<span>${T('เข้าได้เมื่อร้านมีป้ายร้านแนะนำ')}</span></li>`}</ul>
      </section>
      <section class="gk-card cn-promo ${p.ads ? 'is-on' : ''}" data-rise>
        <div class="cn-promo__head"><span class="cn-adtag">${T('โฆษณา')}</span>${C.sw(p.ads, T('เปิดโฆษณาในผลการค้นหา'), 'data-promo="ads"')}</div>
        <h2 class="cn-h3">${T('ตำแหน่งโฆษณาในผลการค้นหา')}</h2>
        <p class="cn-p">${T('การ์ดร้านของคุณแสดงซ้ำในตำแหน่งโฆษณา (หลังร้านที่ 2 แล้วทุก 4 ร้าน) เมื่อร้านมีรถว่างตรงกับที่ลูกค้าค้นหา จ่ายเฉพาะเมื่อมีคนกด')}</p>
        <div class="cn-promo__bid"><span><b>${T('ราคาต่อคลิก')}</b><small>${T('ราคาสูงกว่าได้แสดงบ่อยกว่า')}</small></span><div data-bid></div></div>
        <form data-budget-form class="cn-form">
          <label class="gk-field"><span>${T('งบโฆษณาต่อวัน (บาท)')}</span>
            <input class="gk-input" type="number" name="budget" min="0" max="1000000" step="0.01" value="${p.dailyBudget ?? ''}" placeholder="${T('ไม่จำกัด')}"></label>
          <small class="cn-muted">${T('ใช้ไปวันนี้')}: ${baht(p.spentToday || 0)}</small>
          <small class="cn-muted">${T('เว้นว่างเพื่อไม่จำกัด ใส่ 0 เพื่อหยุดแสดงโฆษณา งบเริ่มใหม่ทุกเที่ยงคืนเวลาไทย')}</small>
          <button class="gk-btn" type="submit">${T('บันทึกงบ')}</button>
        </form>
        <div class="cn-kpis cn-kpis--3">${C.kpi(T('แสดงผล'), a.views.toLocaleString('en-US'))}${C.kpi(T('คลิก'), a.clicks.toLocaleString('en-US'))}${C.kpi(T('ค่าโฆษณา'), baht(a.cost), a.views ? `CTR ${((a.clicks / a.views) * 100).toFixed(1)}%` : '')}</div>
        <p class="cn-small cn-muted">${T('นับการแสดงผลเมื่อการ์ดอยู่บนจอครึ่งหนึ่งนาน 1 วินาที · การ์ดโฆษณาไม่แสดงติดกับการ์ดปกติของร้านเดียวกัน ลองเปิดแล้วค้นหาแบบ "ทุกจุดหมาย" เรียงแบบ "แนะนำ"')}${a.days ? ` · ${T('ตัวเลข {n} วันล่าสุด ยังไม่มีการเรียกเก็บเงินจริง', { n: a.days })}` : ''}</p>
      </section>
    </div>
    ${C.card({ title: T('ลูกค้าเห็นอะไร'), body: `<ul class="cn-checks">
      <li>${icon('sparkle')}<span>${T('<b>ร้านแนะนำ</b>: ป้ายบนรูปร้าน ชี้แล้วมีคำอธิบายว่าร้านได้จากผลงาน 90 วัน')}</span></li>
      <li>${icon('sparkle')}<span>${T('<b>พลัส</b>: ข้อความ "ร้านจ่ายเพื่ออันดับที่ดีขึ้น" ใต้ป้าย')}</span></li>
      <li>${icon('tag')}<span>${T('<b>โฆษณา</b>: ป้าย "โฆษณา" ข้างชื่อร้าน และลิงก์มี <code>rel="sponsored"</code>')}</span></li>
      <li>${icon('info')}<span>${T('ใต้แถบเรียงลำดับมีข้อความบอกว่าอันดับ "แนะนำ" คิดจากอะไร การเรียงตามราคา คะแนน และระยะทางไม่ได้รับผลจากเงินที่ร้านจ่าย')}</span></li></ul>` })}`;
  },
  mount(el, sub, app) {
    /* the bid is saved once the stepper rests for a moment (one save for several taps) */
    let wait, pending = null;
    const saveBid = () => { clearTimeout(wait); if (pending == null) return; const bid = pending; pending = null; store.setPromo({ bid }).catch((err) => { failed(err); app.refresh(); }); };
    /* the range the platform allows (ค่าตั้งค่ากลาง › โฆษณา: ads.bid_min–ads.bid_max, satang → whole baht) */
    const st = C.stepper(el.querySelector('[data-bid]'), { value: store.promo().bid, min: Math.max(1, Math.ceil(SETTINGS['ads.bid_min'] / 100)), max: Math.floor(SETTINGS['ads.bid_max'] / 100), prefix: '฿', size: 'sm',
      onChange: (n) => { pending = n; clearTimeout(wait); wait = setTimeout(saveBid, 600); } });
    const budgetForm = el.querySelector('[data-budget-form]');
    budgetForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const value = budgetForm.elements.budget.value;
      try { await store.setPromo({ dailyBudget: value === '' ? null : Number(value) }); toast(T('บันทึกงบแล้ว'), { icon: 'check' }); }
      catch (err) { failed(err); app.refresh(); }
    });
    C.bindSwitches(el, async (btn, on) => {
      const k = btn.dataset.promo; if (!k) return;
      try { await store.setPromo({ [k]: on }); } catch (err) { failed(err); app.refresh(); return; }
      if (k === 'plus') { toast(on ? T('เข้าร้านแนะนำพลัสแล้ว') : T('ออกจากร้านแนะนำพลัสแล้ว'), { icon: on ? 'check' : 'pause' }); btn.closest('.cn-promo')?.classList.toggle('is-on', on); return; }
      toast(on ? T('เปิดโฆษณาในผลการค้นหาแล้ว') : T('ปิดโฆษณาแล้ว'), { icon: on ? 'check' : 'pause' });
      btn.closest('.cn-promo')?.classList.toggle('is-on', on);
    });
    /* the badge: this shop's numbers as of now, and what counts as late */
    let gone = false;
    store.badge().then((d) => {
      if (gone) return;
      const box = el.querySelector('[data-badge]');
      if (!d) { box.innerHTML = ''; return; }
      el.querySelector('[data-badgetag]').innerHTML = d.removedAt ? C.tag(T('ทีมงานถอดป้าย'), 'bad') : d.warnedAt ? C.tag(T('จะถูกถอด {day}', { day: dShort(d.endsOn) }), 'warn') : d.has ? C.tag(T('ได้ป้ายแล้ว'), 'good') : C.tag(T('ยังไม่ได้ป้าย'));
      const left = d.failing.length;
      box.innerHTML = `${d.removedAt ? `<p class="cn-busy">${icon('info')}<span>${T('ทีมงานถอดป้าย: {why} ร้านไม่ได้ป้ายคืนเองจนกว่าทีมงานจะยกเลิกการถอด', { why: esc(d.removedReason) })}</span></p>`
        : d.warnedAt ? `<p class="cn-busy">${icon('info')}<span>${T('ป้ายจะถูกถอดวันที่ {day} ถ้ายังไม่ผ่านครบ กลับมาผ่านก่อนวันนั้น ป้ายจะอยู่ต่อ', { day: dShort(d.endsOn) })}</span></p>`
        : left ? `<p class="cn-p"><b>${T('ยังขาดอีก {n} ข้อ', { n: left })}</b></p>` : `<p class="cn-p"><b>${d.has ? T('ร้านผ่านเกณฑ์ครบทุกข้อ') : T('ผ่านครบแล้ว ป้ายจะขึ้นในไม่กี่นาที')}</b></p>`}
        ${!d.on ? `<p class="cn-small cn-muted">${T('ตอนนี้ปิดการแสดงป้ายทั้งระบบชั่วคราว')}</p>` : ''}
        ${criteriaHTML(d, T)}<p class="cn-small cn-muted">${T('นับผลงาน {n} วันล่าสุด ไม่นับการจองและแชตของคนในทีมร้าน · เราตรวจร้านที่มีป้ายทุกวันที่ 1 และเตือนก่อนถอดอย่างน้อย 1 เดือน', { n: d.limits.days })}</p>
        ${lateHTML(d, T, { when: dTime, chatLink: (t) => `#/inbox?t=${t}` })}`;
    }).catch((err) => { if (!gone) el.querySelector('[data-badge]').innerHTML = `<p class="cn-muted">${esc(errorText(err) || T('โหลดไม่ได้ ลองใหม่อีกครั้ง'))}</p>`; });
    el.querySelector('[data-leave]')?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try { await store.setPromo({ preferred: false }); toast(T('ออกจากโปรแกรมเดิมแล้ว'), { icon: 'check' }); } catch (err) { failed(err); }
      app.refresh();
    });
    return () => { gone = true; saveBid(); st?.destroy?.(); };   // leaving the page right after a tap still saves it
  },
};

export { inbox, promote };
