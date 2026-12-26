/* t() gives text: it does not escape what it fills in, because most of it goes to pop-ups, toasts and the kit's labels,
   which show a text as text (a shop called Mike's Bikes must not read Mike&#39;s Bikes there). Where t() is written
   into HTML, a value from outside goes through esc() first; scripts/check-t-html.mjs finds the ones that do not.
   Reads files only: no database, no server. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { check, checkAll } from '../../scripts/check-t-html.mjs';
import { translate } from '../../src/i18n/translate.js';

const found = (src) => check(src).map((p) => `${p.where}: ${p.vars.join(' | ')}`);

describe('t() written into HTML (A-8)', () => {
  it('no page puts a value from outside into HTML through t() without esc()', () => {
    const problems = checkAll();
    assert.deepEqual(problems.map((p) => `${p.file}:${p.line} ${p.vars.join(' | ')}`), [], 'wrap the value in esc(), or see scripts/check-t-html.mjs');
  });

  it('finds a name, a typed text or an id from another system in a template, an attribute, innerHTML, a kit label and a page head', () => {
    /* the line as it was in src/apps/customer/pages/trip.js: ids come from the shop's own back-office system */
    assert.deepEqual(found("const chip = (b) => `<span>${T('ร้านรับจองแล้ว {ids}', { ids: b.pmsReservations.map((r) => r.id).join(', ') })}</span>`;"),
      ["template: ids: b.pmsReservations.map((r) => r.id).join(', ')"]);
    assert.deepEqual(found("x = `<b>${T('สวัสดี {name}', { name: shop.name })}</b>`;"), ['template: name: shop.name']);
    assert.deepEqual(found("x = `<b>${t('รุ่น {model}', { model: MODELS[l.model]?.name ?? l.model })}</b>`;"), ['template: model: MODELS[l.model]?.name ?? l.model']);
    assert.deepEqual(found("x = `<button aria-label=\"${T('ลบ {name}', { name })}\">`;"), ['template: name']);
    assert.deepEqual(found("el.innerHTML = T('ปิด {why}', { why: k.reason });"), ['innerHTML: why: k.reason']);
    assert.deepEqual(found("x = C.btn(T('ถาม {shop}', { shop: shop.name }), { size: 'sm' });"), ['btn(): shop: shop.name']);
    assert.deepEqual(found("x = C.card({ title: T('ทีมของ {shop}', { shop: s.nameTh }), body: '' });"), ['card title: shop: s.nameTh']);
    assert.deepEqual(found("x = C.empty('search', T('ไม่พบ “{q}”', { q: s.q }));"), ['empty(): q: s.q']);
    assert.deepEqual(found("head = () => ({ eyebrow: T('ร้าน'), title: 'x', sub: T('ย่าน{area}', { area: shop.area }) });"), ['page head sub: area: shop.area']);
    assert.deepEqual(found("C.alert(box, { title: 'x', body: `${b.why ? `${T('ร้านแจ้งว่า: {why}', { why: b.why })} · ` : ''}${T('เลือกร้านอื่น')}` });"), ['alert body: why: b.why']);   // a shop's words in a notice over the traveller's booking (0093)
    /* through a list, a ternary, a + and a template without tags of its own */
    assert.deepEqual(found("x = `<ul>${list.map((m) => T('{name} ว่าง', { name: m.name })).join(', ')}</ul>`;"), ['template: name: m.name']);
    assert.deepEqual(found("x = `<p>${ok ? `${T('ถึง {to}', { to: r.email })} · ` + more : ''}</p>`;"), ['template: to: r.email']);
    /* our own words around it do not make it safe: the inner t() carries the name; nor does a whole object handed over */
    assert.deepEqual(found("x = `<p>${T('{a} แล้ว', { a: T('ของ {name}', { name: shop.name }) })}</p>`;"), ["template: a: T('ของ {name}', { name: shop.name })"]);
    assert.deepEqual(found("x = `<p>${T('เกิน {max} คัน', err.body)}</p>`;"), ['template: err.body']);
  });

  it('lets through what cannot hold markup, and t() that goes to a place showing text as text', () => {
    for (const src of [
      "x = `<b>${T('สวัสดี {name}', { name: esc(shop.name) })}</b>`;",
      "x = `<b>${T('ถึง {to}', { to: `<i>${C.esc(r.email)}</i>` })}</b>`;",
      "x = `<b>${T('{n} คัน {price}/วัน · {brand} · {day}', { n: list.length, price: baht(l.price), brand: BRAND, day: dShort(b.from) })}</b>`;",
      "x = `<b>${T('เหลือ {n} จาก {all} · {pct}%', { n: a.left, all: x.units + 1, pct: Math.round(p * 100) })}</b>`;",
      "x = `<b>${T('{who}', { who: whoHTML })}</b>`;",
      "x = `<b>${esc(T('สวัสดี {name}', { name: shop.name }))}</b>`;",
      "x = `<b>${C.tag(T('ซ่อม · {note}', { note: k.statusNote }), 'warn')}</b>`;",
      "toast(T('ลบ {name} แล้ว', { name: m.name }));",
      "modal({ title: T('ถาม {shop}', { shop: shop.name }), body: C.raw(body) });",
      "el.textContent = T('ส่งไปที่ {to}', { to: via.shown });",
      "const line = T('ปิด {why}', { why: k.reason });",
    ]) assert.deepEqual(found(src), [], src);
  });

  it('t() itself leaves the value as it is', () => {
    assert.equal(translate('th', 'จองที่ {shop} แล้ว', { shop: "Mike's Bikes & Co <b>" }), "จองที่ Mike's Bikes & Co <b> แล้ว");
  });
});
