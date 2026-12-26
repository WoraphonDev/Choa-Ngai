/* สิทธิพิเศษจากผู้สนับสนุน — every sponsor's offer and coupon on one page: the main sponsors as banners in their
   brand colour, everyone else as coupons, chips to show one kind of offer. #/sponsors/<id> opens on that sponsor.
   Below: a strip for brands that want to advertise; the demo (no server) folds its made-up ads' numbers inside it, the
   real ones are in หลังบ้าน › ผู้สนับสนุน. The brands come from the back office (ads.sponsors, 0063), so every text is escaped. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { modal, toast } from '@gecko-ui-kit/overlays';
import { SPONSORS, ADS, logo, sponsorOf, sponsorCats } from '../../../data/sponsors.js';
import { api, REMOTE } from '../../../remote.js';
import { errorText } from '../../../error-words.js';
import { cityOf } from '../../../data/catalog.js';
import { store } from '../../../store.js';
import { icon, BRAND } from '../../../ui.js';
import { T, LANG } from '../../../i18n.js';

const esc = C.esc;
/* the code to copy, and the brand's own page when it has one (rel=sponsored) */
const take = (s) => `${s.code ? C.copyField(s.code, { label: T('คัดลอกโค้ด {code}', { code: s.code }), mono: true }) : ''}${s.url ? `<a class="gk-btn gk-btn--sm" href="${esc(s.url)}" target="_blank" rel="noopener sponsored" data-sp-go>${esc(s.cta)}${icon('arrowR')}</a>` : ''}`;

/* ขอเรทการ์ดโฆษณา: who asks and how to reach them, sent to the team (server/routes/ad-requests.js). "Sent" is said only once the server has it */
function askRateCard(anchor) {
  if (!REMOTE) { toast(T('เดโม: ส่งคำขอได้เมื่อเชื่อมต่อระบบ'), { warn: true }); return; }
  const me = store.me()?.user, input = (name, max, more = '', value = '', type = 'text') => C.input({ type, value, a: `name="${name}" maxlength="${max}" ${more}` });
  modal({ title: T('ขอเรทการ์ดโฆษณา'), sub: T('ทีมโฆษณาจะติดต่อกลับภายใน 1 วันทำการ'), anchor,
    body: C.raw(`<form class="cn-form" novalidate>
      ${C.field(T('แบรนด์หรือบริษัท'), input('brand', 120, 'required autocomplete="organization"'))}
      ${C.field(T('ชื่อผู้ติดต่อ'), input('name', 100, 'required autocomplete="name"', [me?.firstName, me?.lastName].filter(Boolean).join(' ')))}
      ${C.field(T('อีเมล'), input('email', 254, 'required autocomplete="email"', me?.email || '', 'email'))}
      ${C.field(T('โทรศัพท์ (ไม่บังคับ)'), input('phone', 30, 'autocomplete="tel" inputmode="tel"', me?.phone || '', 'tel'))}
      ${C.field(T('อยากลงโฆษณาแบบไหน (ไม่บังคับ)'), '<textarea class="gk-input" name="message" rows="3" maxlength="1000"></textarea>')}
      <p class="cn-bad" data-err role="alert" hidden></p></form>`),
    foot: C.raw(C.btn(T('ส่งคำขอ'), { variant: 'primary', icon: 'mail', attrs: 'data-send' })),
    onMount: (root, close) => {
      const f = root.querySelector('form'), go = root.querySelector('[data-send]'), err = root.querySelector('[data-err]');
      const say = (text, at) => { err.textContent = text; err.hidden = !text; if (at) { M.shake(f.elements[at].closest('.gk-field') || f.elements[at]); f.elements[at].focus(); } };
      const send = async () => {
        if (go.disabled) return;
        const v = Object.fromEntries(['brand', 'name', 'email', 'phone', 'message'].map((k) => [k, f.elements[k].value.trim()]));
        if (!v.brand) return say(T('ใส่ชื่อแบรนด์หรือบริษัท'), 'brand');
        if (!v.name) return say(T('ใส่ชื่อผู้ติดต่อ'), 'name');
        if (!/^\S+@\S+\.\S+$/.test(v.email)) return say(T('ใส่อีเมลให้ถูกต้อง เช่น name@example.com'), 'email');
        if (v.phone && !/^\+?[\d\s().-]+$/.test(v.phone)) return say(T('ใส่เบอร์โทรเป็นตัวเลข'), 'phone');
        say(''); go.disabled = true; go.classList.add('gk-is-busy');
        try {
          const r = await api('/ad-requests', { method: 'POST', body: v });
          close(); toast(r.already ? T('ได้รับคำขอของคุณไปแล้ว ทีมโฆษณาจะติดต่อกลับภายใน 1 วันทำการ') : T('ส่งคำขอแล้ว ทีมโฆษณาจะติดต่อกลับภายใน 1 วันทำการ'), { icon: 'check' });
        } catch (e) {
          go.disabled = false; go.classList.remove('gk-is-busy');
          say(e?.code === 'invalid' ? T('ตรวจข้อมูลที่กรอกแล้วส่งอีกครั้ง') : errorText(e) || T('ส่งคำขอไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง'));
        }
      };
      go.addEventListener('click', send);
      f.addEventListener('submit', (e) => { e.preventDefault(); send(); });
    } });
}

