/* จัดการร้าน › คู่มือจุดหมาย — the shop writes tips about its destination (the whole destination, a district, or an
   airport, pier or station), which the team checks in the back office (/admin/#/guides) before they show on the guide
   pages with the shop's name and the date they were checked. A tip on the law (licence, helmet, insurance) needs a link
   to an official address. A shop can take a tip back, waiting or published. Data: src/guides.js (the API or, without
   a server, this browser). */
import * as C from '@gecko-ui-kit/components';
import { toast, confirm } from '@gecko-ui-kit/overlays';
import { icon, esc, dDMY, segField } from '../../../ui.js';
import { SECTIONS } from '../../../data/places.js';
import { PLACE_KINDS, LEGAL_SECTIONS, TIP_MIN, TIP_MAX, TIP_PENDING_MAX, officialUrl } from '../../../data/guides.js';
import { myGuide, writeTip, withdrawTip } from '../../../guides.js';
import { linkTo } from '../../shell.js';
import { T, LANG } from '../../../i18n.js';
import { errorText } from '../../../error-words.js';

const nm = (o) => (LANG === 'en' && o?.en) || o?.th;   // a name in the site's language (places carry th and en)

const STATUS = { pending: [T('รอทีมงานตรวจ'), 'warn'], published: [T('เผยแพร่แล้ว'), 'good'], rejected: [T('ไม่ผ่านการตรวจ'), 'bad'] };
const PROBLEM = {
  source_required: T('หัวข้อกฎหมายต้องมีลิงก์แหล่งข้อมูล'),
  source_not_official: T('หัวข้อกฎหมายต้องใช้ลิงก์จากหน่วยงานทางการ เช่น กรมการขนส่งทางบก (dlt.go.th)'),
  too_many_pending: T('มีเคล็ดลับรอตรวจครบ {n} ข้อแล้ว รอทีมงานตรวจก่อนแล้วค่อยส่งเพิ่ม', { n: TIP_PENDING_MAX }),
  unknown_area: T('ไม่พบย่านหรือสถานที่นี้ในจุดหมายของร้าน'),
  owner_only: T('เฉพาะเจ้าของหรือผู้จัดการร้านเขียนเคล็ดลับได้'),
};
const LANG_NAME = { th: T('ภาษาไทย'), en: T('ภาษาอังกฤษ') };

let G = null;   // the shop's destination and tips, kept while the app is open
let draft = { section: 'tips', where: 'city', lang: 'th', body: '', url: '' };

const whereOptions = (g) => [
  ['city', T('ทั้ง{city}', { city: nm(g.city.name) })],
  ...g.districts.map((d) => [`district:${d.slug}`, T('ย่าน{area}', { area: nm(d.name) })]),
  ...g.places.map((p) => [`place:${p.slug}`, `${nm(p.name)} (${nm(PLACE_KINDS[p.kind]) || p.kind})`]),
];
const whereName = (g, t) => (t.scope === 'city' ? T('ทั้ง{city}', { city: nm(g.city.name) })
  : t.scope === 'district' ? T('ย่าน{area}', { area: nm(g.districts.find((d) => d.slug === t.area)?.name) || t.area }) : nm(g.places.find((p) => p.slug === t.area)?.name) || t.area);
const guidePath = (g, t) => linkTo('customer', `area/${g.city.slug}${t.scope === 'city' ? '' : `/${t.area}`}`);

const leftText = () => T('{n} ตัวอักษร · อย่างน้อย {min} ตัวอักษร ไม่ใส่ราคาหรือเบอร์โทร', { n: TIP_MAX - draft.body.length, min: TIP_MIN });
const formHTML = (g) => `<form class="cn-guideform" novalidate>
  ${C.field(T('หัวข้อ·topic'), C.select(SECTIONS.map((s) => [s.id, nm(s.title)]), draft.section, 'name="section"'))}
  ${C.field(T('เกี่ยวกับ'), C.select(whereOptions(g), draft.where, 'name="where"'))}
  ${segField(T('ภาษาที่เขียน'), C.seg('lang', [['th', T('ไทย·lang')], ['en', 'English']], draft.lang, { size: 'sm' }), T('แสดงในหน้าคู่มือภาษานั้น'))}
  ${C.field(T('เนื้อหา'), `<textarea class="gk-input" name="body" rows="4" maxlength="${TIP_MAX}" placeholder="${T('เรื่องที่นักเดินทางควรรู้ เช่น ถนนที่ควรระวัง ที่จอดรถ ปั๊มน้ำมัน ช่วงที่ควรจองล่วงหน้า')}">${esc(draft.body)}</textarea>`,
    `<span data-left>${leftText()}</span>`)}
  ${C.field(T('ลิงก์แหล่งข้อมูล'), C.input({ value: draft.url, type: 'url', placeholder: 'https://www.dlt.go.th/…', a: 'name="url" inputmode="url" autocomplete="url"' }),
    '<span data-urlhint></span>')}
  <div class="cn-prev__acts"><small class="cn-muted">${T('ทีมงานตรวจภายใน 2 วันทำการ')}</small>${C.btn(T('ส่งให้ทีมตรวจ'), { variant: 'primary', icon: 'send', type: 'submit' })}</div>
</form>`;

