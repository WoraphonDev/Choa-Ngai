/* หลังบ้าน › เคล็ดลับในคู่มือ — the tips shops write for the guide pages (server/admin/guides.js). Waiting ones first,
   oldest first: publish (it shows on the guide page with the shop's name and today's date), or say why not (the shop
   reads the note). A published tip can be taken down again with a note. A tip on the law (licence, helmet, insurance)
   needs a link to an official address; the list shows whether it is one, and the server will not publish it otherwise.
   Every decision goes into the change history, and the shop hears in its bell. */
import * as C from '@gecko-ui-kit/components';
import { toast, confirm } from '@gecko-ui-kit/overlays';
import { adm, when, day, pager, problem, askReason, who } from '../lib.js';
import { linkTo } from '../../shell.js';
import { esc, icon } from '../../../ui.js';
import { SECTIONS } from '../../../data/places.js';
import { LEGAL_SECTIONS, officialUrl } from '../../../data/guides.js';
import { withShopWord } from '../../../data/shop-word.js';

const STATUS = { pending: ['รอตรวจ', 'accent'], published: ['เผยแพร่แล้ว', 'good'], rejected: ['ไม่ผ่าน', ''] };
const LANG = { th: 'ไทย', en: 'อังกฤษ', zh: 'จีน' };
const RULES = 'ผ่านเมื่อเป็นข้อมูลที่นักเดินทางใช้ได้จริงและถูกต้อง ไม่ใช่โฆษณาร้าน ไม่มีราคาหรือเบอร์โทร หัวข้อกฎหมายต้องมีลิงก์หน่วยงานทางการ';
const why = (code) => ({ source_not_official: 'หัวข้อกฎหมายต้องมีลิงก์จากหน่วยงานทางการก่อนเผยแพร่', not_pending: 'มีคนตรวจรายการนี้ไปแล้ว' }[code]);

let filter = 'pending';

const where = (t) => (t.scope === 'city' ? `ทั้ง${t.city}` : t.scope === 'district' ? `ย่าน${t.areaName || t.area}` : t.areaName || t.area);
const guideLink = (t) => linkTo('customer', `area/${t.citySlug}${t.scope === 'city' ? '' : `/${t.area}`}`);

