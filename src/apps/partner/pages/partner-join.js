/* สมัครเป็นพาร์ตเนอร์ (/partner/#/join) — a rental shop applying to join. What it gets and what it pays on one side,
   the form on the other. The application is tied to the signed-in account, which becomes the shop's owner once the team
   approves (back office › ร้านที่สมัคร), so sending asks for a sign-in first (the same account as on the customer site).
   Someone signed in with no shop sees only this page on the partner site; the customer site's "ลงทะเบียนร้านเช่า" leads here.
   After sending: what happens next, and where the application is (new → contacted → approved / rejected, or sent back
   to fix (needs_fix, 0058): what to fix and sending it again before the date), and the
   papers the team checks ("แบบ B" of item 11): the form stays short, the ID card, the business registration and a
   sample insurance are sent here afterwards, each in a kit fileDrop, while the application is open (0021). */
import * as C from '@gecko-ui-kit/components';
import { toast, confirm } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { askLogin, needsLogin } from '../../../login.js';
import { icon, esc, BRAND, bikesText } from '../../../ui.js';
import { T, LANG } from '../../../i18n.js';
import { CITIES } from '../../../data/catalog.js';
import { linkTo } from '../../shell.js';
import { SETTINGS } from '../../../config.js';
import { errorText } from '../../../error-words.js';
import { thaiDate } from '../../../thai-time.js';
import { chooseShop } from '../../../shop-choice.js';

/* a new shop's own rate, from the back office (ค่าคอมของร้านใหม่, 0085): not commission.rate, which the older shops go by. 0: none.
   What the traveller pays the site beside it is not the shop's to see: no rate, no amount (KickRent 3.4) */
const newRate = () => SETTINGS['new_shop.commission_rate'];
const rate = () => `${+(newRate() * 100).toFixed(2)}%`;

const STATUS = {
  new: [T('ส่งใบสมัครแล้ว รอทีมโทรกลับ'), T('ทีมพาร์ตเนอร์จะโทรหาเบอร์ที่ให้ไว้ภายใน 1 วันทำการ เพื่อนัดตรวจร้าน')],
  contacted: [T('ทีมติดต่อแล้ว กำลังตรวจร้านและเอกสาร'), T('เมื่ออนุมัติแล้ว เราจะส่งอีเมลให้เข้ามาตั้งค่าร้านที่หน้านี้')],
  needs_fix: [T('ทีมงานขอให้แก้ใบสมัครอีกนิด'), T('แก้ตามรายการด้านล่าง แล้วกดส่งใบสมัครอีกครั้ง')],
  rejected: [T('ใบสมัครครั้งก่อนยังไม่ผ่าน'), T('ทีมงานจะโทรแจ้งเหตุผล แก้ไขแล้วส่งใบสมัครใหม่ได้ด้านล่าง')],
};
const when = (d) => thaiDate(d, { day: 'numeric', month: 'short', year: 'numeric' });
const cityName = (id) => { const c = CITIES.find((x) => x.id === id); return (LANG === 'th' ? c?.name : c?.en || c?.name) || id; };

const PERKS = [
  ['moto', T('ลูกค้าจากทั่วโลก'), T('นักเดินทางค้นหาและจองรถของร้านบน {brand} ได้ทั้งภาษาไทยและอังกฤษ', { brand: BRAND })],
  ['calendar', T('จัดการการจองบนมือถือ'), T('ดูรับรถ คืนรถวันนี้ ส่งมอบรถ และตอบข้อความลูกค้าได้ในที่เดียว')],
  ...(store.pmsOpen() ? [['refresh', T('เชื่อมต่อระบบหลังร้าน (PMS)'), T('ใช้ระบบเดิมของร้านได้ จำนวนรถว่างอัปเดตให้เอง ลดการจองซ้อน')]] : []),
  ['star', T('รีวิวจากลูกค้าจริง'), T('เฉพาะลูกค้าที่จองและคืนรถแล้วเท่านั้นที่รีวิวได้')],
];
const STEPS = [
  [T('ส่งใบสมัคร'), T('ชื่อร้าน เมือง จำนวนรถ และเบอร์โทร ใช้เวลาไม่ถึง 1 นาที')],
  [T('แนบเอกสาร ทีมโทรกลับภายใน 1 วันทำการ'), T('บัตรประชาชน ทะเบียนพาณิชย์ และประกันรถ (ถ้ามี) ส่งในหน้าสถานะใบสมัคร แล้วนัดตรวจร้าน')],
  [T('ตั้งค่าร้าน'), T('ใส่ที่อยู่ เวลาเปิดปิด รูปร้าน รุ่นรถ และราคาต่อวัน')],
  [T('ทีมตรวจแล้วเปิดร้าน'), T('ร้านขึ้นในผลค้นหา และเริ่มรับการจองได้ทันที')],
];

