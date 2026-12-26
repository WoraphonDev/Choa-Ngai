/* ช่วยเหลือ — the questions travellers and shops ask most: content.faqs (0063), edited in หลังบ้าน › คำถามที่พบบ่อย,
   through /api/faqs; the demo without a server shows DEMO_FAQS (src/data/faqs.js). #/help?q=<code> opens one. */
import * as C from '@gecko-ui-kit/components';
import { icon, contactItems, supportHours } from '../../../ui.js';
import { store } from '../../../store.js';
import { T, pageLang } from '../../../i18n.js';
import { helpHead } from '../../../seo-titles.js';
import { REMOTE, api } from '../../../remote.js';
import { SETTINGS } from '../../../config.js';
import { DEMO_FAQS, faqGroups, faqText, answerHtml } from '../../../data/faqs.js';
import { nameOf } from '../../../data/choices.js';
import { linkTo } from '../../shell.js';

export default {
  /* the title and h1 the server sent for /th/help and /en/help (server/seo.js), in the page's language */
  meta: () => ({ title: helpHead(pageLang()).title }),
  head: () => ({ title: helpHead(pageLang()).h1, sub: helpHead(pageLang()).lead }),
  body: () => `<div class="cn-help">
    <div class="cn-help__main" data-faqs><p class="cn-loading">${T('กำลังโหลด…')}</p></div>
    <aside class="gk-card cn-help__side"><b>${T('ยังหาคำตอบไม่เจอ?')}</b><p class="cn-muted">${supportHours() ? `${supportHours()} · ${T('ภาษาไทยและอังกฤษ')}` : T('ทีมงานตอบภาษาไทยและอังกฤษ')}</p>
      <ul class="cn-plain">${contactItems({ links: false })}</ul>
      <a class="gk-btn gk-btn--primary gk-btn--block" href="#/trips">${T('ดูการจองของฉัน')}</a>
      <a class="gk-btn gk-btn--ghost gk-btn--block" href="/guide/index.html" target="_blank" rel="noopener">${icon('book')}${T('คู่มือการเช่าทีละขั้น (ภาษาไทย)')}</a>
      <a class="gk-btn gk-btn--ghost gk-btn--block" href="#/help/credits">${T('เครดิตรูปภาพ')}</a></aside>
  </div>`,
  mount(el, s, app, route) {
    let all = [], gone = false;
    const L = pageLang();
    (async () => {
      const rows = REMOTE ? await api('/faqs').then((r) => r.faqs, () => DEMO_FAQS) : DEMO_FAQS;
      const host = el.querySelector('[data-faqs]');
      if (gone || !host) return;
      const groups = faqGroups(rows, { payments: store.payments() });
      if (!groups.length) { host.innerHTML = C.empty('help', T('ยังไม่มีคำถามที่พบบ่อย'), T('ติดต่อทีมงานได้ตามช่องทางด้านข้าง')); return; }
      host.innerHTML = groups.map(({ group }, i) => `<section><h2 class="cn-h3">${C.esc(nameOf(group, L))}</h2><div data-faq="${i}"></div></section>`).join('');
      all = groups.map(({ items }, i) => C.accordion(host.querySelector(`[data-faq="${i}"]`), {
        items: items.map((f) => ({ id: `q-${f.code}`, title: faqText(f, L, 'question'), body: answerHtml(faqText(f, L, 'answer'), linkTo, SETTINGS, L) })), look: 'cards' }));
      /* #/help?q=<code> (the footer's links): that question arrives open, in view */
      const q = route?.query?.get('q');
      const at = q && groups.findIndex(({ items }) => items.some((f) => f.code === q));
      if (at >= 0 && all[at]?.open(`q-${q}`)) setTimeout(() => [...host.querySelectorAll('.gk-acc__item')].find((x) => x.dataset.id === `q-${q}`)?.scrollIntoView({ block: 'center' }), 60);
    })();
    return () => { gone = true; all.forEach((a) => a?.destroy?.()); };
  },
};
