/* ธุรกิจและบัญชีรับเงิน (0053, 0079, server/routes/partner-business.js): three cards, each sent to the team and checked on
   its own: who the shop is for the tax papers, its VAT registration (with the ภ.พ.20), and where its money goes (with a
   page of the bank book). A card's button comes once something in it has changed. Beside them, once there is room: where
   the checks stand, and what the shop is left with from a price with and without VAT.
   The owner only. What is typed stays while one card is sent. Papers open in place: a photo in the kit's lightbox, a PDF
   in a dialog. Mockup B in mockups/payment-method (biz.js). */
import * as C from '@gecko-ui-kit/components';
import { toast, confirm, modal, lightbox } from '@gecko-ui-kit/overlays';
import { store, MY_SHOP } from '../../../store.js';
import { api, quiet } from '../../../remote.js';
import { icon, esc, LOCALE } from '../../../ui.js';
import { T, LANG } from '../../../i18n.js';
import { COMMISSION, PREFERRED_COMMISSION } from '../../../config.js';
import { MODELS } from '../../../data/catalog.js';
import { inp } from './partner-setup.js';
import { choiceName, choicePairs } from '../../../data/choices.js';
import { ADDRESS_KEYS, cleanAddress } from '../../../data/address.js';
import { addressChecks, addressFields, bindAddress } from '../../../address-fields.js';
import { errorText } from '../../../error-words.js';
import { shopShare } from '../../../shop-share.js';

const shopId = () => store.me()?.shops?.[0]?.shopId;
const call = (path, opts = {}) => api(`/partner/business${path}`, { ...opts, shop: shopId() });
const MAX_DOC = 10 * 1024 * 1024;
const digits = (s) => String(s || '').replace(/[\s-]/g, '');
/* today in Thailand: a registration cannot start tomorrow */
const today = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10);

