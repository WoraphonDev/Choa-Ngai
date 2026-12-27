/* The bank account for a refund that the team transfers itself (server/routes/payout.js, KickRent spec 3.15): the box on the booking's page, and the form
   over it. The page has the last 4 of the account and no more; what is typed is sent once and kept nowhere here. The server asks them to confirm it is
   them first (src/reauth.js opens the box by itself). */
import * as C from '@gecko-ui-kit/components';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { choiceOf, choicesOf } from '../../data/choices.js';
import { countriesIn } from '../../data/countries.js';
import { errorText } from '../../error-words.js';
import { LANG, T } from '../../i18n.js';
import { api, quiet } from '../../remote.js';
import { bahtExact, dShort, dTime, esc, icon } from '../../ui.js';
import { handTime } from './pay-state.js';

const bankOf = (a) => { const b = a.bankCode && choiceOf('bank', a.bankCode); return b ? (LANG === 'en' ? b.nameEn : b.nameTh) : a.bank; };
const ending = (a) => T('{bank} ลงท้าย {last4}', { bank: esc(bankOf(a)), last4: `<b class="cn-mono">${esc(a.last4)}</b>` });
/** p: booking.payout in baht (remote.js), null when nothing is transferred by the team → HTML */
export const payoutBox = (p) => {
  if (!p) return '';
  const done = p.done.map((d) => `<p data-payoutdone>${icon('check')} ${T('โอนเงินคืน {amount} แล้วเมื่อ {date}', { amount: `<b>${bahtExact(d.amount)}</b>`, date: dShort(d.at) })} · ${ending(d)}</p>`).join('');
  if (p.state === 'done') return `<section class="gk-card cn-payout" data-payout="done"><h2 class="cn-h3">${T('โอนเงินคืนให้คุณแล้ว')}</h2>${done}</section>`;
  const ask = p.state === 'account', a = p.account, locked = !ask && p.lockedUntil && new Date(p.lockedUntil) > new Date();   // the team has the number open and is transferring
  return `<section class="gk-card cn-payout" data-payout="${p.state}">
    <h2 class="cn-h3">${ask ? T('ใส่บัญชีรับเงินคืน {amount}', { amount: bahtExact(p.amount) }) : T('ทีมงานจะโอนเงินคืน {amount}', { amount: bahtExact(p.amount) })}</h2>
    ${ask && p.refused ? `<p class="cn-warnline" data-payoutrefused="${p.refused}">${icon('alert')}<span>${T('ใช้บัญชีที่ใส่ไว้ไม่ได้ ขอบัญชีใหม่')}${p.refused === 'name' ? ` · ${T('ชื่อบัญชีไม่ตรงกับชื่อผู้จอง')}` : p.refused === 'not_theirs' ? ` · ${T('มีคนแจ้งว่าคุณไม่ได้ใส่บัญชีนี้เอง ออกจากระบบอุปกรณ์อื่นและ{link}ก่อน', { link: `<a href="#/account/security">${T('ตรวจความปลอดภัยของบัญชีคุณ')}</a>` })}` : ''}</span></p>`
    : ask && p.failed ? `<p class="cn-warnline">${icon('alert')}<span>${T('โอนเข้าบัญชีเดิมไม่สำเร็จ ตรวจรายละเอียดแล้วใส่อีกครั้ง หรือใส่บัญชีอื่น')}</span></p>` : ''}
    ${ask ? `<p>${T('ทีมงานจะโอนเข้าบัญชีธนาคารของคุณ ชื่อบัญชีต้องตรงกับชื่อผู้จอง')}</p>` : `<p>${ending(a)} · ${esc(a.name)}</p><p>${locked ? T('ทีมงานกำลังโอนเข้าบัญชีนี้ เปลี่ยนบัญชีได้หลัง {time} น. (เวลาไทย)', { time: dTime(p.lockedUntil) }) : p.state === 'transfer' ? T('ตรวจบัญชีแล้ว กำลังโอน') : T('ทีมงานกำลังตรวจบัญชี')}</p>`}
    ${handTime()}
    ${locked ? '' : C.btn(ask ? T('ใส่บัญชี') : T('เปลี่ยนบัญชี'), { variant: ask ? 'primary' : '', icon: ask ? 'plus' : 'edit', attrs: 'data-act="payout"' })}
    ${ask || locked ? '' : `<p class="cn-muted cn-small">${T('เปลี่ยนบัญชีแล้ว ทีมงานต้องตรวจใหม่อย่างน้อย 24 ชั่วโมง')}</p>`}
    ${done}</section>`;
};

