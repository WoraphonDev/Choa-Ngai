/* ธุรกิจและบัญชีรับเงิน (0053, server/routes/partner-business.js): who the shop is for the tax papers and where its money
   goes. The owner only. Save as a draft at any time; "ส่งให้ทีมตรวจ" needs every field and a page of the bank book.
   The team checks it in the back office; any change after that makes it a draft again (asked first). The bank book
   opens in place: a photo in the kit lightbox, a PDF in a dialog. Mockup G1 in output/design/content-gaps. */
import * as C from '@gecko-ui-kit/components';
import { toast, confirm, modal, lightbox } from '@gecko-ui-kit/overlays';
import { store } from '../../../store.js';
import { api, quiet } from '../../../remote.js';
import { icon, esc, LOCALE } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { field, inp } from './partner-setup.js';

const shopId = () => store.me()?.shops?.[0]?.shopId;
const call = (path, opts = {}) => api(`/partner${path}`, { ...opts, shop: shopId() });
const when = (d) => new Date(d).toLocaleString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const MAX_DOC = 10 * 1024 * 1024;

/* the same codes as server/lib/business.js BANKS */
const BANKS = [['bbl', T('ธนาคารกรุงเทพ')], ['kbank', T('ธนาคารกสิกรไทย')], ['ktb', T('ธนาคารกรุงไทย')], ['scb', T('ธนาคารไทยพาณิชย์')],
  ['bay', T('ธนาคารกรุงศรีอยุธยา')], ['ttb', T('ธนาคารทหารไทยธนชาต')], ['gsb', T('ธนาคารออมสิน')], ['baac', T('ธ.ก.ส.')],
  ['ghb', T('ธนาคารอาคารสงเคราะห์')], ['kkp', T('ธนาคารเกียรตินาคินภัทร')], ['cimb', T('ธนาคารซีไอเอ็มบี ไทย')], ['uob', T('ธนาคารยูโอบี')],
  ['lhb', T('ธนาคารแลนด์ แอนด์ เฮ้าส์')], ['tisco', T('ธนาคารทิสโก้')], ['icbc', T('ธนาคารไอซีบีซี (ไทย)')]];
const NEED = { legalName: T('ชื่อตามทะเบียน'), taxId: T('เลขประจำตัวผู้เสียภาษี'), registeredAddress: T('ที่อยู่ตามทะเบียน'),
  promptpayId: T('เลขพร้อมเพย์'), bankAccountNo: T('เลขบัญชี'), accountName: T('ชื่อบัญชี'), book: T('หน้าสมุดบัญชี') };
const SAY = { owner_only: T('เฉพาะเจ้าของร้านดูและแก้บัญชีรับเงินได้'), bad_tax_id: T('เลขประจำตัวผู้เสียภาษีไม่ถูกต้อง ตรวจอีกครั้ง'),
  bad_promptpay: T('พร้อมเพย์ใช้เบอร์มือถือ 10 หลัก หรือเลข 13 หลัก'), bad_account: T('เลขบัญชีเป็นตัวเลข 10–15 หลัก'),
  bank_pair: T('เลือกธนาคารคู่กับเลขบัญชี'), bad_branch: T('รหัสสาขาเป็นตัวเลข 5 หลัก'), not_a_document: T('ไฟล์นี้ไม่ใช่ JPG, PNG หรือ PDF'),
  file_too_large: T('ไฟล์ใหญ่เกิน 10 MB'), too_short: T('ข้อมูลบางช่องสั้นเกินไป'), file_missing: T('ไม่พบไฟล์ ส่งไฟล์ใหม่อีกครั้ง') };