const PLACE = { feed: T('ผลการค้นหา'), detail: T('หน้าร้าน'), saved: T('ร้านที่บันทึก') };

/** One sponsor's offer as a coupon: the brand and offer on the left, the code on a torn-off stub on the right
    (under it when narrow). This page, and the pop-up a sponsor link opens anywhere (main.js). */
export const offerCard = (s) => `
  <article class="cn-tix" id="sp-${esc(s.id)}" data-sp="${esc(s.id)}" data-cat="${esc(s.cat)}" style="--c:${esc(s.color)}"><div class="cn-tix__in">
    <div class="cn-tix__main">
      <div class="cn-tix__top">${logo(s)}${s.tier === 'main' ? C.tag(T('แนะนำ'), 'accent') : ''}${s.city ? `<span class="cn-tix__city">${icon('pin')}${esc(cityOf(s.city)?.name || '')}</span>` : ''}</div>
      <small class="cn-muted">${esc(s.sub)}</small>
      <p class="cn-tix__offer">${esc(s.offer)}</p>
    </div>
    <div class="cn-tix__stub">${take(s)}</div>
  </div></article>`;

/** A main sponsor: a banner in the brand's colour on top of the page */
const banner = (s) => `
  <article class="cn-spban" id="sp-${esc(s.id)}" data-sp="${esc(s.id)}" data-cat="${esc(s.cat)}" style="--c:${esc(s.color)}">
    <div class="cn-spban__top">${logo(s, 'cn-logo--on')}<small>${T('ผู้สนับสนุนหลัก')}</small></div>
    <small class="cn-spban__sub">${esc(s.sub)}</small>
    <p class="cn-spban__offer">${esc(s.offer)}</p>
    <div class="cn-spban__code">${take(s)}</div>
  </article>`;

const stats = () => {
  const st = store.adStats();
  const rows = ADS.map((a) => ({ a, s: sponsorOf(a.sponsor), v: st[a.id]?.views || 0, c: st[a.id]?.clicks || 0 }));
  const tv = rows.reduce((n, r) => n + r.v, 0), tc = rows.reduce((n, r) => n + r.c, 0);
  const pct = (c, v) => (v ? `${((c / v) * 100).toFixed(1)}%` : '–');
  return `<div class="cn-kpis cn-kpis--3">${C.kpi(T('การแสดงผล (ที่มองเห็นจริง)'), tv.toLocaleString('en-US'))}${C.kpi(T('คลิก'), tc.toLocaleString('en-US'))}${C.kpi('CTR', pct(tc, tv))}</div>
    <div class="gk-table-wrap"><table class="gk-table"><thead><tr><th>${T('โฆษณา')}</th><th>${T('ตำแหน่ง')}</th><th>${T('กลุ่มเป้าหมาย')}</th><th class="cn-num">${T('แสดงผล')}</th><th class="cn-num">${T('คลิก')}</th><th class="cn-num">CTR</th></tr></thead><tbody>
    ${rows.map(({ a, s, v, c }) => `<tr><td>${logo(s, 'cn-logo--sm')}<div class="cn-small">${a.title}</div></td><td class="cn-small">${a.places.map((p) => PLACE[p]).join(', ')}</td>
      <td class="cn-small">${a.cities ? a.cities.map((x) => esc(cityOf(x)?.name)).join(', ') : T('ทุกจุดหมาย')}</td><td class="cn-num">${v}</td><td class="cn-num">${c}</td><td class="cn-num">${pct(c, v)}</td></tr>`).join('')}
    </tbody></table></div>
    <p class="cn-small cn-muted">${T('นับเมื่อโฆษณาเห็นบนจอครึ่งหนึ่งนานอย่างน้อย 1 วินาที · ข้อมูลเดโมเก็บในเบราว์เซอร์นี้')}</p>`;
};