const SAY = { too_short: T('กรอกช่องนี้ให้ครบ'), bad_account: T('เลขบัญชีไม่ถูกต้อง'), bad_iban: T('เลข IBAN ไม่ถูกต้อง ตรวจอีกครั้ง'), bad_swift: T('รหัส SWIFT มี 8 หรือ 11 ตัว'), bad_country: T('เลือกประเทศ'),
  name_mismatch: T('ชื่อบัญชีต้องตรงกับชื่อผู้จอง'), accept: T('ติ๊กเพื่อยอมรับก่อนบันทึก') };
const text = (name, value, more = '') => C.input({ value: value || '', a: `name="${name}" autocomplete="off" required ${more}` });
const formHTML = (v, team) => `
  ${C.seg('payoutkind', [['thai', T('บัญชีธนาคารไทย')], ['foreign', T('บัญชีต่างประเทศ')]], v.kind, { size: 'sm' })}
  <div class="cn-biz__grid">
    ${C.field(T('ชื่อบัญชี'), text('name', v.name, 'maxlength="100"'), T('ตรงกับชื่อผู้จอง'))}
    ${v.kind === 'thai' ? `${C.field(T('ธนาคาร'), C.select([['', T('เลือกธนาคาร')], ...choicesOf('bank').map((b) => [b.code, LANG === 'en' ? b.nameEn : b.nameTh])], v.bank, 'name="bank" required'))}
    ${C.field(T('เลขบัญชี'), text('number', v.number, 'inputmode="numeric" maxlength="24"'))}`
    : `${C.field(T('ชื่อธนาคาร'), text('bankName', v.bankName, 'maxlength="100"'))}
    ${C.field(T('ประเทศของธนาคาร'), C.select([['', T('เลือกประเทศ')], ...countriesIn(LANG)], v.country, 'name="country" required'))}
    ${C.field('SWIFT / BIC', text('swift', v.swift, 'maxlength="14" autocapitalize="characters"'))}
    ${C.field(T('เลขบัญชีหรือ IBAN'), text('number', v.number, 'maxlength="50" autocapitalize="characters"'))}
    ${C.field(T('ที่อยู่ของเจ้าของบัญชี'), text('address', v.address, 'maxlength="300"'), T('ธนาคารต่างประเทศต้องใช้'))}`}
  </div>
  <label class="cn-agree"><input type="checkbox" name="accept" ${v.accept ? 'checked' : ''}><span>${team?.accept ?? T('ฉันยอมรับการคืนเงินเข้าบัญชีนี้แทนช่องทางที่จ่าย')}</span></label>
  ${team ? C.field(team.why, text('reason', v.reason, 'maxlength="300"')) : ''}
  <p class="cn-err" data-accepterr role="alert" hidden></p>`;
const tight = (s) => String(s ?? '').replace(/[\s.-]/g, '');
/** what is sent */
export const accountOf = (v) => (v.kind === 'thai' ? { kind: 'thai', name: v.name.trim(), bank: v.bank, number: tight(v.number), accept: v.accept }
  : { kind: 'foreign', name: v.name.trim(), bank: v.bankName.trim(), country: v.country, swift: tight(v.swift).toUpperCase(), number: tight(v.number).toUpperCase(), address: v.address.trim(), accept: v.accept });

