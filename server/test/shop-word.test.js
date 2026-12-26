/* "ร้าน" before a shop's name, once: every email is written for a shop called "ร้านทดสอบ", in each way its words can turn,
   and none may read "ร้านร้าน". A shop whose name does not start with the word reads as it always did. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { withShopWord } from '../../src/data/shop-word.js';
import { EVENTS, render } from '../messages.js';
import { WAYS, payload } from './mail-payload.js';

it('withShopWord adds the word only to a name that does not start with it', () => {
  assert.deepEqual(['นิมมาน วีลส์', 'ร้านทดสอบ', '  ร้านทดสอบ', 'Bike ร้าน'].map((n) => withShopWord(n)), ['ร้านนิมมาน วีลส์', 'ร้านทดสอบ', 'ร้านทดสอบ', 'ร้านBike ร้าน']);
  assert.deepEqual(['นิมมาน วีลส์', 'ร้านทดสอบ'].map((n) => withShopWord(n, ' ')), ['ร้าน นิมมาน วีลส์', 'ร้านทดสอบ']);
});

it('the emails about more days name the shop once, however the request ended', () => {
  for (const name of ['ร้านทดสอบ', 'นิมมาน วีลส์']) for (const lang of ['th', 'en']) {
    const said = ['accepted', 'declined', 'sold_out', 'expired'].map((result) => render('email.booking_extension', { ...payload(name), lang, result }, { siteUrl: 'https://example.test' }).text);
    assert.equal(new Set(said).size, 4);
    for (const [i, text] of said.entries()) { assert.doesNotMatch(text, /ร้าน\s*ร้าน|undefined/); if (i !== 2) assert.ok(text.includes(name)); }   // sold_out does not name the shop
  }
  for (const event of ['email.shop_extension_asked', 'email.shop_extended']) assert.ok(EVENTS.includes(event));
});

it('no email reads "ร้านร้าน" for a shop called "ร้านทดสอบ"', () => {
  let named = 0;
  for (const event of EVENTS) for (const way of WAYS) for (const lang of ['th', 'en']) {
    const p = { ...payload('ร้านทดสอบ'), ...way, lang, ...(way.movedFrom && { movedFrom: { shop: 'ร้านเดิม', ref: '1111.222.333' } }) };
    const m = render(event, p, { siteUrl: 'https://example.test' }), all = [m.subject, m.text, m.html].join('\n');
    assert.doesNotMatch(all, /ร้าน\s*ร้าน(ทดสอบ|เดิม)|ร้านร้าน/, `${event} ${JSON.stringify(way)}`);
    named += /ร้านทดสอบ/.test(all);
  }
  assert.ok(named > 100, `${named}`);
});