const problem = (e) => (e.code === 'incomplete' ? T('ยังขาด: {list}', { list: (e.body?.missing || []).map((k) => NEED[k] || k).join(', ') })
  : SAY[e.code] || SAY[e.body?.issues?.[0]?.message] || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'));

/** a Thai tax ID: 13 digits, the last one a check digit (server/lib/business.js validTaxId) */
const validTaxId = (s) => {
  if (!/^\d{13}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(s[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(s[12]);
};
const digits = (s) => String(s || '').replace(/[\s-]/g, '');

const STATUS = {
  none: [T('ยังไม่ได้ส่ง'), 'plain'], draft: [T('ยังไม่ได้ส่ง'), 'plain'], submitted: [T('รอทีมงานตรวจ'), 'warn'],
  approved: [T('ผ่านการตรวจแล้ว'), 'good'], rejected: [T('ทีมงานขอให้แก้'), 'bad'],
};
const statusHTML = (d) => {
  const p = d.profile, st = p?.status || 'none', [label, tone] = STATUS[st];
  const line = st === 'submitted' ? T('ส่งเมื่อ {time} · ทีมงานตรวจภายใน 1 วันทำการ แล้วแจ้งผลทางอีเมล', { time: when(p.submittedAt) })
    : st === 'approved' ? T('ตรวจเมื่อ {time} · ใช้รับเงินในรอบโอนรายสัปดาห์ แก้ข้อมูลแล้วต้องให้ทีมตรวจใหม่', { time: when(p.verifiedAt) })
      : st === 'rejected' ? '' : T('กรอกให้ครบ แนบหน้าสมุดบัญชี แล้วกด "ส่งให้ทีมตรวจ" · ระหว่างนี้ยังโอนเงินให้ร้านไม่ได้');
  const list = ['legalName', 'taxId', 'registeredAddress', p?.payoutMethod === 'bank' ? 'bankAccountNo' : 'promptpayId', 'accountName', 'book'];
  return `<section class="gk-card cn-biz__status">
    <div class="cn-biz__statushead"><b>${T('สถานะการตรวจ')}</b>${C.tag(label, tone)}</div>
    ${st === 'rejected' ? `<div class="cn-biz__note"><small>${T('ข้อความจากทีมงาน')}</small><p>${esc(p.reviewNote || '')}</p></div>
      <p class="cn-muted">${T('แก้ตามข้อความ แล้วกด "ส่งให้ทีมตรวจ" อีกครั้ง')}</p>` : `<p class="cn-muted">${line}</p>`}
    ${['none', 'draft', 'rejected'].includes(st) ? `<ul class="cn-biz__need">${list.map((k) => {
      const done = !d.missing.includes(k);
      return `<li class="${done ? 'is-done' : ''}">${icon(done ? 'check' : 'minus')}<span>${NEED[k]}</span></li>`;
    }).join('')}</ul>` : ''}
  </section>`;
};

const bookHTML = (b) => (b ? `<div class="cn-biz__file">
    <span class="cn-biz__fileicon" aria-hidden="true">${icon(b.mime === 'application/pdf' ? 'file' : 'image')}</span>
    <span class="cn-biz__filename"><b>${esc(b.name)}</b><small class="cn-muted">${C.formatBytes(b.size)}</small></span>
    ${C.btn(T('ดูไฟล์'), { size: 'sm', icon: 'eye', attrs: 'data-view' })}
    ${C.btn(T('เปลี่ยนไฟล์'), { size: 'sm', attrs: 'data-replace' })}
  </div>` : '<div data-drop></div>');

const formHTML = (p) => {
  const v = p || {}, method = v.payoutMethod || 'promptpay';
  return `<form class="cn-biz__forms" data-form novalidate>
  <section class="gk-card cn-biz__card">
    <h2 class="cn-h3">${T('ข้อมูลผู้ประกอบการ')}</h2>
    <p class="cn-muted">${T('ตรงกับทะเบียนพาณิชย์หรือหนังสือรับรองบริษัทที่แนบตอนสมัคร')}</p>
    <div class="cn-form__2">
      ${field(T('ประเภท'), C.select([['person', T('บุคคลธรรมดา')], ['company', T('นิติบุคคล (บริษัท ห้างหุ้นส่วน)')]], v.entityType || 'person', 'name="entityType"'))}
      ${field(T('ชื่อตามทะเบียน'), inp('legalName', v.legalName, 'maxlength="200" autocomplete="organization"'), `<span data-name-hint></span>`)}
      ${field(T('เลขประจำตัวผู้เสียภาษี (13 หลัก)'), inp('taxId', v.taxId, 'inputmode="numeric" maxlength="17" autocomplete="off"'), T('บุคคลธรรมดาใช้เลขบัตรประชาชน'))}
      ${field(T('สาขา'), inp('branchCode', v.branchCode || '00000', 'inputmode="numeric" maxlength="5" pattern="[0-9]{5}"'), T('00000 = สำนักงานใหญ่'))}
      ${field(T('จดทะเบียนภาษีมูลค่าเพิ่ม (VAT)'), C.select([['no', T('ยังไม่ได้จด')], ['yes', T('จดแล้ว')]], v.vatRegistered ? 'yes' : 'no', 'name="vat"'), T('มีผลกับใบกำกับภาษีค่าคอมมิชชัน'))}
      ${field(T('ที่อยู่ตามทะเบียน'), `<textarea class="gk-input" name="registeredAddress" rows="2" maxlength="500" placeholder="${T('บ้านเลขที่ ถนน ตำบล อำเภอ จังหวัด รหัสไปรษณีย์')}">${esc(v.registeredAddress || '')}</textarea>`)}
    </div>
  </section>
  <section class="gk-card cn-biz__card">
    <h2 class="cn-h3">${T('บัญชีรับเงินค่าเช่า')}</h2>
    <p class="cn-muted">${T('ชื่อบัญชีต้องตรงกับชื่อตามทะเบียนด้านบน')}</p>
    <div class="cn-form__2">
      ${field(T('ช่องทางหลัก'), C.select([['promptpay', T('พร้อมเพย์ (แนะนำ)')], ['bank', T('บัญชีธนาคาร')]], method, 'name="payoutMethod"'))}
      <div data-pp>${field(T('พร้อมเพย์'), inp('promptpayId', v.promptpayId, 'inputmode="numeric" maxlength="17" autocomplete="off"'), T('เบอร์มือถือ 10 หลัก หรือเลข 13 หลัก'))}</div>
    </div>
    <div class="cn-biz__bank">
      ${field(`<span data-bank-label></span>`, C.select([['', T('เลือกธนาคาร')], ...BANKS], v.bankCode || '', 'name="bankCode"'))}
      ${field(T('เลขบัญชี'), inp('bankAccountNo', v.bankAccountNo, 'inputmode="numeric" maxlength="20" autocomplete="off"'))}
      ${field(T('ชื่อบัญชี'), inp('accountName', v.accountName, 'maxlength="200"'))}
    </div>
    <div class="gk-field"><span>${T('หน้าสมุดบัญชี หรือหน้าแอปธนาคารที่เห็นชื่อและเลขบัญชี')}</span><div data-book>${bookHTML(v.book)}</div></div>
  </section>
</form>`;
};

export default {
  head: () => ({ eyebrow: T('ร้านของคุณ'), title: T('ธุรกิจและบัญชีรับเงิน'), sub: T('ใช้ออกใบกำกับภาษีและโอนเงินค่าเช่าให้ร้าน · ทีมงานตรวจก่อนใช้จริง') }),
  body: () => (store.remote
    ? `<div class="cn-biz" data-biz><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`
    : C.empty('store', T('ใช้ได้เมื่อต่อกับเซิร์ฟเวอร์'), T('หน้านี้เก็บข้อมูลภาษีและบัญชีรับเงินจริงในฐานข้อมูล'))),
  mount(el) {
    const box = el.querySelector('[data-biz]'); if (!box) return;
    let gone = false, d = null, drop = null;
    const form = () => box.querySelector('[data-form]');

    /* the fields that depend on others: the name's hint, PromptPay shown or not, the bank as the main or the backup account */
    const follow = () => {
      const f = form(); if (!f) return;
      const company = f.entityType.value === 'company', bank = f.payoutMethod.value === 'bank';
      f.querySelector('[data-name-hint]').textContent = company ? T('ชื่อบริษัทเต็ม เช่น บริษัท นิมมาน วีลส์ จำกัด') : T('ชื่อ-นามสกุลตามบัตรประชาชน');
      f.querySelector('[data-pp]').hidden = bank;
      f.querySelector('[data-bank-label]').textContent = bank ? T('ธนาคาร') : T('ธนาคาร (สำรอง ไม่บังคับ)');
      const tax = digits(f.taxId.value);
      f.taxId.setCustomValidity(tax && !validTaxId(tax) ? SAY.bad_tax_id : '');
      const pp = digits(f.promptpayId.value);
      f.promptpayId.setCustomValidity(!bank && pp && !(/^0\d{9}$/.test(pp) || validTaxId(pp)) ? SAY.bad_promptpay : '');
      const acc = digits(f.bankAccountNo.value);
      f.bankAccountNo.setCustomValidity(acc && !/^\d{10,15}$/.test(acc) ? SAY.bad_account : !acc !== !f.bankCode.value ? SAY.bank_pair : '');
    };
    const read = () => {
      const f = form(), v = Object.fromEntries(new FormData(f));
      return { entityType: v.entityType, legalName: v.legalName.trim(), taxId: digits(v.taxId), branchCode: digits(v.branchCode) || '00000',
        vatRegistered: v.vat === 'yes', registeredAddress: v.registeredAddress.trim(), payoutMethod: v.payoutMethod,
        promptpayId: v.payoutMethod === 'bank' ? '' : digits(v.promptpayId), bankCode: v.bankCode || null, bankAccountNo: digits(v.bankAccountNo), accountName: v.accountName.trim() };
    };
    const changed = () => {
      const p = d.profile; if (!p) return true;
      const v = read();
      return Object.keys(v).some((k) => String(v[k] ?? '') !== String((k === 'promptpayId' && v.payoutMethod === 'bank' ? '' : p[k]) ?? ''));
    };
    const side = () => { box.querySelector('[data-side]').innerHTML = statusHTML(d); };
    const took = (next) => { d = next; side(); };

    /* the bank book: a drop zone until there is one, then its name with "view" and "replace" (the picker opens in place) */
    const mountBook = (b, { cancel = false } = {}) => {
      const slot = box.querySelector('[data-book]');
      drop?.destroy(); drop = null;
      slot.innerHTML = b ? bookHTML(b) : `<div data-drop></div>${cancel ? `<div class="cn-doc__cancel">${C.btn(T('ใช้ไฟล์เดิม'), { size: 'sm', variant: 'ghost', attrs: 'data-keep' })}</div>` : ''}`;
      if (b) return null;
      drop = C.fileDrop(slot.querySelector('[data-drop]'), {
        accept: 'image/jpeg,image/png,application/pdf', multiple: false, maxSize: MAX_DOC, compact: true,
        words: { hint: T('JPG, PNG หรือ PDF · ไม่เกิน 10 MB') },
        upload: async (file, { progress }) => {
          const fd = new FormData(); fd.append('file', file);
          progress?.(0.4);
          const r = await call('/business/book', { method: 'POST', body: fd });
          setTimeout(() => { if (!gone && slot.isConnected) { took(r); mountBook(r.profile.book); toast(T('แนบหน้าสมุดบัญชีแล้ว'), { icon: 'check' }); } }, 700);   // the tick shows first
          return r.profile.book;
        },
        onError: ({ reason, error }) => { const code = reason === 'upload' ? error?.code : reason; if (!quiet(error)) toast(SAY[code] || T('ส่งไฟล์ไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); },
      });
      return drop;
    };
    const view = async (btn) => {
      btn.disabled = true;
      let url;
      try {
        const r = await fetch('/api/partner/business/book', { credentials: 'same-origin', headers: { 'x-shop-id': shopId() } });
        if (!r.ok) throw Object.assign(new Error('fetch'), { code: (await r.json().catch(() => ({}))).error });
        url = URL.createObjectURL(await r.blob());
      } catch (err) { toast(SAY[err.code] || T('เปิดไฟล์ไม่ได้ ลองอีกครั้ง'), { warn: true }); return; } finally { btn.disabled = false; }
      const b = d.profile.book, free = () => setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (b.mime !== 'application/pdf') { lightbox([{ src: url, alt: b.name, caption: b.name, from: btn }], { onClose: free }); return; }
      modal({ title: T('หน้าสมุดบัญชี'), sub: `${esc(b.name)} · ${C.formatBytes(b.size)}`, size: 'lg', anchor: btn,
        body: C.raw(`<object class="cn-pdfview" data="${url}" type="application/pdf" aria-label="${esc(b.name)}"><div class="cn-pdfview__alt"><p>${T('เบราว์เซอร์นี้แสดง PDF ในหน้าไม่ได้')}</p></div></object>`),
        foot: C.raw(C.btn(T('ปิด'), { variant: 'primary', attrs: 'data-close' })), onClose: free });
    };

    const save = async (submit, btn) => {
      const f = form();
      follow();
      if (!f.reportValidity()) return;
      const st = d.profile?.status;
      if ((st === 'approved' || st === 'submitted') && changed()
        && !(await confirm({ title: T('แก้ข้อมูลที่ส่งแล้ว?'), anchor: btn, ok: submit ? T('แก้และส่งให้ทีมตรวจ') : T('บันทึกเป็นร่าง'),
          body: st === 'approved' ? T('บัญชีนี้ผ่านการตรวจแล้ว ถ้าแก้ ต้องให้ทีมงานตรวจใหม่ และจะยังไม่โอนเงินเข้าบัญชีใหม่จนกว่าจะผ่าน')
            : T('ข้อมูลกำลังรอทีมงานตรวจ ถ้าแก้ ต้องส่งให้ทีมตรวจอีกครั้ง') }))) return;
      for (const b of box.querySelectorAll('[data-save], [data-submit]')) b.disabled = true;
      try {
        took(await call('/business', { method: 'PUT', body: { ...read(), submit } }));
        toast(submit ? T('ส่งให้ทีมตรวจแล้ว ทีมงานจะแจ้งผลทางอีเมล') : T('บันทึกร่างแล้ว'), { icon: 'check' });
      } catch (err) { if (!quiet(err)) toast(problem(err), { warn: true }); }
      for (const b of box.querySelectorAll('[data-save], [data-submit]')) b.disabled = false;
    };

    const draw = () => {
      box.innerHTML = `<div class="cn-biz__cols">
        ${formHTML(d.profile)}
        <aside class="cn-biz__side">
          <div data-side></div>
          <section class="cn-biz__why">
            <b>${icon('info')} ${T('ใช้ทำอะไร')}</b>
            <ul>
              <li>${T('โอนค่าเช่าที่ลูกค้าจ่ายออนไลน์ให้ร้านทุกสัปดาห์')}</li>
              <li>${T('ออกใบกำกับภาษีค่าคอมมิชชันในชื่อร้าน')}</li>
              <li>${T('เห็นเฉพาะเจ้าของร้านและทีมงานเช่าง่าย')}</li>
            </ul>
          </section>
        </aside>
      </div>
      <div class="gk-card cn-prev__acts cn-biz__bar"><span class="cn-muted">${T('ทุกการแก้และการส่งเก็บประวัติไว้ · ผู้จัดการและพนักงานไม่เห็นหน้านี้')}</span>
        <span class="cn-biz__btns">${C.btn(T('บันทึกร่าง'), { attrs: 'data-save' })}${C.btn(T('ส่งให้ทีมตรวจ'), { variant: 'primary', icon: 'send', attrs: 'data-submit' })}</span></div>`;
      side();
      mountBook(d.profile?.book);
      follow();
      const f = form();
      f.addEventListener('input', follow);
      f.addEventListener('change', follow);
      f.addEventListener('submit', (e) => e.preventDefault());
      box.addEventListener('click', (e) => {
        const t = e.target.closest('button'); if (!t) return;
        if (t.matches('[data-save]')) save(false, t);
        else if (t.matches('[data-submit]')) save(true, t);
        else if (t.matches('[data-view]')) view(t);
        else if (t.matches('[data-replace]')) mountBook(null, { cancel: true })?.browse();
        else if (t.matches('[data-keep]')) mountBook(d.profile?.book);
      });
    };

    call('/business').then((r) => { if (!gone) { d = r; draw(); } })
      .catch((err) => {
        if (gone) return;
        box.innerHTML = err.code === 'owner_only' ? C.empty('lock', T('เฉพาะเจ้าของร้าน'), T('ข้อมูลภาษีและบัญชีรับเงินเห็นและแก้ได้เฉพาะเจ้าของร้าน'))
          : `<p class="cn-busy">${T('โหลดไม่ได้ ลองใหม่อีกครั้ง')}</p>`;
      });
    return () => { gone = true; drop?.destroy(); };
  },
};
