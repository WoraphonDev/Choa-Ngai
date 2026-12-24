/* ใบกำกับภาษีจากลิงก์ในอีเมล (#/tax-invoice/<code>): whoever has the link reads and prints it, the buyer's accountant may
   have no account. The code goes to the server in the request's body, never in an address it would log. */
import * as C from '@gecko-ui-kit/components';
import { icon, esc } from '../../../ui.js';
import { T } from '../../../i18n.js';
import { store } from '../../../store.js';
import { api } from '../../../remote.js';
import { pdfView } from '../../../pdf-view.js';
import { printTaxDoc, taxDocHTML } from '../../../tax-doc.js';

const gone = () => C.empty('file', T('เปิดเอกสารนี้ไม่ได้'), T('ลิงก์อาจไม่ครบ เปิดจากปุ่มในอีเมลอีกครั้ง หรือดูในหน้าการจอง'));

export default {
  head: () => ({ title: T('ใบกำกับภาษีเต็มรูปแบบ') }),
  body: () => (store.remote ? `<div class="cn-taxpage" data-taxpage aria-live="polite"><p class="cn-loading">${T('กำลังโหลด…')}</p></div>` : gone()),
  mount(el, sub, app, route) {
    const box = el.querySelector('[data-taxpage]'); if (!box) return;
    const body = { token: route.params.token };
    let left = false, url = null;
    (async () => {
      const { doc: d } = await api('/tax-invoice/open', { method: 'POST', body });
      if (left) return;
      const acts = (inner) => `<div class="cn-taxpage__acts"><p><b>${esc(d.docNo)}</b><small>${esc(d.seller?.name || d.shopName)}</small></p>${inner}</div>`;
      if (!d.file) {
        box.innerHTML = acts(C.btn(T('พิมพ์ / บันทึก PDF'), { icon: 'printer', variant: 'primary', attrs: 'data-print' })) + taxDocHTML(d);
        box.querySelector('[data-print]').addEventListener('click', () => printTaxDoc(d));
        return;
      }
      const r = await fetch('/api/tax-invoice/file', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error('file');
      const blob = await r.blob(); if (left) return;
      url = URL.createObjectURL(blob);
      box.innerHTML = `${acts(`<a class="gk-btn gk-btn--primary" href="${url}" download="${esc(d.file.name)}">${icon('download')}<span>${T('ดาวน์โหลด PDF')}</span></a>`)}
        ${pdfView(url, d.file.name)}`;
    })().catch((err) => { if (!left) box.innerHTML = ['unknown_link', 'invalid'].includes(err.code) ? gone() : `<p class="cn-busy">${T('โหลดไม่ได้ ลองใหม่อีกครั้ง')}</p>`; });
    return () => { left = true; if (url) URL.revokeObjectURL(url); };
  },
};
