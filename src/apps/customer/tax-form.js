/* Asking a shop for a full tax invoice (server/routes/tax-invoices.js): the buyer's details, in a dialog over the booking
   form or the booking's page. The shop issues it; it costs nothing more. Mockup in mockups/payment-method (extras.js).
   The buyer: { type: 'person' | 'company', name, taxId, branchCode, address, email }. */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { addressChecks, addressFields, bindAddress, plainText } from '../../address-fields.js';
import { ADDRESS_KEYS, cleanAddress } from '../../data/address.js';
import { paperLines, splitVat, validEmail, validTaxId } from '../../data/tax-invoice.js';
import { MODELS } from '../../data/catalog.js';
import { errorText } from '../../error-words.js';
import { T } from '../../i18n.js';
import { quiet } from '../../remote.js';
import { openTaxDoc } from '../../tax-doc.js';

const digits = (s) => String(s ?? '').replace(/[\s-]/g, '');
const satang = (baht) => Math.round(baht * 100);
export const FIX_WORDS = { tax_id: T('เลขผู้เสียภาษีไม่ถูกต้อง'), name: T('ชื่อไม่ตรงกับทะเบียน'), address: T('ที่อยู่ไม่ครบ') };

const SAY = { too_short: T('กรอกชื่อที่จะออกในเอกสาร'), bad_tax_id: T('เลขไม่ถูกต้อง ตรวจให้ครบ 13 หลัก'), bad_branch: T('รหัสสาขามี 5 หลัก'),
  address_missing: T('กรอกที่อยู่ให้ครบ'), bad_place: T('จังหวัด อำเภอ และตำบลไม่ตรงกัน เลือกใหม่อีกครั้ง'), bad_postcode: T('รหัสไปรษณีย์มี 5 หลัก'),
  bad_email: T('อีเมลไม่ถูกต้อง'), name_not_allowed: T('ใช้เครื่องหมาย < และ > ไม่ได้') };
const text = (name, value, more = '') => C.input({ value: value || '', a: `name="${name}" autocomplete="off" ${more}` });
const formHTML = (v) => { const company = v.type === 'company'; return `
  ${C.seg('buyertype', [['person', T('บุคคลธรรมดา')], ['company', T('นิติบุคคล')]], v.type, { size: 'sm' })}
  <div class="cn-biz__grid">
    ${C.field(company ? T('ชื่อบริษัท') : T('ชื่อ-นามสกุล'), text('buyer', v.name, 'required maxlength="200"'))}
    ${C.field(company ? T('เลขผู้เสียภาษี 13 หลัก') : T('เลขผู้เสียภาษี 13 หลัก (ถ้ามี)'), text('taxId', v.taxId, 'inputmode="numeric" maxlength="17"'))}
    ${company ? C.field(T('รหัสสาขา'), text('branchCode', v.branchCode, 'inputmode="numeric" maxlength="5"'), T('00000 คือสำนักงานใหญ่')) : ''}
    ${C.field(T('อีเมลรับเอกสาร'), C.input({ type: 'email', value: v.email || '', a: 'name="email" required maxlength="254" autocomplete="email"' }))}
  </div>
  ${addressFields(v.address, company ? T('ที่อยู่ตามทะเบียน') : T('ที่อยู่'))}`; };
/* what the form has → what the server gets, and what the sheet shows */
const buyerOf = (v) => ({ type: v.type, name: v.name.trim(), taxId: digits(v.taxId) || null, branchCode: v.type === 'company' ? digits(v.branchCode) : '00000', address: cleanAddress(v.address), email: v.email.trim() });

/** what the server refused, on the fields of this form: { field: words } · issues: [{ path, message }] of an answer `invalid` */
const refused = (f, issues) => Object.fromEntries((issues || []).map((i) => { const k = i.path.split('.').pop(); return [k === 'name' ? 'buyer' : k, SAY[i.message] || T('ตรวจช่องนี้อีกครั้ง')]; }).filter(([k]) => f.elements[k]));

/**
 * buyer: what to start with · why: what the shop asked to correct · doc: (buyer) → the sheet to look at first
 * save: (buyer) → a promise · drop: a "ไม่รับ" button, (button) → a promise. The dialog closes, then runs the function they
 * resolve to (what changes the page under it); a save that throws, or a drop that resolves to nothing, keeps it open
 * left: (buyer | null) → closed without saving what was typed (null: nothing was) · issues: what the server refused of it, marked from the start
 */