const tipHTML = (g, t) => { const [label, tone] = STATUS[t.status] || STATUS.pending;
  return `<li class="gk-card cn-prev ${t.status === 'pending' ? 'is-open' : ''}" data-id="${esc(t.id)}">
  <div class="cn-prev__head"><span class="cn-qa__mark" aria-hidden="true">${icon('book')}</span>
    <span><b>${esc(nm(SECTIONS.find((s) => s.id === t.section)?.title) || t.section)} · ${esc(whereName(g, t))}</b>
      <small>${T('ส่งเมื่อ {time}', { time: t.createdAt ? dDMY(t.createdAt) : '–' })} · ${LANG_NAME[t.lang] || t.lang}${t.reviewedAt ? ` · ${T('ตรวจเมื่อ {date}', { date: dDMY(t.reviewedAt) })}` : ''}</small></span>${C.tag(label, tone)}</div>
  <p class="cn-prev__text">${esc(t.body)}</p>
  ${t.url ? `<a class="cn-prev__ref" href="${esc(t.url)}" target="_blank" rel="noopener nofollow">${icon('external')}${esc(t.url)}</a>` : ''}
  ${t.status === 'rejected' && t.note ? `<div class="cn-prev__reply"><b>${T('ข้อความจากทีมงาน')}</b><p>${esc(t.note)}</p></div>` : ''}
  <div class="cn-prev__acts">
    ${t.status === 'published' ? `<a class="gk-btn gk-btn--sm" href="${guidePath(g, t)}" target="_blank" rel="noopener">${icon('eye')}<span>${T('ดูในคู่มือ')}</span></a>` : ''}
    ${t.status !== 'rejected' ? C.btn(t.status === 'published' ? T('เอาออกจากคู่มือ') : T('ถอนเคล็ดลับ'), { size: 'sm', variant: 'ghost', icon: 'trash', attrs: 'data-withdraw' }) : ''}
  </div>
</li>`; };