/** a Thai tax ID: 13 digits, the last one a check digit (server/lib/business.js validTaxId) */
const validTaxId = (s) => {
  if (!/^\d{13}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(s[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(s[12]);
};

/* banks: catalog.choices 'bank' (0062, หลังบ้าน › รายการตัวเลือก) · a bank since archived stays on the account that has it */
const banksWith = (code) => { const live = choicePairs('bank', LANG); return [['', T('เลือกธนาคาร')], ...(code && !live.some(([c]) => c === code) ? [...live, [code, choiceName('bank', code, LANG)]] : live)]; };

const SAY = { owner_only: T('เฉพาะเจ้าของร้านดูและแก้บัญชีรับเงินได้'), bad_tax_id: T('เลขไม่ถูกต้อง ตรวจให้ครบ 13 หลัก'),
  bad_promptpay: T('พร้อมเพย์ใช้เบอร์มือถือ 10 หลัก หรือเลข 13 หลัก'), bad_account: T('เลขบัญชีเป็นตัวเลข 10–15 หลัก'),
  bank_pair: T('เลือกธนาคารคู่กับเลขบัญชี'), bad_branch: T('รหัสสาขาเป็นตัวเลข 5 หลัก'), bad_vat_day: T('วันที่ต้องไม่เกินวันนี้'),
  address_missing: T('กรอกที่อยู่ให้ครบ'), bad_postcode: T('รหัสไปรษณีย์มี 5 หลัก'), bad_place: T('จังหวัด อำเภอ และตำบลไม่ตรงกัน เลือกใหม่อีกครั้ง'),
  incomplete: T('แนบไฟล์ก่อนส่ง'), not_a_document: T('ไฟล์นี้ไม่ใช่ JPG, PNG หรือ PDF'), file_too_large: T('ไฟล์ใหญ่เกิน 10 MB'), too_short: T('ข้อมูลบางช่องสั้นเกินไป'),
  name_not_allowed: T('ข้อความมีอักขระที่ใช้ไม่ได้ ลองพิมพ์ใหม่'), file_missing: T('ไม่พบไฟล์ ส่งไฟล์ใหม่อีกครั้ง') };
const sayOf = (e) => SAY[e.code] || SAY[e.body?.issues?.[0]?.message] || errorText(e) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง');

const TAG = { none: [T('ยังไม่ได้ส่ง'), 'plain'], draft: [T('ยังไม่ได้ส่ง'), 'plain'], submitted: [T('รอทีมงานตรวจ'), 'warn'],
  approved: [T('ผ่านการตรวจแล้ว'), 'good'], rejected: [T('ทีมงานขอให้แก้'), 'bad'], off: [T('ไม่ได้จด'), 'plain'] };
const MARK = { submitted: 'clock', approved: 'check', rejected: 'alert' };
const stateOf = (d, k) => d[k]?.status || (k === 'vat' ? 'off' : 'none');

/* ---------- the three parts ----------
   from(d): what the form starts with · html(v): its fields · checks(v) · body(v): what the server gets · file: its paper */
const text = (name, value, more = '') => inp(name, value, `autocomplete="off" ${more}`);
const PARTS = {
  identity: {
    icon: 'store', title: T('ผู้ประกอบการ'),
    from: ({ identity: x }) => ({ entityType: x?.entityType || 'person', legalName: x?.legalName || '', taxId: x?.taxId || '', branchCode: x?.branchCode || '00000', address: cleanAddress(x?.address) }),
    html: (v, d) => { const company = v.entityType === 'company'; return `
      ${C.seg('entityType', [['person', T('บุคคลธรรมดา')], ['company', T('นิติบุคคล')]], v.entityType, { size: 'sm' })}
      <div class="cn-biz__grid">
        ${C.field(company ? T('ชื่อบริษัทหรือห้างหุ้นส่วน') : T('ชื่อ-นามสกุล'), text('legalName', v.legalName, 'maxlength="200"'))}
        ${C.field(company ? T('เลขผู้เสียภาษี 13 หลัก') : T('เลขบัตรประชาชน 13 หลัก'), text('taxId', v.taxId, 'inputmode="numeric" maxlength="17"'))}
        ${company ? C.field(T('รหัสสาขา'), text('branchCode', v.branchCode, 'inputmode="numeric" maxlength="5"'), T('00000 = สำนักงานใหญ่')) : ''}
      </div>
      ${d.identity?.oldAddress ? `<p class="cn-biz__old">${icon('info')}<span>${T('ที่อยู่ที่เคยกรอก')}: ${esc(d.identity.oldAddress)}<br>${T('เมื่อแก้ครั้งต่อไป กรอกแยกช่องด้านล่าง')}</span></p>` : ''}
      ${addressFields(v.address)}`; },
    bind: (f, v) => bindAddress(f, v.address),
    checks: (v) => ({ legalName: (x) => String(x || '').trim().length < 2 && T('กรอกชื่อตามทะเบียน'), taxId: (x) => !validTaxId(digits(x)) && SAY.bad_tax_id,
      branchCode: (x) => v.entityType === 'company' && !/^\d{5}$/.test(digits(x)) && SAY.bad_branch, ...addressChecks }),
    body: (v) => ({ entityType: v.entityType, legalName: v.legalName.trim(), taxId: digits(v.taxId), branchCode: v.entityType === 'company' ? digits(v.branchCode) : '00000', address: cleanAddress(v.address) }),
    /* the account and the ภ.พ.20 were checked against this name and number */
    ask: (v, d) => {
      const x = d.identity, after = [d.payout?.status === 'approved' && T('บัญชีรับเงิน'), d.vat && (d.vat.status === 'approved' || d.vat.stillInForce) && T('ทะเบียน VAT')].filter(Boolean);
      if (!x || !after.length || (x.entityType === v.entityType && x.legalName === v.legalName.trim() && x.taxId === digits(v.taxId))) return null;
      return { title: T('เปลี่ยนชื่อหรือเลขผู้เสียภาษี?'), ok: T('ส่งให้ทีมงานตรวจ'),
        body: `${T('ทีมงานต้องตรวจใหม่ด้วย: {list}', { list: after.join(', ') })}${d.payout?.status === 'approved' ? ` · ${T('ระหว่างรอตรวจยังไม่โอนเงินค่าเช่าให้ร้าน')}` : ''}` };
    },
  },
  vat: {
    icon: 'file', title: T('ภาษีมูลค่าเพิ่ม (VAT)'), file: { path: '/vat/doc', of: (d) => d.vat?.doc, label: T('ใบ ภ.พ.20'), need: T('แนบใบ ภ.พ.20') },
    from: ({ vat: x }) => ({ reg: x ? 'yes' : 'no', registeredOn: x?.registeredOn || '' }),
    html: (v, d) => `${C.seg('reg', [['no', T('ยังไม่ได้จด')], ['yes', T('จดแล้ว')]], v.reg, { size: 'sm' })}
      ${v.reg === 'yes' ? `<div class="cn-biz__grid">${C.field(T('วันที่เริ่มจด'), inp('registeredOn', v.registeredOn, `type="date" min="1992-01-01" max="${today()}"`))}${fileField('vat')}</div>
      ${d.vat?.stillInForce ? `<p class="cn-muted">${T('ใบเดิมยังใช้ได้จนกว่าใบใหม่ผ่านการตรวจ')}</p>` : ''}`
    : `<p class="cn-muted">${T('ลูกค้าขอใบกำกับภาษีจากร้านไม่ได้ · รายรับเกิน 1.8 ล้านบาทต่อปี ต้องยื่นจดภายใน 30 วัน')}</p>`}`,
    checks: (v) => (v.reg === 'yes' ? { registeredOn: (x) => (!x ? T('ใส่วันที่เริ่มจด') : x > today() ? SAY.bad_vat_day : '') } : {}),
    words: { min: () => T('ตรวจช่องนี้อีกครั้ง'), max: () => SAY.bad_vat_day },   // the kit's own say the day as 2026-01-31
    body: (v) => (v.reg === 'yes' ? { registeredOn: v.registeredOn } : null),
    leaves: (v) => v.reg === 'no',
    ask: (v) => (v.reg === 'no' ? { title: T('เปลี่ยนเป็นไม่ได้จด VAT?'), ok: T('เปลี่ยน'), body: T('ลูกค้าใหม่จะขอใบกำกับภาษีไม่ได้ ถ้าจดใหม่ต้องส่งใบ ภ.พ.20 ให้ทีมงานตรวจอีกครั้ง') } : null),
  },
  payout: {
    icon: 'wallet', title: T('บัญชีรับเงิน'), file: { path: '/payout/book', of: (d) => d.payout?.book, label: T('หน้าสมุดบัญชี'), need: T('แนบหน้าสมุดบัญชี') },
    from: ({ payout: x }) => ({ payoutMethod: x?.payoutMethod || 'promptpay', promptpayId: x?.promptpayId || '', bankCode: x?.bankCode || '', bankAccountNo: x?.bankAccountNo || '', accountName: x?.accountName || '' }),
    html: (v, d) => { const bank = v.payoutMethod === 'bank'; return `
      ${C.seg('payoutMethod', [['promptpay', T('พร้อมเพย์')], ['bank', T('บัญชีธนาคาร')]], v.payoutMethod, { size: 'sm' })}
      <div class="cn-biz__grid">
        ${bank ? '' : C.field(T('เลขพร้อมเพย์'), text('promptpayId', v.promptpayId, 'inputmode="numeric" maxlength="17"'))}
        ${bank ? bankFields(v, T('ธนาคาร'), T('เลขบัญชี')) : ''}
        ${C.field(T('ชื่อบัญชี'), text('accountName', v.accountName, 'maxlength="200"'), T('ตรงกับชื่อผู้ประกอบการด้านบน'))}
        ${!bank && backup(d) ? bankFields(v, T('ธนาคารสำรอง'), T('เลขบัญชีสำรอง')) : ''}
        ${fileField('payout')}
      </div>`; },
    checks: (v) => ({ accountName: (x) => String(x || '').trim().length < 2 && T('กรอกชื่อบัญชี'),
      ...(v.payoutMethod === 'bank' ? { bankCode: (x) => !x && T('เลือกธนาคาร'), bankAccountNo: (x) => !/^\d{10,15}$/.test(digits(x)) && SAY.bad_account }
        : { promptpayId: (x) => !(/^0\d{9}$/.test(digits(x)) || validTaxId(digits(x))) && SAY.bad_promptpay,
          bankAccountNo: (x, all) => (digits(x) && !/^\d{10,15}$/.test(digits(x)) ? SAY.bad_account : !digits(x) !== !all.bankCode && SAY.bank_pair) }) }),
    body: (v, d) => { const bank = v.payoutMethod === 'bank', keep = bank || backup(d);
      return { payoutMethod: v.payoutMethod, promptpayId: bank ? '' : digits(v.promptpayId), bankCode: (keep && v.bankCode) || null, bankAccountNo: keep ? digits(v.bankAccountNo) : '', accountName: v.accountName.trim() }; },
    ask: (v, d) => (d.payout?.status === 'approved' ? { title: T('แก้บัญชีที่ผ่านการตรวจแล้ว?'), ok: T('ส่งให้ทีมงานตรวจ'), body: T('ทีมงานต้องตรวจใหม่ ระหว่างรอตรวจยังไม่โอนเงินค่าเช่าให้ร้าน') } : null),
  },
};
const KEYS = Object.keys(PARTS);
/* PromptPay needs no bank account; one the shop gave before stays on the page as the backup, to change or to clear */
const backup = (d) => d.payout?.payoutMethod === 'promptpay' && !!d.payout.bankAccountNo;
const bankFields = (v, bankLabel, noLabel) => `${C.field(bankLabel, C.select(banksWith(v.bankCode), v.bankCode, 'name="bankCode"'))}${C.field(noLabel, text('bankAccountNo', v.bankAccountNo, 'inputmode="numeric" maxlength="20"'))}`;
const fileField = (k) => `<div class="gk-field"><span>${PARTS[k].file.label}</span><div data-file></div></div>`;
const fileHTML = (b) => `<div class="cn-biz__file">${icon(b.mime === 'application/pdf' ? 'file' : 'image')}<span>${esc(b.name)}</span>
  ${C.btn(T('ดู'), { size: 'sm', variant: 'ghost', attrs: `data-view aria-label="${T('ดูไฟล์')}"` })}${C.btn(T('เปลี่ยน'), { size: 'sm', variant: 'ghost', attrs: `data-again aria-label="${T('เปลี่ยนไฟล์')}"` })}</div>`;

/* ---------- what the shop is left with ---------- */
const money = (n) => `${n < 0 ? '−' : ''}฿${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;   // to the satang, so the lines add up
const rate = () => store.promo().commissionRate ?? (store.promo().preferred ? PREFERRED_COMMISSION : COMMISSION);
let model = '';
const shareHTML = (registered) => {
  const fleet = store.shop(MY_SHOP)?.fleet || [], line = fleet.find((x) => x.model === model) || fleet[0], price = line?.price || 250;
  const s = shopShare(price, { rate: rate(), registered }), pct = `${+(rate() * 100).toFixed(2)}%`;
  const rows = [[T('ลูกค้าจ่าย'), s.price, ''], [T('ค่าคอมมิชชัน {pct}', { pct }), -s.fee, ''], registered ? [T('VAT 7% ที่ร้านนำส่ง'), -s.vat, ''] : [T('VAT ของค่าคอมมิชชัน'), -s.feeVat, ''], [T('ร้านได้'), s.left, 'is-total']];
  return `<div class="cn-biz__sharehead"><h2 class="cn-h3">${T('ร้านได้เท่าไร')}</h2>${fleet.length ? C.select(fleet.map((x) => [x.model, MODELS[x.model]?.name ?? x.model]), line.model, `data-model aria-label="${T('รุ่นรถ')}"`) : ''}</div>
    <dl class="cn-biz__sum">${rows.map(([k, n, cls]) => `<div class="${cls}"><dt>${k}</dt><dd>${money(n)}</dd></div>`).join('')}</dl>
    <p class="cn-muted">${registered ? T('ต่อวัน · ราคาที่ตั้งรวม VAT แล้ว ลูกค้าทุกคนจ่ายเท่ากัน') : T('ต่อวัน · ร้านที่ไม่ได้จด VAT ไม่ต้องนำส่ง VAT ของค่าเช่า')}</p>`;
};

export default {
  head: () => ({ eyebrow: T('ร้านของคุณ'), title: T('ธุรกิจและบัญชีรับเงิน'), sub: T('ใช้ออกใบกำกับภาษีและโอนเงินค่าเช่าให้ร้าน · ทีมงานตรวจก่อนใช้จริง') }),
  body: () => (store.remote
    ? `<div class="cn-biz" data-biz><p class="cn-loading">${T('กำลังโหลด…')}</p></div>`
    : C.empty('store', T('ใช้ได้เมื่อต่อกับเซิร์ฟเวอร์'), T('หน้านี้เก็บข้อมูลภาษีและบัญชีรับเงินจริงในฐานข้อมูล'))),
  mount(el) {
    const box = el.querySelector('[data-biz]'); if (!box) return;
    let gone = false, d = null;
    const typed = {}, live = {};   // per part: what is in its form now ({ v, file, again }), and its form and drop zone to take down
    const $ = (s, r = box) => r.querySelector(s);

    /* the tags, the team's messages and the list of checks: drawn again without touching what is typed */
    const paint = () => {
      for (const k of KEYS) {
        const st = stateOf(d, k), x = d[k];
        $(`[data-tag="${k}"]`).innerHTML = C.tag(...TAG[st]);
        $(`[data-why="${k}"]`).innerHTML = st === 'rejected' ? `<p class="cn-biz__why">${icon('alert')}<span><b>${T('ข้อความจากทีมงาน')}</b> ${esc(x.reviewNote || '')}</span></p>` : '';
      }
      $('[data-checks]').innerHTML = KEYS.map((k) => { const st = stateOf(d, k), at = { submitted: d[k]?.submittedAt, approved: d[k]?.verifiedAt }[st];
        return `<li class="is-${st}">${icon(MARK[st] || 'minus')}<span>${PARTS[k].title}</span><small>${TAG[st][0]}${at ? ` · ${new Date(at).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' })}` : ''}</small></li>`; }).join('');
    };
    const share = () => { $('[data-share]').innerHTML = shareHTML(typed.vat.v.reg === 'yes'); };

    /* the paper, opened in place */
    const view = async (k, btn) => {
      const f = PARTS[k].file, b = f.of(d);
      btn.disabled = true;
      let url;
      try {
        const r = await fetch(`/api/partner/business${f.path}`, { credentials: 'same-origin', headers: { 'x-shop-id': shopId() } });
        if (!r.ok) throw Object.assign(new Error('fetch'), { code: (await r.json().catch(() => ({}))).error });
        url = URL.createObjectURL(await r.blob());
      } catch (err) { toast(SAY[err.code] || errorText(err) || T('เปิดไฟล์ไม่ได้ ลองอีกครั้ง'), { warn: true }); return; } finally { btn.disabled = false; }
      const free = () => setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (b.mime !== 'application/pdf') { lightbox([{ src: url, alt: b.name, caption: b.name, from: btn }], { onClose: free }); return; }
      modal({ title: f.label, sub: `${b.name} · ${C.formatBytes(b.size)}`, size: 'lg', anchor: btn,
        body: C.raw(`<object class="cn-pdfview" data="${url}" type="application/pdf" aria-label="${esc(b.name)}"><div class="cn-pdfview__alt"><p>${T('เบราว์เซอร์นี้แสดง PDF ในหน้าไม่ได้')}</p></div></object>`),
        foot: C.raw(C.btn(T('ปิด'), { variant: 'primary', attrs: 'data-close' })), onClose: free });
    };

    /* one part's form: drawn when the page opens, when a choice changes its fields, and after it is sent */
    const mountForm = (k, focus) => {
      const p = PARTS[k], cur = (typed[k] ||= { v: p.from(d), file: null, again: false }), { v } = cur, host = $(`[data-part="${k}"]`);
      live[k]?.();
      const leaving = !!p.leaves?.(v), asked = ['none', 'draft', 'rejected'].includes(stateOf(d, k));
      host.innerHTML = `<form class="cn-biz__form" novalidate>${p.html(v, d)}
        <div class="cn-biz__acts" data-acts>${C.btn(leaving ? T('บันทึก') : T('ส่งให้ทีมงานตรวจ'), { variant: 'primary', icon: leaving ? 'check' : 'send', type: 'submit' })}</div></form>`;
      const f = $('form', host), slot = $('[data-file]', f), saved = p.file?.of(d), start = JSON.stringify(p.body(p.from(d), d));
      const changed = () => !!cur.file || JSON.stringify(p.body(v, d)) !== start;
      const acts = () => { $('[data-acts]', f).hidden = !(changed() || (asked && !leaving)); };
      let drop = null;
      const fileSays = (say) => { const h = slot?.closest('.gk-field'); if (!h) return; h.querySelector('.gk-field__err')?.remove(); h.classList.toggle('gk-is-bad', !!say); if (say) h.insertAdjacentHTML('beforeend', `<small class="gk-field__hint gk-field__err" role="alert">${say}</small>`); };
      const noFile = () => !!slot && !cur.file && !saved;
      const drawFile = () => {
        drop?.destroy(); drop = null;
        if (!slot) return;
        if (saved && !cur.again) { slot.innerHTML = fileHTML(saved); return; }
        slot.innerHTML = `<div data-drop></div>${saved ? C.btn(T('ใช้ไฟล์เดิม'), { size: 'sm', variant: 'ghost', attrs: 'data-keep' }) : ''}`;
        drop = C.fileDrop($('[data-drop]', slot), { accept: 'image/jpeg,image/png,application/pdf', multiple: false, maxSize: MAX_DOC, compact: true, words: { hint: T('JPG, PNG หรือ PDF · ไม่เกิน 10 MB') },
          onChange: (files) => { cur.file = files.find((x) => x.status === 'done')?.file || null; if (cur.file) fileSays(''); acts(); } });
        if (cur.file) drop.add([cur.file]);   // chosen before the fields were drawn again
      };
      drawFile();
      p.bind?.(f, v);
      C.bindSeg(f, (name, x) => { if (v[name] === x) return; v[name] = x; mountForm(k, `[data-seg="${name}"] [aria-pressed="true"]`); if (k === 'vat') share(); });
      f.addEventListener('input', (e) => { const n = e.target.name; if (!n) return; if (k === 'identity' && ADDRESS_KEYS.includes(n)) v.address[n] = e.target.value; else if (n in v) v[n] = e.target.value; acts(); });
      f.addEventListener('click', (e) => {
        const t = e.target.closest('button'); if (!t) return;
        if (t.matches('[data-view]')) view(k, t);
        else if (t.matches('[data-again]')) { cur.again = true; drawFile(); drop?.browse(); }
        else if (t.matches('[data-keep]')) { cur.again = false; cur.file = null; fileSays(''); drawFile(); acts(); $('[data-again]', slot)?.focus({ preventScroll: true }); }
      });
      const wired = C.form(f, { checks: p.checks(v), words: p.words, onInvalid: () => { if (noFile()) fileSays(p.file.need); },
        submit: async (_, { submitter }) => {
          if (noFile()) { fileSays(p.file.need); return false; }
          const ask = p.ask?.(v, d);
          if (ask && !(await confirm({ ...ask, cancel: T('ไม่เปลี่ยน'), anchor: submitter || $('[type=submit]', f) }))) return { stopped: true };
          const body = p.body(v, d);
          try {
            if (leaving) return await call(`/${k}`, { method: 'DELETE' });
            if (!p.file) return await call(`/${k}`, { method: 'PUT', body });
            const fd = new FormData(); fd.append('data', JSON.stringify(body)); if (cur.file) fd.append('file', cur.file);
            return await call(`/${k}`, { method: 'PUT', body: fd });
          } catch (err) {
            if (quiet(err)) return { stopped: true };
            if (['not_a_document', 'file_too_large'].includes(err.code)) fileSays(SAY[err.code]);
            if (err.code === 'incomplete' && p.file) fileSays(p.file.need);
            const at = Object.fromEntries((err.body?.issues || []).map((i) => [i.path.split('.').pop(), SAY[i.message] || T('ตรวจช่องนี้อีกครั้ง')]).filter(([n]) => f.elements[n]));
            toast(sayOf(err), { warn: true });
            return Object.keys(at).length ? { errors: at } : false;
          }
        },
        onSuccess: (r) => {
          if (gone || !r || r.stopped) return;
          d = r; delete typed[k];
          mountForm(k); paint(); share();
          toast(leaving ? T('บันทึกแล้ว') : T('ส่งให้ทีมงานตรวจแล้ว'), { icon: 'check' });
        } });
      live[k] = () => { wired?.destroy(); drop?.destroy(); live[k] = null; };
      acts();
      if (focus) $(focus, host)?.focus({ preventScroll: true });
    };

    const draw = () => {
      box.innerHTML = `<div class="cn-biz__cols">
        <div class="cn-biz__main">${KEYS.map((k) => `<section class="gk-card cn-biz__card"><header><span class="cn-biz__icon">${icon(PARTS[k].icon)}</span><h2 class="cn-h3">${PARTS[k].title}</h2><span data-tag="${k}"></span></header>
          <div data-why="${k}"></div><div data-part="${k}"></div></section>`).join('')}</div>
        <aside class="cn-biz__side">
          <section class="gk-card cn-biz__card cn-biz__status"><h2 class="cn-h3">${T('การตรวจของทีมงาน')}</h2><ul class="cn-biz__checks" data-checks></ul>
            <p class="cn-muted">${T('ตรวจแยกกันภายใน 1 วันทำการ แจ้งผลทางอีเมล')}</p></section>
          <section class="gk-card cn-biz__card" data-share></section>
          <p class="cn-muted cn-biz__foot">${icon('lock')}${T('เห็นเฉพาะเจ้าของร้านและทีมงานเช่าง่าย')}</p>
        </aside>
      </div>`;
      for (const k of KEYS) mountForm(k);
      paint(); share();
      $('[data-share]').addEventListener('change', (e) => { if (!e.target.matches('[data-model]')) return; model = e.target.value; share(); $('[data-model]')?.focus({ preventScroll: true }); });
    };

    call('').then((r) => { if (!gone) { d = r; draw(); } })
      .catch((err) => {
        if (gone) return;
        box.innerHTML = err.code === 'owner_only' ? C.empty('lock', T('เฉพาะเจ้าของร้าน'), T('ข้อมูลภาษีและบัญชีรับเงินเห็นและแก้ได้เฉพาะเจ้าของร้าน'))
          : `<p class="cn-busy">${T('โหลดไม่ได้ ลองใหม่อีกครั้ง')}</p>`;
      });
    return () => { gone = true; for (const k of KEYS) live[k]?.(); };
  },
};