export function openTaxForm({ buyer, email, why, anchor, doc, save, drop, left, issues }) {
  const v = { type: 'person', name: '', taxId: '', branchCode: '00000', email: email || '', ...buyer, address: { ...buyer?.address } };
  let touched = false, saved = false, wired = null;
  modal({
    title: why ? T('แก้ข้อมูลใบกำกับภาษี') : T('ใบกำกับภาษีเต็มรูปแบบ'), sub: why ? T('ร้านแจ้งว่า: {why}', { why }) : T('ร้านเป็นผู้ออกให้ · ราคาเท่าเดิม'), size: 'lg', anchor,
    body: C.raw('<form class="cn-taxform" id="cn-taxform" novalidate></form>'),
    foot: C.raw(`${drop ? C.btn(T('ไม่รับ·tax'), { variant: 'ghost', attrs: 'data-taxdrop' }) : ''}${C.btn(T('ดูตัวอย่าง'), { icon: 'eye', attrs: 'data-taxsee' })}${C.btn(T('บันทึก'), { variant: 'primary', type: 'submit', attrs: 'form="cn-taxform"' })}`),
    onMount: (el, close) => {
      const f = el.querySelector('#cn-taxform'), send = el.querySelector('[form="cn-taxform"]');
      const shut = (next) => { saved = true; close(); next(); };
      const draw = () => {
        wired?.destroy();
        f.innerHTML = formHTML(v);
        bindAddress(f, v.address);
        C.bindSeg(f, (_, type) => { if (v.type === type) return; v.type = type; touched = true; draw(); f.querySelector('[data-seg="buyertype"] [aria-pressed="true"]')?.focus({ preventScroll: true }); });
        wired = C.form(f, {
          checks: { buyer: (x) => (String(x || '').trim().length < 2 ? SAY.too_short : plainText(x)), email: (x) => !validEmail(String(x || '').trim()) && SAY.bad_email, taxId: (x) => (v.type === 'company' || digits(x)) && !validTaxId(digits(x)) && SAY.bad_tax_id,
            branchCode: (x) => v.type === 'company' && !/^\d{5}$/.test(digits(x)) && SAY.bad_branch, ...addressChecks },
          submit: async () => {
            send.disabled = true; send.classList.add('gk-is-busy');
            try { return { next: await save(buyerOf(v)) }; } catch (err) {
              if (quiet(err)) return false;
              const at = refused(f, err.body?.issues);
              if (Object.keys(at).length) return { errors: at };
              toast(errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true });
              return false;
            } finally { send.disabled = false; send.classList.remove('gk-is-busy'); }
          },
          onSuccess: (r) => { if (r?.next) shut(r.next); },
        });
      };
      draw();
      if (issues) wired.setErrors(refused(f, issues));
      f.addEventListener('input', (e) => {
        const k = e.target.name; if (!k) return;
        const at = ADDRESS_KEYS.includes(k) ? v.address : v, key = k === 'buyer' ? 'name' : k;
        if ((at[key] ?? '') !== e.target.value) touched = true;   // the lists tell their value when they are drawn, too
        at[key] = e.target.value;
      });
      el.querySelector('[data-taxsee]').addEventListener('click', (e) => openTaxDoc(doc(buyerOf(v)), { anchor: e.currentTarget }));
      el.querySelector('[data-taxdrop]')?.addEventListener('click', async (e) => { const next = await drop(e.currentTarget); if (next) shut(next); });
    },
    onClose: () => { wired?.destroy(); if (!saved) left?.(touched ? { ...v } : null); },
  });
}

/** the sheet before the shop issues it, from a booking as the pages know it (baht) · b: { ref, lines: [{ model, qty, total }],
    addons: [{ label, total }], off, total, deposit, days, from, to (ISO), online } */
export const draftDoc = (b, shopName, buyer) => {
  const total = satang(b.total);
  return { ref: b.ref, shopName, seller: null, buyer, docNo: null, issuedOn: null, issued: false, file: null, period: { from: b.from, to: b.to, days: b.days },
    ...paperLines([...b.lines.map((l) => ({ kind: 'bike', name: MODELS[l.model]?.name || l.model, qty: l.qty, price: satang(l.total / l.qty), amount: satang(l.total) })),
      ...b.addons.filter((a) => a.total).map((a) => ({ kind: 'addon', name: a.label, qty: 1, price: satang(a.total), amount: satang(a.total) }))], satang(b.off || 0), total),
    paid: { by: b.online ? 'online' : 'shop', on: null }, deposit: satang(b.deposit || 0), total, ...splitVat(total) };
};