export default {
  head: () => ({ eyebrow: T('พาร์ตเนอร์ร้านเช่า'), title: T('คู่มือจุดหมาย'),
    sub: T('เขียนเคล็ดลับเกี่ยวกับจุดหมายของร้าน ทีมงานตรวจแล้วจะขึ้นในหน้าคู่มือจุดหมายพร้อมชื่อร้าน ช่วยให้นักเดินทางเจอร้านคุณ') }),
  body: () => `<div class="cn-guides" data-guides><p class="cn-busy"><span>${T('กำลังโหลด…')}</span></p></div>`,
  mount(el, sub, app) {
    const host = el.querySelector('[data-guides]');
    let alive = true;
    const counts = () => {
      const c = { pending: 0, published: 0, rejected: 0 };
      for (const t of G.tips) if (c[t.status] != null) c[t.status]++;
      return c;
    };
    const draw = () => {
      const c = counts();
      host.innerHTML = `<div class="cn-pgrid cn-pgrid--even">
        ${C.card({ title: T('เขียนเคล็ดลับเกี่ยวกับ{city}', { city: esc(nm(G.city.name)) }), sub: T('ขึ้นในคู่มือจุดหมายพร้อมชื่อร้าน หลังทีมงานตรวจ'), body: formHTML(G) })}
        ${C.card({ title: T('เคล็ดลับของร้าน'), right: `<span class="cn-guides__counts">${C.tag(T('รอตรวจ {n}', { n: c.pending }), 'warn')}${C.tag(T('เผยแพร่แล้ว {n}', { n: c.published }), 'good')}</span>`,
          body: G.tips.length ? `<ul class="cn-prevlist">${G.tips.map((t) => tipHTML(G, t)).join('')}</ul>`
            : C.empty('book', T('ยังไม่มีเคล็ดลับ'), T('เรื่องที่คนในพื้นที่รู้ เช่น ถนนที่ควรระวัง ที่จอดรถ หรือช่วงที่ควรจองล่วงหน้า ช่วยนักเดินทางได้มาก')) })}
      </div>`;
      bindForm();
    };
    const urlHint = (form) => {
      const legal = LEGAL_SECTIONS.includes(form.section.value), url = form.url.value.trim();
      const hint = form.querySelector('[data-urlhint]');
      hint.textContent = legal ? (url && !officialUrl(url) ? T('ลิงก์นี้ไม่ใช่หน่วยงานทางการ ใช้ลิงก์ที่ลงท้าย .go.th หรือ .or.th') : T('จำเป็นสำหรับหัวข้อกฎหมาย: ใช้ลิงก์จากหน่วยงานทางการ เช่น dlt.go.th'))
        : T('ไม่บังคับ: ถ้ามีแหล่งข้อมูลที่อ้างอิง');
      hint.classList.toggle('cn-guideform__bad', legal && !!url && !officialUrl(url));
    };
    const bindForm = () => {
      const form = host.querySelector('.cn-guideform');
      C.bindSeg(form, (k, v) => { draft.lang = v; });
      form.addEventListener('input', (e) => {
        if (e.target.name === 'body') { draft.body = e.target.value; form.querySelector('[data-left]').textContent = leftText(); }
        if (e.target.name === 'url') { draft.url = e.target.value; urlHint(form); }
      });
      form.addEventListener('change', (e) => {
        if (e.target.name === 'section') { draft.section = e.target.value; urlHint(form); }
        if (e.target.name === 'where') draft.where = e.target.value;
      });
      urlHint(form);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = draft.body.trim(), url = draft.url.trim();
        if (body.length < TIP_MIN) { toast(T('เขียนอย่างน้อย {n} ตัวอักษร', { n: TIP_MIN }), { tone: 'warn' }); form.body.focus(); return; }
        if (LEGAL_SECTIONS.includes(draft.section) && !officialUrl(url)) { toast(PROBLEM[url ? 'source_not_official' : 'source_required'], { tone: 'warn' }); form.url.focus(); return; }
        const [scope, area] = draft.where === 'city' ? ['city', null] : draft.where.split(':');
        const btn = form.querySelector('[type=submit]'); btn.disabled = true;
        try {
          const tip = await writeTip({ section: draft.section, scope, area, lang: draft.lang, body, url: url || null });
          G.tips.unshift(tip);
          draft = { ...draft, body: '', url: '' };
          draw();
          toast(T('ส่งให้ทีมงานตรวจแล้ว ขึ้นในคู่มือเมื่อผ่านการตรวจ'), { icon: 'check' });
        } catch (err) {
          toast(PROBLEM[err.code] || errorText(err) || T('ส่งไม่สำเร็จ ลองใหม่อีกครั้ง'), { tone: 'warn' });
          btn.disabled = false;
        }
      });
    };
    host.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-withdraw]'); if (!b) return;
      const li = b.closest('[data-id]'), t = G.tips.find((x) => x.id === li.dataset.id); if (!t) return;
      const ok = await confirm({ title: t.status === 'published' ? T('เอาเคล็ดลับนี้ออกจากคู่มือ?') : T('ถอนเคล็ดลับนี้?'),
        body: T('เคล็ดลับจะหายจากรายการของร้าน ถ้าต้องการให้ขึ้นอีกต้องส่งใหม่และรอทีมงานตรวจ'), ok: t.status === 'published' ? T('เอาออก') : T('ถอน'), danger: true, anchor: b });
      if (!ok) return;
      try {
        await withdrawTip(t.id);
        G.tips = G.tips.filter((x) => x.id !== t.id);
        draw();
        toast(T('ถอนเคล็ดลับแล้ว'), { icon: 'check' });
      } catch (err) { toast(err.code === 'sample' ? T('เคล็ดลับตัวอย่างถอนไม่ได้') : errorText(err) || T('ถอนไม่สำเร็จ ลองใหม่อีกครั้ง'), { tone: 'warn' }); }
    });
    myGuide().then((g) => { if (!alive) return; G = g; draw(); })
      .catch(() => { if (alive) host.innerHTML = C.empty('alert', T('โหลดคู่มือจุดหมายไม่ได้'), T('ลองใหม่อีกครั้ง'), C.btn(T('ลองอีกครั้ง'), { variant: 'primary', icon: 'refresh', attrs: 'data-retry' })); });
    host.addEventListener('click', (e) => { if (e.target.closest('[data-retry]')) app.refresh(); });
    return () => { alive = false; };
  },
};