/** b: the booking · saved(): the page is read and drawn again · team: given by our team for one who closed their account here (admin/hand-transfers.js): { to, why, accept } */
export function openPayout(b, anchor, saved, team = null) {
  const v = { kind: b.payout?.account?.kind ?? 'thai', name: `${b.guest?.first ?? ''} ${b.guest?.last ?? ''}`.trim(), bank: '', bankName: '', country: '', swift: '', number: '', address: '', accept: false, reason: '' }; let wired = null;
  modal({
    title: b.payout?.account ? T('เปลี่ยนบัญชีรับเงินคืน') : T('บัญชีรับเงินคืน'), sub: T('ทีมงานจะโอนเงินคืน {amount}', { amount: bahtExact(b.payout.amount) }), anchor,
    body: C.raw('<form class="cn-taxform" id="cn-payoutform" novalidate></form>'),
    foot: C.raw(`${C.btn(T('ปิด'), { attrs: 'data-close' })}${C.btn(T('บันทึกบัญชี'), { variant: 'primary', type: 'submit', attrs: 'form="cn-payoutform"' })}`),
    onMount: (el, close) => {
      const f = el.querySelector('#cn-payoutform'), send = el.querySelector('[form="cn-payoutform"]');
      const need = (min = 1) => (x) => String(x || '').trim().length < min && SAY.too_short;
      const accepted = () => { const e = f.querySelector('[data-accepterr]'); e.hidden = v.accept; e.textContent = v.accept ? '' : SAY.accept; return v.accept; };
      const draw = () => {
        wired?.destroy(); f.innerHTML = formHTML(v, team);
        C.bindSeg(f, (_, kind) => { if (v.kind === kind) return; v.kind = kind; v.number = ''; draw(); f.querySelector('[data-seg="payoutkind"] [aria-pressed="true"]')?.focus({ preventScroll: true }); });
        wired = C.form(f, {
          /* only of the fields there are: a check of one that is not would stop the form with nothing to see */
          checks: { name: need(2), ...(team && { reason: need(5) }), ...(v.kind === 'thai' ? { bank: need() } : { bankName: need(2), country: (x) => !x && SAY.bad_country, address: need(5), swift: (x) => !/^[A-Za-z]{6}[A-Za-z0-9]{2}([A-Za-z0-9]{3})?$/.test(tight(x)) && SAY.bad_swift }),
            number: (x) => !(v.kind === 'thai' ? /^\d{10,15}$/ : /^[A-Za-z0-9]{4,34}$/).test(tight(x)) && SAY.bad_account },
          submit: async () => {
            if (!accepted()) return false;
            send.disabled = true; send.classList.add('gk-is-busy');
            try { await api(team?.to ?? `/bookings/${encodeURIComponent(b.id)}/payout-account`, { method: 'POST', body: { ...accountOf(v), ...(team && { reason: v.reason.trim() }) } }); return true; } catch (err) {
              if (quiet(err)) return false;
              if (err.code === 'name_mismatch') return { errors: { name: SAY.name_mismatch } };
              if (err.code === 'account_in_use') { close(); toast(errorText(err), { warn: true }); await saved(); return false; }   // opened while they typed: the page says until when
              const at = Object.fromEntries((err.body?.issues || []).map((i) => [i.path === 'bank' && v.kind === 'foreign' ? 'bankName' : i.path, SAY[i.message] || T('ตรวจช่องนี้อีกครั้ง')]).filter(([k]) => f.elements[k]));
              if (Object.keys(at).length) return { errors: at };
              toast(errorText(err) || T('บันทึกไม่สำเร็จ ลองอีกครั้ง'), { warn: true }); return false;
            } finally { send.disabled = false; send.classList.remove('gk-is-busy'); }
          },
          onSuccess: async (r) => { if (!r) return; close(); toast(team ? 'บันทึกบัญชีแล้ว' : T('บันทึกบัญชีแล้ว เราส่งอีเมลยืนยันให้คุณ'), { icon: 'check' }); await saved(); },
        });
      };
      draw();
      f.addEventListener('input', (e) => { const k = e.target.name; if (k === 'accept') { v.accept = e.target.checked; accepted(); } else if (k in v) v[k] = e.target.value; });
    },
    onClose: () => wired?.destroy(),
  });
}