export default {
  head: () => ({
    eyebrow: T('ผู้สนับสนุน'),
    title: T('สิทธิพิเศษจากผู้สนับสนุน'),
    sub: T('ส่วนลดจากแบรนด์ที่ช่วยให้ทริปของคุณราบรื่นขึ้น คัดลอกโค้ดไปใช้ได้เลย'),
  }),
  body: () => {
    const main = SPONSORS.filter((s) => s.tier === 'main'), rest = SPONSORS.filter((s) => s.tier !== 'main');
    const count = (cat) => SPONSORS.filter((s) => s.cat === cat).length;
    return `<div class="cn-spp">
    <div class="cn-spp__filter" data-rise>${C.chips([['all', T('ทั้งหมด'), 'sparkle', SPONSORS.length], ...sponsorCats(LANG).filter(([id]) => count(id)).map(([id, label, ic]) => [id, label, ic, count(id)])], 'all', { name: 'spcat' })}</div>
    <section class="cn-spp__main" data-rise aria-label="${T('ผู้สนับสนุนหลัก')}">${main.map(banner).join('')}</section>
    <section class="cn-spp__list" data-rise aria-label="${T('ผู้สนับสนุน')}">${rest.map(offerCard).join('')}</section>
    <div class="cn-spp__none" hidden>${C.empty('tag', T('ยังไม่มีสิทธิพิเศษในหมวดนี้'), T('ลองเลือกหมวดอื่น'))}</div>

    <section class="cn-spad" data-rise>
      <div class="cn-spad__head">
        <div><h2 class="cn-h2">${T('ลงโฆษณากับ {brand}', { brand: BRAND })}</h2><p class="cn-muted">${T('ให้นักเดินทางที่กำลังจะออกทริปเห็นแบรนด์คุณ')}</p></div>
        ${C.btn(T('ขอเรทการ์ดโฆษณา'), { variant: 'primary', icon: 'mail', attrs: 'data-ratecard' })}
      </div>
      <ul class="cn-packs cn-packs--row">
        <li>${icon('star')}<div><b>${T('แถบผู้สนับสนุนบนหน้าแรก')}</b><small>${T('โลโก้ของคุณวิ่งอยู่ใต้ช่องค้นหาบนหน้าแรก')}</small></div></li>
        <li>${icon('layers')}<div><b>${T('Native ads ในผลการค้นหา')}</b><small>${T('การ์ดหน้าตาเหมือนการ์ดร้าน เลือกจุดหมายที่ต้องการได้')}</small></div></li>
        <li>${icon('tag')}<div><b>${T('โค้ดส่วนลดในหน้านี้')}</b><small>${T('วัดผลได้จากจำนวนคนใช้โค้ด')}</small></div></li>
      </ul>
      ${REMOTE ? '' : '<div class="cn-spad__stats"></div>'}
    </section></div>`;
  },

  mount(el, sub, app, route) {
    /* how the ads are doing: folded away in the advertise strip (opens in place), drawn again when the numbers move */
    const box = el.querySelector('.cn-spad__stats');
    const acc = box && C.accordion(box, { items: [{ id: 'stats', title: T('ผลงานโฆษณา'), sub: T('ภาพรวมทุกแคมเปญ'), icon: 'zap', body: '<div id="cn-adstats"></div>' }], look: 'cards', marker: 'chevron' });
    const statsEl = el.querySelector('#cn-adstats');
    const draw = () => { if (statsEl?.isConnected) statsEl.innerHTML = stats(); };
    draw();
    const unsub = store.on(draw);

    /* the chips show one kind of offer; a group with nothing left hides, and so does the whole list */
    const show = (cat) => {
      el.querySelectorAll('[data-sp]').forEach((c) => { c.hidden = cat !== 'all' && c.dataset.cat !== cat; });
      let any = false;
      el.querySelectorAll('.cn-spp__main, .cn-spp__list').forEach((g) => { const on = !!g.querySelector('[data-sp]:not([hidden])'); g.hidden = !on; any ||= on; });
      el.querySelector('.cn-spp__none').hidden = any;
    };
    C.bindAll(el, { chips: (name, v) => name === 'spcat' && show(v) });
    /* seen on this page (counted once an hour per tab), and taken: the code copied or the brand's page opened */
    SPONSORS.forEach((s) => store.sponsorSeen(s.id, 'view', 'page'));
    el.addEventListener('click', (e) => { const sp = e.target.closest('[data-sp]'); if (sp && e.target.closest('[data-sp-go], .gk-copy, button')) store.sponsorSeen(sp.dataset.sp, 'click', 'page'); });
    el.querySelector('[data-ratecard]')?.addEventListener('click', (e) => askRateCard(e.currentTarget));

    // opened at #/sponsors/<id> (a link from outside): bring that sponsor into view and light it up
    const id = route?.params?.id, card = id && el.querySelector(`[data-sp="${CSS.escape(id)}"]`);
    if (card) {
      setTimeout(() => {
        card.scrollIntoView({ behavior: M.RM?.() ? 'auto' : 'smooth', block: 'center' });
        card.classList.add('is-focus'); setTimeout(() => card.classList.remove('is-focus'), 2400);
      }, 250);
    }
    return () => { if (typeof unsub === 'function') unsub(); acc?.destroy?.(); };
  },
};
