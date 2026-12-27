/* หลังบ้าน › เทียบยอด (server/admin/books.js): the provider's books against ours, day by day, what does not match, and what about money the team was told of. It only shows. */
import * as C from '@gecko-ui-kit/components';
import { adm, day, problem, satang, when } from '../lib.js';
import { refLink, warn } from '../money-acts.js';
import { MONEY_ALERT, MONEY_WHAT } from '../../../data/money-words.js';
import { esc } from '../../../ui.js';

const KIND = { not_here: 'ผู้ให้บริการมี เราไม่มี', not_there: 'เรามี ผู้ให้บริการไม่มี', amount: 'ยอดไม่ตรงกัน', state: 'ผู้ให้บริการคืนไปแล้ว เราคิดว่าไม่สำเร็จ', unread: 'มีรายการที่อ่านไม่ออก', new_type: 'รายการชนิดใหม่ที่ไม่รู้จัก' };
const TYPE = { PAYMENT: 'เงินเข้า', REFUND: 'การคืน', VOID: 'การคืน', CHARGEBACK: 'การโต้แย้ง' };
const of = (x) => `${x.n.toLocaleString('th-TH')} รายการ · ${satang(x.amount)}`;
const before = (d) => new Date(new Date(`${d}T12:00:00+07:00`).getTime() - 864e5);
const same = (r) => ['payments', 'refunds'].every((k) => r.theirs[k].n === r.ours[k].n && Number(r.theirs[k].amount) === Number(r.ours[k].amount));
const runHTML = (r) => {
  const done = r.status === 'done', ok = done && !r.unread && same(r);
  return `<li class="gk-card cn-adm__item"><div class="cn-adm__row"><b>ยอดของวันที่ ${day(before(r.day))}</b>${C.tag(!done ? 'กำลังเทียบ' : ok ? 'ตรงกัน' : r.unread ? 'อ่านไม่ครบ' : 'ยอดต่างกัน', !done ? '' : ok ? 'good' : 'warn')}</div>
    <dl class="cn-mny__two"><div></div><div><dt>ผู้ให้บริการ</dt></div><div><dt>ของเรา</dt></div>${[['เงินเข้า', 'payments'], ['คืนเงิน', 'refunds']].map(([label, k]) => `<div><dt>${label}</dt></div><div><dd>${of(r.theirs[k])}</dd></div><div><dd>${of(r.ours[k])}</dd></div>`).join('')}</dl>
    <small class="cn-muted">ค่าธรรมเนียม ${satang(Number(r.theirs.fees) + Number(r.theirs.vat))}${r.theirs.disputes.n ? ` · ลูกค้าโต้แย้ง ${of(r.theirs.disputes)}` : ''} · ${done ? `เทียบเสร็จ ${when(r.finishedAt)}` : r.error ? 'ผู้ให้บริการยังไม่ตอบ ระบบลองใหม่เอง' : `เริ่ม ${when(r.startedAt)}`}</small></li>`;
};
const diffHTML = (x) => `<li class="gk-card cn-adm__item"><div class="cn-adm__row"><span><b>${esc(KIND[x.kind] ?? 'ไม่ตรงกัน')}</b> ${x.type ? C.tag(TYPE[x.type] ?? 'รายการอื่น') : ''}<br>${x.ref ? `${refLink(x.ref)}` : ''}</span><small class="cn-muted">พบ ${when(x.since)}</small></div>
    ${x.kind === 'unread' ? '<p class="cn-muted">รอบถัดไปที่อ่านครบจะสรุปอีกครั้ง</p>' : `<p>ของเรา <b>${x.ours == null ? 'ไม่มี' : satang(x.ours)}</b> · ผู้ให้บริการ <b>${x.theirs == null ? 'ไม่มี' : satang(x.theirs)}</b></p><small class="cn-muted">เลขที่ผู้ให้บริการ <span class="cn-mono">${esc(x.about)}</span></small>`}</li>`;
const alertHTML = (a) => `<li><b>${esc(MONEY_WHAT[a.what]?.[0] ?? MONEY_ALERT[a.kind]?.[0][0] ?? 'เรื่องเงิน')}</b>${a.kind === 'false_message' ? ` ${a.times.toLocaleString('th-TH')} ครั้ง` : a.kind === 'back' ? ` หยุดไป ${a.times.toLocaleString('th-TH')} นาที` : ''}
    <small>${[a.ref && refLink(a.ref), a.amount != null && satang(a.amount), when(a.at), a.sentAt ? '' : 'รอส่งรวมฉบับ'].filter(Boolean).join(' · ')}</small></li>`;

export default {
  head: () => ({ eyebrow: 'การเงิน', title: 'เทียบยอด', sub: 'เทียบกับผู้ให้บริการทุกวันตั้งแต่ตี 4 และเรื่องเงินที่ระบบแจ้งทีมงาน' }),
  body: () => '<div class="cn-drafts" data-books><p class="cn-loading">กำลังโหลด…</p></div>',
  mount(el) {
    const out = el.querySelector('[data-books]'); let open = true, all = false, had = null;
    const load = async (quiet = false, again = null) => {
      let b, a; try { [b, a] = again ?? await Promise.all([adm('/money/books'), adm('/money/alerts')]); } catch (e) { if (open && !quiet) out.innerHTML = C.empty('alert', 'โหลดไม่สำเร็จ', esc(problem(e)), C.btn('ลองอีกครั้ง', { attrs: 'data-again' })); return; }
      if (!open) return; had = [b, a];
      out.innerHTML = `<section><h2 class="cn-h3">เรื่องที่ไม่ตรง</h2>${b.diffs.length ? `${warn('ระบบไม่แก้เงินหรือการจองเอง ตรวจกับผู้ให้บริการด้วยเลขของรายการ')}<ul class="cn-adm__list">${b.diffs.map(diffHTML).join('')}</ul>${b.more ? `<p class="cn-muted">ยังมีอีก ${b.more} เรื่อง</p>` : ''}` : C.empty('check', b.runs.length ? 'ไม่มีเรื่องที่ไม่ตรง' : 'ยังไม่เคยเทียบยอด', b.runs.length ? '' : 'เริ่มเมื่อเปิดรับเงินผ่านผู้ให้บริการ')}</section>
        ${b.runs.length ? `<section><h2 class="cn-h3">14 วันล่าสุด</h2><ul class="cn-adm__list cn-mny__runs">${b.runs.map(runHTML).join('')}</ul></section>` : ''}
        <section class="gk-card cn-adm__recent"><h2 class="cn-h3">เรื่องที่แจ้งทีมงาน</h2>${a.alerts.length ? `<ul class="cn-adm__log">${a.alerts.slice(0, all ? undefined : 10).map(alertHTML).join('')}</ul>${!all && a.alerts.length > 10 ? C.btn(`ดูเพิ่มอีก ${a.alerts.length - 10} เรื่อง`, { size: 'sm', attrs: 'data-all' }) : ''}` : '<p class="cn-muted">ยังไม่มี</p>'}</section>`;
    };
    out.addEventListener('click', (e) => { if (e.target.closest('[data-again]')) load(); if (e.target.closest('[data-all]')) { all = true; load(true, had); } });
    load(); const timer = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, 60_000);
    return () => { open = false; clearInterval(timer); };
  },
};