const itemHTML = (t) => {
  const legal = LEGAL_SECTIONS.includes(t.section), official = officialUrl(t.sourceUrl);
  return `<li class="gk-card cn-adm__item cn-tipcheck" data-id="${esc(t.id)}">
  <div class="cn-adm__row"><span><b>${esc(SECTIONS.find((s) => s.id === t.section)?.title.th || t.section)}</b> · ${esc(where(t))}
      <small class="cn-muted">· <a href="${linkTo('customer', `search/${t.shopSlug}`)}" target="_blank" rel="noopener">${esc(t.shop)}</a>${t.author ? ` (${esc(t.author)})` : ''} · ภาษา${LANG[t.language] || t.language} · ส่ง ${when(t.createdAt)}</small></span>
    ${C.tag(...(STATUS[t.status] || [t.status, '']))}</div>
  <p class="cn-prev__text">${esc(t.body)}</p>
  ${t.sourceUrl ? `<p class="cn-adm__row"><a class="cn-prev__ref" href="${esc(t.sourceUrl)}" target="_blank" rel="noopener nofollow">${icon('external')}${esc(t.sourceUrl)}</a>
      ${official ? C.tag('หน่วยงานทางการ', 'good') : C.tag(legal ? 'ไม่ใช่หน่วยงานทางการ: เผยแพร่ไม่ได้' : 'ไม่ใช่หน่วยงานทางการ', legal ? 'bad' : 'warn')}</p>`
    : legal ? `<p class="cn-busy">${icon('alert')}<span>หัวข้อกฎหมายแต่ไม่มีลิงก์แหล่งข้อมูล</span></p>` : ''}
  ${t.reviewNote ? `<p class="cn-adm__note">${icon('chat')}<span><b>ข้อความถึงร้าน</b> ${esc(t.reviewNote)}</span></p>` : ''}
  ${t.reviewedAt ? `<small class="cn-muted">ตรวจโดย ${esc(t.reviewedBy || '—')} · ${day(t.reviewedAt)}</small>` : ''}
  <div class="cn-prev__acts">
    ${t.status === 'published' ? `<a class="gk-btn gk-btn--sm" href="${guideLink(t)}" target="_blank" rel="noopener">${icon('eye')}<span>ดูในคู่มือ</span></a>` : ''}
    ${t.status === 'pending' ? `${C.btn('ไม่ผ่าน', { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-reject' })}${C.btn('เผยแพร่', { size: 'sm', variant: 'primary', icon: 'check', attrs: `data-publish${legal && !official ? ' disabled' : ''}` })}` : ''}
    ${t.status === 'published' ? C.btn('เอาออกจากคู่มือ', { size: 'sm', variant: 'ghost', icon: 'close', attrs: 'data-reject' }) : ''}
  </div>
</li>`;
};

export default {
  head: () => ({ eyebrow: 'หลังบ้าน', title: 'เคล็ดลับในคู่มือ', sub: `เคล็ดลับที่ร้านเขียนเกี่ยวกับจุดหมายของตัวเอง ขึ้นในคู่มือจุดหมายเมื่อทีมงานเผยแพร่ · ${RULES}` }),
  body: (s, app, route) => { filter = route?.query?.get('filter') || filter; return `<div class="cn-prevbar">${C.seg('filter', [['pending', 'รอตรวจ'], ['published', 'เผยแพร่แล้ว'], ['rejected', 'ไม่ผ่าน'], ['all', 'ทั้งหมด']], filter, { size: 'sm' })}</div>
    <p class="cn-busy cn-busy--info" data-state hidden></p><ul class="cn-adm__list" data-list></ul>
    <button type="button" class="gk-btn cn-prevmore" data-more hidden>ดูเพิ่ม</button>`; },
  mount(el) {
    const list = el.querySelector('[data-list]'), state = el.querySelector('[data-state]');
    const say = (t) => { state.hidden = !t; state.innerHTML = t ? `${icon('info')}<span>${t}</span>` : ''; };
    const p = pager({
      more: el.querySelector('[data-more]'),
      fetch: async (offset) => { const r = await adm(`/tips?status=${filter}&offset=${offset}&limit=20`); return { rows: r.tips, total: r.total }; },
      draw: (rows, total) => { list.innerHTML = rows.map(itemHTML).join(''); say(rows.length ? `${total.toLocaleString('th-TH')} รายการ` : filter === 'pending' ? 'ตรวจครบทุกเคล็ดลับแล้ว' : 'ไม่มีรายการในกลุ่มนี้'); },
      onError: () => say('โหลดไม่ได้ ลองใหม่อีกครั้ง'),
    });
    C.bindSeg(el.querySelector('.cn-prevbar'), (k, v) => { filter = v; p.load(true); });
    el.querySelector('[data-more]').addEventListener('click', () => p.load(false));
    list.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-publish], [data-reject]'); if (!b) return;
      const li = b.closest('[data-id]'), t = p.rows.find((x) => x.id === li.dataset.id); if (!t) return;
      let body;
      if (b.matches('[data-publish]')) {
        if (!(await confirm({ title: 'เผยแพร่เคล็ดลับนี้?', body: `ขึ้นในคู่มือ${where(t)}ทันที พร้อมชื่อ${withShopWord(t.shop, ' ')} และวันที่ตรวจวันนี้`, ok: 'เผยแพร่', anchor: b }))) return;
        body = { decision: 'published' };
      } else {
        const note = await askReason({ title: t.status === 'published' ? 'เอาเคล็ดลับนี้ออกจากคู่มือ?' : 'ไม่ผ่านการตรวจ?', ok: t.status === 'published' ? 'เอาออก' : 'ไม่ผ่าน', danger: true,
          label: 'ข้อความถึงร้าน (ร้านเห็นข้อความนี้ และบันทึกในประวัติการแก้ไข)', placeholder: 'เช่น ข้อมูลไม่ตรงกับกฎหมายล่าสุด ช่วยใส่ลิงก์กรมการขนส่งทางบก',
          body: C.raw(`<p class="cn-muted">${RULES}</p>`) });
        if (!note) return;
        body = { decision: 'rejected', note };
      }
      try {
        const r = await adm(`/tips/${t.id}`, { method: 'PUT', body });
        Object.assign(t, { status: r.tip.status, reviewedAt: r.tip.reviewedAt, reviewNote: body.note || null, reviewedBy: who.user?.displayName || who.user?.email || null });
        li.outerHTML = itemHTML(t);
        toast(body.decision === 'published' ? 'เผยแพร่แล้ว ร้านได้รับแจ้งในกระดิ่ง' : 'บันทึกแล้ว ร้านได้รับแจ้งพร้อมข้อความ', { icon: 'check' });
      } catch (err) { toast(why(err?.code) || problem(err), { warn: true }); }
    });
    p.load(true);
  },
};
