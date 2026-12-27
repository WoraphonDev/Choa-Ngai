/* A form's own button sends it. C.btn makes a plain button unless it is given type: 'submit', and a plain one in a form does nothing by itself. So every form has a button that sends it, or is
   written down here with what does it instead: a button with its own click, one outside the form, or nothing but Enter in a search box. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const SENDS = /type:\s*'submit'|type="submit"/, click = 'its button has its own click', outside = 'a submit button outside it, by form=', enter = 'a search box: Enter';
const OTHERWISE = {
  'apps/admin/hand-transfers.js cn-mny__form': click, 'apps/admin/hand-transfers.js cn-refuse': outside, 'apps/admin/money-acts.js cn-mny__form': click, 'apps/admin/pages/ads.js cn-cms__form': click, 'apps/admin/pages/applications.js cn-rv__form': click,
  'apps/admin/pages/bookings.js cn-adm__search': enter, 'apps/admin/pages/bookings.js cn-bkact__box': click, 'apps/admin/pages/bookings.js cn-bkact__note': click, 'apps/admin/pages/cases.js cn-cust__search': enter, 'apps/admin/pages/cases.js cn-newcase': click,
  'apps/admin/pages/catalog.js cn-cat__form': click, 'apps/admin/pages/content.js cn-cms__form': click, 'apps/admin/pages/customers.js cn-cust__search': enter, 'apps/admin/pages/go-live.js cn-gl__form': click, 'apps/admin/pages/refunds.js cn-adm__search': enter,
  'apps/admin/pages/settings.js cn-set__form': click, 'apps/admin/pages/shop.js cn-shp__note': click, 'apps/admin/pages/shop.js cn-shp__deal': click, 'apps/admin/pages/shop.js cn-rv__form': click, 'apps/admin/pages/shops.js cn-adm__search': enter, 'apps/admin/pages/staff.js cn-staff__form': click,
  'apps/customer/pages/sponsors.js cn-form': click, 'apps/customer/payout.js cn-taxform': outside, 'apps/customer/tax-form.js cn-taxform': outside, 'apps/partner/pages/partner-bikes.js cn-bikes__form': click, 'apps/partner/pages/partner-booking.js cn-form': click,
  'apps/partner/pages/partner-hours.js cn-addon-form': click, 'apps/partner/pages/partner-pms-api.js cn-form': click, 'apps/partner/pages/partner-pms.js cn-form': click, 'apps/partner/pages/partner-tours.js cn-ptform': click, 'apps/partner/pages/partner-tours.js cn-form': click, 'apps/partner/walk-ins.js cn-wk': click,
};
const src = new URL('.', import.meta.url), bare = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
const forms = readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js')).flatMap((f) => { const s = bare(readFileSync(new URL(f, src), 'utf8')); return [...s.matchAll(/<form\b[^>]*>/g)].map((m) => ({ f, key: `${f} ${m[0].match(/class="([\w-]+)/)?.[1] ?? '?'}`, line: s.slice(0, m.index).split('\n').length, all: s, html: s.slice(m.index, s.indexOf('</form>', m.index)) })); });

test('every form has a button that sends it, or is written down with what does it instead', () => { assert.ok(forms.length > 60); assert.deepEqual(forms.filter((x) => !SENDS.test(x.html) && !OTHERWISE[x.key]).map((x) => `${x.f}:${x.line} ${x.key}`), []); });
test('and what is written down is so', () => {
  const plain = forms.filter((x) => !SENDS.test(x.html)); assert.deepEqual(Object.keys(OTHERWISE).filter((k) => !plain.some((x) => x.key === k)), [], 'not needed any more');
  for (const x of plain) { const how = OTHERWISE[x.key]; if (how === enter) { assert.doesNotMatch(x.html, /C\.btn\(|<button/, x.key); assert.match(x.html, /type="search"/); assert.match(x.all, /addEventListener\('submit'/); } if (how === click) assert.match(x.all, /addEventListener\('click'/, x.key); if (how === outside) assert.match(x.all, /type: 'submit', attrs: 'form="/, x.key); }
});
