/* Codex: prepare, independently approve, and send booking refunds or shop transfers. */
import { adm, askReason } from '../lib.js';
import { esc } from '../../../ui.js';

const baht = new Intl.NumberFormat('th-TH',{style:'currency',currency:'THB'});
const labels = { refund:'คืนเงินลูกค้า',transfer:'โอนให้ร้าน' };
const state = { succeeded:'สำเร็จ', pending:'รอผลจาก Stripe',failed:'ไม่สำเร็จที่ Stripe' };
const errors = {
  independent_approval_required:'ต้องอนุมัติด้วยบัญชี admin คนละบัญชีกับผู้สร้าง',
  booking_money_disabled:'ยังไม่เปิดส่งรายการไป Stripe',
  booking_money_reconcile:'หมดช่วงลองส่งซ้ำ กรุณาตรวจสอบสถานะที่ Stripe',
  booking_money_lookup_disabled:'ยังไม่ได้ตั้งค่าคีย์สำหรับตรวจรายการใน Stripe',
  booking_money_lookup_mismatch:'รายการ Stripe ไม่ตรงกับข้อมูลการส่งที่บันทึกไว้',
  booking_money_empty:'รายการนี้ไม่มียอดที่ต้องส่ง',
  stripe_money_unconfirmed:'ยังยืนยันผลไม่ได้ ให้ตรวจสถานะหรือลองรายการเดิมอีกครั้ง',
};
const button = (action, id, label, providerId) => `<button type="button" class="gk-btn" data-money="${action}" data-id="${esc(id)}" ${providerId ? `data-provider="${esc(providerId)}"` : ''}>${label}</button>`;
function rowAction(row, actor) {
  if (!row.id) return button('create',row.bookingId,'สร้างรายการ');
  if (!row.approvedBy) return row.createdBy === actor ? 'รอ admin อีกคนอนุมัติ' : button('approve',row.id,'อนุมัติ');
  if (row.providerStatus && row.providerStatus !== 'pending') return state[row.providerStatus];
  if (row.firstSentAt && !row.providerId && !row.withinRetryWindow) return 'หมดช่วงลองส่ง · รอกระทบยอด';
  if (row.approvedBy !== actor) return 'รอผู้อนุมัติส่งรายการ';
  if (row.providerId) return state[row.providerStatus] || 'รอตรวจผล';
  return button('send',row.id,row.firstSentAt ? 'ลองส่งรายการเดิม' : 'ส่งไป Stripe');
}

export default {
  head: () => ({title:'คืนเงินและโอนให้ร้าน'}),
  body: () => `<section class="gk-card cn-setup__card">
    <p>รายการจองที่จ่ายออนไลน์และยกเลิก คืนรถ หรือไม่มารับรถแล้ว · ไม่มารับรถโอนให้ร้านหักค่าคอมมิชชันเหมือนคืนรถ</p>
    <label class="gk-field">กรองรายการ <select class="gk-input" data-money-filter>
      <option value="all">ทั้งหมด</option><option value="reconcile">รอกระทบยอดหรือพบยอดกลับรายการ</option><option value="no_show">ไม่มารับรถ</option>
    </select></label>
    <p data-money-status role="status"></p><div data-money-list></div>
    <button type="button" class="gk-btn" data-prev hidden>ก่อนหน้า</button>
    <button type="button" class="gk-btn" data-next hidden>ถัดไป</button>
  </section>`,
  mount(el) {
    const list = el.querySelector('[data-money-list]'), status = el.querySelector('[data-money-status]');
    const filter = el.querySelector('[data-money-filter]');
    const prev = el.querySelector('[data-prev]'), next = el.querySelector('[data-next]');
    let offset = 0, sequence = 0;
    const load = async () => {
      const request = ++sequence;
      list.textContent = 'กำลังโหลด…';
      prev.hidden = next.hidden = true;
      try {
        const { rows, actor, hasMore } = await adm(`/booking-money?offset=${offset}&filter=${filter.value}`);
        if (request !== sequence) return;
        list.innerHTML = rows.length ? `<div class="gk-table-wrap"><table class="gk-table">
          <thead><tr><th>เลขจอง</th><th>ร้าน</th><th>รายการ</th><th>ยอดรับ</th><th>ยอดที่อนุมัติ</th><th>ดำเนินการ</th><th>กระทบยอด</th></tr></thead>
          <tbody>${rows.map(row => `<tr><td>${esc(row.refNo)}</td><td>${esc(row.nameTh)}</td>
          <td> ${labels[row.kind || (row.status === 'cancelled' ? 'refund' : 'transfer')]}${row.status === 'no_show' ? ' · ไม่มารับรถ' : ''}</td><td>${baht.format(row.amount/100)}</td>
          <td>${row.id ? baht.format(row.operationAmount/100) : '—'}</td><td>${rowAction(row,actor)}</td>
          <td>${row.providerId ? `<div>${esc(row.providerId)}</div>` : ''}
          ${row.reversedAmount > 0 ? `<div>กลับรายการ ${baht.format(row.reversedAmount/100)}</div>` : ''}
          ${row.reconciledAt ? `<div>ตรวจแล้ว ${esc(new Date(row.reconciledAt).toLocaleString('th-TH-u-ca-gregory',{timeZone:'Asia/Bangkok'}))}</div>` : ''}
          ${row.firstSentAt ? button('reconcile',row.id,'ตรวจรายการใน Stripe',row.providerId) : ''}</td></tr>`).join('')}</tbody></table></div>`
          : 'ยังไม่มีรายการ';
        prev.hidden = offset === 0; next.hidden = !hasMore;
      } catch { if (request === sequence) list.textContent = 'โหลดรายการไม่สำเร็จ'; }
    };
    list.addEventListener('click',async (event) => {
      const target = event.target.closest('[data-money]');
      if (!target) return;
      const { money: action, id } = target.dataset;
      const reason = action === 'create' ? await askReason({title:'สร้างรายการการเงิน',ok:'สร้างรายการ'}) : null;
      if (action === 'create' && !reason) return;
      const providerId = action === 'reconcile' ? target.dataset.provider || await askReason({
        title:'ตรวจรายการที่ Stripe',label:'เลขรายการจาก Stripe',placeholder:'re_… หรือ tr_…',ok:'ตรวจรายการ',min:4,max:100,
      }) : null;
      if (action === 'reconcile' && !providerId) return;
      target.disabled = true;
      try {
        const result = await adm(`/booking-money/${id}${action === 'create' ? '' : '/' + action}`,{
          method:'POST', ...(reason ? {body:{reason}} : providerId ? {body:{providerId}} : {}),
        });
        status.textContent = action === 'reconcile' ? 'บันทึกผลกระทบยอดแล้ว' : action === 'send' ? (state[result.status] || 'รอตรวจผล') : action === 'approve' ? 'อนุมัติแล้ว' : 'สร้างรายการแล้ว';
        await load();
      } catch (error) {
        status.textContent = errors[error.code] || 'ทำรายการไม่สำเร็จ';
        if (action === 'send') await load();
        target.disabled = false;
      }
    });
    filter.addEventListener('change', () => { offset = 0; load(); });
    prev.addEventListener('click', () => { offset -= 50; load(); });
    next.addEventListener('click', () => { offset += 50; load(); });
    load();
    return () => { sequence++; };
  },
};