const formHTML = (me) => `<form class="gk-card cn-join__form" data-join novalidate>
    <h2 class="cn-h3">${T('ใบสมัคร')}</h2>
    ${C.field(T('ชื่อร้าน'), C.input({ a: `name="shop" required minlength="2" maxlength="120" autocomplete="organization" placeholder="${T('เช่น นิมมาน วีลส์')}"` }))}
    <div class="cn-form__2">
      ${C.field(T('เมือง'), C.select(CITIES.map((c) => [c.id, cityName(c.id)]), 'cnx', 'name="city"'))}
      ${C.field(T('จำนวนรถ'), C.input({ type: 'number', value: '10', a: 'name="bikes" min="1" max="500" required inputmode="numeric"' }))}
    </div>
    ${C.field(T('เบอร์โทรร้าน'), C.input({ type: 'tel', value: me?.phone || '', a: 'name="phone" required minlength="6" maxlength="30" autocomplete="tel" placeholder="08x xxx xxxx"' }), T('ทีมพาร์ตเนอร์โทรหาเบอร์นี้เพื่อนัดตรวจร้านและเอกสาร'))}
    ${C.btn(T('ส่งใบสมัคร'), { variant: 'primary', block: true, type: 'submit', icon: 'send' })}
    <p class="cn-join__small">${needsLogin()
      ? T('ก่อนส่ง เราจะให้เข้าสู่ระบบหรือสร้างบัญชี (ไม่ต้องตั้งรหัสผ่าน) บัญชีนี้จะเป็นเจ้าของร้าน และใช้บัญชีเดียวกับเว็บลูกค้า')
      : T('ส่งในชื่อ <b>{name}</b> บัญชีนี้จะเป็นเจ้าของร้าน', { name: esc(me?.displayName || me?.email || '') })}
      · ${T('การส่งใบสมัครถือว่ายอมรับ')}<a href="${linkTo('customer', 'legal/terms')}">${T('ข้อกำหนดการใช้งาน')}</a></p>
    ${needsLogin() ? `<p class="cn-join__small">${T('มีร้านกับเราแล้ว?')} <a href="#" data-login>${T('เข้าสู่ระบบ')}</a></p>` : ''}
  </form>`;

/* ---------- the papers (0021): kind, title, hint, required ---------- */
const DOCS = [
  ['id', T('บัตรประชาชนเจ้าของร้าน'), T('หน้าบัตร ชัดทุกตัวอักษร · ขีดคร่อม "ใช้สมัครร้านกับ {brand} เท่านั้น"', { brand: BRAND }), true],
  ['business', T('ทะเบียนพาณิชย์ หรือหนังสือรับรองบริษัท'), T('ชื่อร้านหรือบริษัทตรงกับใบสมัคร'), true],
  ['insurance', T('ตัวอย่างประกันภัยรถ (พ.ร.บ. หรือประกันชั้น 1)'), T('อย่างน้อย 1 คันจากรถที่จะให้เช่า'), false],
];
const SHORT = { id: T('บัตรประชาชน'), business: T('ทะเบียนพาณิชย์'), insurance: T('ประกันภัยรถ') };
const MAX_DOC = 10 * 1024 * 1024;
const ACCEPT = 'image/jpeg,image/png,application/pdf';
/* what the API says, worded for the applicant (server/routes/applications.js); FINAL: trying the same file again will not help */
const SAY = { not_a_document: T('ไฟล์นี้ไม่ใช่ JPG, PNG หรือ PDF ที่เปิดได้'), file_too_large: T('ไฟล์ใหญ่เกิน 10 MB'), empty_file: T('ไฟล์นี้ว่างเปล่า'),
  application_closed: T('ใบสมัครนี้ตัดสินแล้ว ส่งเอกสารเพิ่มไม่ได้'), too_many_uploads: T('ส่งไฟล์ครบจำนวนที่ระบบรับแล้ว ติดต่อทีมพาร์ตเนอร์'),
  unknown_application: T('ไม่พบใบสมัครนี้ โหลดหน้าใหม่แล้วลองอีกครั้ง'), unknown_document: T('ไม่พบไฟล์นี้แล้ว'), invalid: T('ข้อมูลไม่ถูกต้อง'),
  no_storage: T('ระบบเก็บไฟล์ยังไม่พร้อม ลองใหม่ภายหลัง'), unauthenticated: T('กรุณาเข้าสู่ระบบอีกครั้ง'), network: T('ส่งไม่สำเร็จ ตรวจการเชื่อมต่อแล้วลองอีกครั้ง'),
  type: T('ใช้ได้เฉพาะไฟล์ JPG, PNG หรือ PDF'), size: T('ไฟล์ใหญ่เกิน 10 MB') };
const FINAL = new Set(['not_a_document', 'file_too_large', 'empty_file', 'application_closed', 'too_many_uploads', 'unknown_application', 'invalid']);
const sayErr = (e) => SAY[e?.code] || errorText(e) || T('ส่งไฟล์ไม่สำเร็จ ลองอีกครั้ง');
const at = (d) => thaiDate(d, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** the line on top: where the application is, and whether the required papers are in */
const statusLine = (a, d) => {
  const [title, next0] = STATUS[a.status];
  const next = a.status === 'needs_fix' && a.fixDueAt ? `${next0} ${T('ภายใน {date} ถ้าเกินวันนี้ใบสมัครจะปิดเอง', { date: when(a.fixDueAt) })}` : next0;
  const papers = !d || a.status === 'needs_fix' ? '' : d.complete ? T('เอกสารที่จำเป็นครบแล้ว') : T('ส่งเอกสารด้านล่างไว้ก่อนได้ ทีมจะตรวจได้เร็วขึ้น · ยังขาด{list}', { list: d.missing.map((k) => SHORT[k]).join(T(' และ ')) });
  return `${icon(d && !d.complete ? 'info' : 'check')}<span><b>${title}</b><br>${papers ? `${papers} · ` : ''}${next}</span>`;
};
const fileHTML = (x, open) => `<div class="cn-doc__file">
    <span class="cn-doc__ico">${icon(x.mime === 'application/pdf' ? 'file' : 'image')}</span>
    <span class="cn-doc__meta"><b title="${esc(x.fileName)}">${esc(x.fileName)}</b><small>${C.formatBytes(x.byteSize)} · ${T('ส่งเมื่อ {time}', { time: esc(at(x.createdAt)) })}</small></span>
    ${open ? `<span class="cn-doc__acts">${C.btn(T('เปลี่ยนไฟล์'), { size: 'sm', icon: 'refresh', attrs: 'data-replace' })}${C.btn(T('เอาออก'), { size: 'sm', variant: 'ghost', icon: 'trash', attrs: 'data-remove' })}</span>` : ''}
  </div>`;
const docHTML = ([kind, title, hint, required], d) => {
  const x = d?.documents.find((y) => y.kind === kind);
  return `<li class="cn-doc${x ? ' is-done' : ''}" data-kind="${kind}">
    <div class="cn-doc__head"><b>${title}</b>${x ? C.tag(T('ส่งแล้ว'), 'good') : required ? C.tag(T('จำเป็น'), 'warn') : C.tag(T('ถ้ามี'))}</div>
    <small class="cn-doc__hint">${esc(hint)}</small>
    <div class="cn-doc__slot" data-slot>${x ? fileHTML(x, d.open) : d?.open === false ? `<small class="cn-doc__hint">${T('ไม่ได้ส่ง')}</small>` : ''}</div>
  </li>`;
};
const docsHTML = (d) => `<div class="cn-docs" data-docs>
    <div class="cn-docs__head"><h3 class="cn-h4">${T('เอกสาร')}</h3><span data-docs-tag>${!d ? '' : d.complete ? C.tag(T('ครบแล้ว'), 'good') : C.tag(T('ยังขาด {n} รายการ', { n: d.missing.length }), 'warn')}</span></div>
    <ul class="cn-docs__list">${DOCS.map((k) => docHTML(k, d)).join('')}</ul>
    <p class="cn-docs__lock">${icon('lock')}<span>${T('เอกสารเก็บแยก ไม่เปิดเผยต่อสาธารณะ เฉพาะทีมตรวจร้านเปิดดูได้')}${store.remote ? '' : ` · ${T('เดโม: ไฟล์ไม่ถูกส่งไปไหน เก็บแค่ชื่อไฟล์ในเบราว์เซอร์นี้')}`}</span></p>
  </div>`;

/* sent back (0058): what the team asked for, its message, and sending it again before the date */
const fixHTML = (a) => `<div class="cn-join__fix">
    <b>${T('สิ่งที่ต้องแก้')}</b><ul>${(a.fixItems || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    ${a.reviewMessage ? `<p><small>${T('ข้อความจากทีมงาน')}</small>${esc(a.reviewMessage)}</p>` : ''}
    <form class="cn-join__resend" data-resend novalidate>
      <div class="cn-join__row">${C.field(T('จำนวนรถ'), C.input({ type: 'number', value: String(a.bikes ?? ''), a: 'name="bikes" min="1" max="500" required inputmode="numeric"' }))}
        ${C.field(T('เบอร์โทรร้าน'), C.input({ type: 'tel', value: a.phone || '', a: 'name="phone" required minlength="6" maxlength="30" autocomplete="tel"' }))}</div>
      <small class="cn-muted">${T('เอกสารเปลี่ยนหรือเพิ่มได้ในส่วนเอกสารด้านล่าง แก้ครบแล้วกดส่ง ทีมงานจะตรวจอีกครั้ง')}</small>
      ${C.btn(T('ส่งใบสมัครอีกครั้ง'), { variant: 'primary', block: true, type: 'submit', icon: 'send' })}
    </form></div>`;
/* turned down (0058): the reasons the team picked, and its message */
const rejectedHTML = (a) => (a?.expired ? `<div class="cn-busy" data-expired>${icon('info')}<span><b>${T('เลยกำหนดแก้แล้ว')}</b> ${a.fixDueAt ? T('ใบสมัครของ {shop} ต้องแก้ภายใน {date}', { shop: esc(a.shopName), date: when(a.fixDueAt) }) : ''}
      ${a.fixItems?.length ? `<br>${T('สิ่งที่ต้องแก้')}<ul class="cn-join__why">${a.fixItems.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<br>'}${a.reviewMessage ? `<small>${esc(a.reviewMessage)}</small><br>` : ''}${T('ส่งใบสมัครใหม่ได้ด้านล่าง')}</span></div>`
  : a?.rejectReasons?.length || a?.reviewMessage
  ? `<div class="cn-busy">${icon('info')}<span><b>${STATUS.rejected[0]}</b>${a.rejectReasons?.length ? `<br>${T('เหตุผลจากทีมงาน')}<ul class="cn-join__why">${a.rejectReasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      ${a.reviewMessage ? `<small>${esc(a.reviewMessage)}</small><br>` : ''}${T('แก้ไขแล้วส่งใบสมัครใหม่ได้ด้านล่าง')}</span></div>`
  : `<p class="cn-busy">${icon('info')}<span><b>${STATUS.rejected[0]}</b> ${STATUS.rejected[1]}</span></p>`);

const statusHTML = (a, d) => `<section class="gk-card cn-join__form">
    <p class="cn-busy cn-busy--info" data-status>${statusLine(a, d)}</p>
    ${a.status === 'needs_fix' ? fixHTML(a) : ''}
    <dl class="cn-join__app">
      <div><dt>${T('ร้าน')}</dt><dd>${esc(a.shopName)}</dd></div>
      <div><dt>${T('เมือง')}</dt><dd>${esc(cityName(a.city))}</dd></div>
      <div><dt>${T('จำนวนรถ')}</dt><dd>${a.bikes == null ? '–' : bikesText(a.bikes)}</dd></div>
      <div><dt>${T('ส่งเมื่อ')}</dt><dd>${when(a.createdAt)}</dd></div>
    </dl>
    ${d ? docsHTML(d) : `<p class="cn-busy">${T('ยังโหลดรายการเอกสารไม่ได้ โหลดหน้าใหม่อีกครั้ง')}</p>`}
    <a class="gk-btn" href="${linkTo('customer', 'home')}">${icon('eye')}<span>${T('ไปหน้าเว็บลูกค้า')}</span></a>
  </section>`;

const sideHTML = () => `<aside class="cn-join__side">
    <div class="cn-join__price">${newRate() ? `<b>${rate()}</b><span>${T('ค่าคอมมิชชันต่อการจองที่เกิดขึ้นจริงเท่านั้น<br>ไม่มีค่าแรกเข้า ไม่มีค่ารายเดือน')}</span>`
    : `<b>${T('ฟรี')}</b><span>${T('ไม่มีค่าแรกเข้า ค่ารายเดือน และค่าคอมมิชชัน<br>ร้านได้ค่าเช่าเต็มราคาที่ตั้ง ลูกค้าจ่ายค่าจองให้เว็บเอง')}</span>`}</div>
    <h3 class="cn-h4">${T('ร้านได้อะไร')}</h3>
    <ul class="cn-join__perks">${PERKS.map(([ic, h, p]) => `<li>${icon(ic)}<span><b>${h}</b><small>${p}</small></span></li>`).join('')}</ul>
    <h3 class="cn-h4">${T('ขั้นตอน')}</h3>
    <ol class="cn-setup__steps">${STEPS.map(([h, p], i) => `<li><span class="cn-setup__n">${i + 1}</span><span><b>${h}</b><small>${p}</small></span></li>`).join('')}</ol>
  </aside>`;

/** wire the papers: a fileDrop for each one not sent yet, replace and remove for the ones sent (all in place) */
function papers(main, a, d) {
  const box = main.querySelector('[data-docs]');
  const drops = new Map();
  /* the answer of every call is the whole list again: redraw the line on top, the tag, and one card */
  const took = (next, kind) => {
    d = next;
    main.querySelector('[data-status]').innerHTML = statusLine(a, d);
    box.querySelector('[data-docs-tag]').innerHTML = d.complete ? C.tag(T('ครบแล้ว'), 'good') : C.tag(T('ยังขาด {n} รายการ', { n: d.missing.length }), 'warn');
    if (kind) card(kind);
  };
  const card = (kind) => {
    const li = box.querySelector(`[data-kind="${kind}"]`);
    drops.get(kind)?.destroy(); drops.delete(kind);
    const t = document.createElement('template');
    t.innerHTML = docHTML(DOCS.find((k) => k[0] === kind), d).trim();
    li.replaceWith(t.content.firstElementChild);
    if (d.open && !d.documents.some((x) => x.kind === kind)) mountDrop(kind);
  };
  const mountDrop = (kind, { cancel = false } = {}) => {
    const slot = box.querySelector(`[data-kind="${kind}"] [data-slot]`);
    slot.innerHTML = `<div data-drop></div>${cancel ? `<div class="cn-doc__cancel">${C.btn(T('ใช้ไฟล์เดิม'), { size: 'sm', variant: 'ghost', attrs: 'data-keep' })}</div>` : ''}`;
    const fd = C.fileDrop(slot.querySelector('[data-drop]'), {
      accept: ACCEPT, multiple: false, maxSize: MAX_DOC, compact: true,
      words: { hint: T('JPG, PNG หรือ PDF · ไม่เกิน 10 MB') },
      upload: async (file, { progress, signal }) => {
        const r = await store.sendShopDocument(a.id, kind, file, { progress, signal });
        setTimeout(() => { if (slot.isConnected) { took(r, kind); toast(T('ส่งเอกสารแล้ว'), { icon: 'check' }); } }, 700);   // the tick shows first
        return r.document;
      },
      onError: ({ id, reason, error }) => {
        const code = reason === 'upload' ? error?.code : reason;
        toast(`${SHORT[kind]}: ${sayErr({ code })}`, { warn: true });
        if (reason === 'upload' && FINAL.has(code)) setTimeout(() => fd.remove(id), 1600);   // the same file again would fail the same way
      },
    });
    drops.set(kind, fd);
    return fd;
  };
  for (const [kind] of DOCS) if (d.open && !d.documents.some((x) => x.kind === kind)) mountDrop(kind);

  box.addEventListener('click', async (e) => {
    const li = e.target.closest('[data-kind]'); if (!li) return;
    const kind = li.dataset.kind, x = d.documents.find((y) => y.kind === kind);
    if (e.target.closest('[data-replace]')) { mountDrop(kind, { cancel: true }).browse(); return; }   // the picker opens in place
    if (e.target.closest('[data-keep]')) { card(kind); return; }
    const rm = e.target.closest('[data-remove]');
    if (rm && x) {
      if (!(await confirm({ title: T('เอา{doc}ออก?', { doc: SHORT[kind] }), body: T('ไฟล์ {file} จะถูกลบ ส่งไฟล์ใหม่ได้ตลอดจนกว่าทีมจะตัดสินใบสมัคร', { file: x.fileName }), ok: T('เอาออก'), danger: true, anchor: rm }))) return;
      rm.disabled = true;
      try { took(await store.removeShopDocument(a.id, x.id), kind); toast(T('เอาไฟล์ออกแล้ว'), { icon: 'check' }); }
      catch (err) { rm.disabled = false; toast(sayErr(err), { warn: true }); }
    }
  });
}

/* invitations to a shop's team (0030), for the signed-in email: join or say no, in place. Signed out: how to see them. */
const ROLE = { manager: T('ผู้จัดการ'), staff: T('พนักงาน') };
const invitesHTML = () => {
  if (!store.remote) return '';
  if (needsLogin()) return `<p class="cn-busy cn-busy--info cn-invite-hint">${icon('mail')}<span>${T('ได้รับคำเชิญให้ร่วมทีมของร้าน? เข้าสู่ระบบด้วยอีเมลที่ได้รับคำเชิญ แล้วคำเชิญจะขึ้นที่นี่')}</span>
    ${C.btn(T('เข้าสู่ระบบ'), { size: 'sm', variant: 'primary', attrs: 'data-invite-login' })}</p>`;
  const list = store.invites();
  if (!list.length) return '';
  return list.map((i) => `<section class="gk-card cn-invite" data-invite-card="${esc(i.id)}">
    <span class="cn-team__mail" aria-hidden="true">${icon('mail')}</span>
    <div class="cn-invite__text"><b>${T('{shop} เชิญคุณร่วมทีม', { shop: esc(i.nameTh) })}</b>
      <small>${T('บทบาท{role}', { role: esc(ROLE[i.role] || i.role) })}${i.invitedBy ? ` · ${T('เชิญโดย {name}', { name: esc(i.invitedBy) })}` : ''}</small></div>
    <div class="cn-invite__acts">${C.btn(T('ไม่รับ'), { size: 'sm', variant: 'ghost', attrs: `data-invite-no="${esc(i.id)}"` })}${C.btn(T('รับคำเชิญ'), { size: 'sm', variant: 'primary', attrs: `data-invite-yes="${esc(i.id)}"` })}</div>
  </section>`).join('');
};
const bindInvites = (root) => root.addEventListener('click', async (e) => {
  if (e.target.closest('[data-invite-login]')) { askLogin(); return; }
  const yes = e.target.closest('[data-invite-yes]'), no = e.target.closest('[data-invite-no]'), b = yes || no;
  if (!b) return;
  const id = b.dataset.inviteYes || b.dataset.inviteNo, card = b.closest('[data-invite-card]'), inv = store.invites().find((x) => x.id === id);
  if (no && !(await confirm({ title: T('ไม่รับคำเชิญของ {shop}?', { shop: inv?.nameTh || '' }), body: T('ร้านเชิญใหม่ได้ภายหลังถ้าต้องการ'), ok: T('ไม่รับ'), cancel: T('กลับ'), anchor: b }))) return;
  card.querySelectorAll('button').forEach((x) => { x.disabled = true; });
  try {
    await store.answerInvite(id, !!yes);
    card.innerHTML = yes
      ? `<span class="cn-team__mail" aria-hidden="true">${icon('check')}</span><div class="cn-invite__text"><b>${T('เข้าร่วมทีมของ {shop} แล้ว', { shop: esc(inv?.nameTh || '') })}</b>
         <small>${T('เปิดเว็บสำหรับร้านใหม่เพื่อเริ่มใช้งาน')}</small></div><div class="cn-invite__acts"><a class="gk-btn gk-btn--primary gk-btn--sm" href="./#/overview" data-invite-open>${T('ไปที่ร้าน')}</a></div>`
      : `<div class="cn-invite__text"><small>${T('ไม่รับคำเชิญของ {shop} แล้ว', { shop: esc(inv?.nameTh || '') })}</small></div>`;
    card.querySelector('[data-invite-open]')?.addEventListener('click', (ev) => { ev.preventDefault(); chooseShop(store.me()?.user.id, store.me()?.shops.find((s) => s.shopId === inv?.shopId)); location.replace('./#/overview'); location.reload(); });
  } catch (err) {
    card.querySelectorAll('button').forEach((x) => { x.disabled = false; });
    toast({ invite_expired: T('คำเชิญนี้หมดอายุแล้ว ขอให้ร้านส่งใหม่'), unknown_invite: T('คำเชิญนี้ถูกยกเลิกหรือตอบไปแล้ว') }[err.code] || errorText(err) || T('ทำรายการไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
  }
});

export default {
  head: () => ({ eyebrow: T('สำหรับร้านเช่ารถ'), title: T('ลงทะเบียนร้านเช่ากับ {brand}', { brand: BRAND }), sub: newRate() ? T('ไม่มีค่าแรกเข้า จ่ายค่าคอมมิชชัน {pct} เมื่อมีการจองที่เกิดขึ้นจริงเท่านั้น', { pct: esc(rate()) }) : T('ไม่มีค่าแรกเข้า ค่ารายเดือน และค่าคอมมิชชัน ร้านได้ค่าเช่าเต็มราคาที่ตั้ง') }),
  body: () => {
    if (store.remote && store.me()?.shops?.length) {
      return C.empty('store', T('บัญชีนี้มีร้านกับเราแล้ว'), `${esc(store.me().shops[0].nameTh)}`, `<a class="gk-btn gk-btn--primary" href="#/overview">${T('ไปที่ร้านของคุณ')}</a>`);
    }
    return `<div class="cn-joinwrap"><div data-invites>${invitesHTML()}</div><div class="cn-join"><div data-main><p class="cn-loading">${T('กำลังโหลด…')}</p></div>${sideHTML()}</div></div>`;
  },
  async mount(el) {
    const main = el.querySelector('[data-main]');
    if (!main) return;
    const inv = el.querySelector('[data-invites]'); if (inv) bindInvites(inv);
    const draw = async () => {
      const open = needsLogin() ? null : (await store.myShopApplications().catch(() => []))[0];
      if (!main.isConnected) return;
      if (open && STATUS[open.status] && open.status !== 'rejected' && !open.expired) {
        const d = await store.shopDocuments(open.id).catch(() => null);
        if (!main.isConnected) return;
        main.innerHTML = statusHTML(open, d);
        if (d) papers(main, open, d);
        const rf = main.querySelector('[data-resend]');
        rf?.addEventListener('submit', async (e) => {
          e.preventDefault();
          if (!rf.reportValidity()) return;
          const b = rf.querySelector('[type="submit"]'); b.disabled = true;
          try {
            await store.resendShopApplication(open.id, { bikes: Number(rf.bikes.value), phone: rf.phone.value.trim() });
            toast(T('ส่งใบสมัครอีกครั้งแล้ว ทีมงานจะตรวจภายใน 2 วันทำการ'), { icon: 'check' });
            draw();
          } catch (err) {
            b.disabled = false;
            toast(err.code === 'fix_expired' ? T('เลยกำหนดแก้แล้ว ส่งใบสมัครใหม่แทน') : err.code === 'not_needs_fix' ? T('ใบสมัครนี้ส่งไปแล้ว') : errorText(err) || T('ส่งไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
            if (err.code) draw();
          }
        });
        return;
      }
      main.innerHTML = (open?.status === 'rejected' || open?.expired ? rejectedHTML(open) : '') + formHTML(store.me()?.user);
      const form = main.querySelector('[data-join]');
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!form.reportValidity()) return;
        const v = Object.fromEntries(new FormData(form));
        const b = form.querySelector('[type="submit"]');
        if (needsLogin()) {
          if (!(await askLogin({ reload: false }))) return;
          if (store.me()?.shops?.length) { location.reload(); return; }   // signed in to an account that already has a shop: no application
        }
        b.disabled = true;
        try {
          await store.applyAsShop({ shopName: v.shop.trim(), city: v.city, bikes: Number(v.bikes), phone: v.phone.trim() });
          toast(T('ส่งใบสมัครแล้ว ทีมพาร์ตเนอร์จะโทรกลับภายใน 1 วันทำการ'), { icon: 'check' });
          draw();
        } catch (err) {
          b.disabled = false;
          if (err.code === 'already_applied') { toast(T('บัญชีนี้ส่งใบสมัครไว้แล้ว'), { warn: true }); draw(); return; }
          toast(errorText(err) || T('ส่งใบสมัครไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
        }
      });
    };
    draw();
  },
};
