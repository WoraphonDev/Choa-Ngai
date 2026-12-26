/* Someone in the teams of two shops: which one a tab shows, and what is remembered (รล-01) */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chooseShop, chosenFirst, linkedShop, pageAfterSwitch, withoutShop, LAST } from './shop-choice.js';

const box = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const A = { shopId: 'a', slug: 'shop-a', nameTh: 'ก' }, B = { shopId: 'b', slug: 'shop-b', nameTh: 'ข' }, ALL = [A, B];
const first = (user, shops, at) => chosenFirst(user, shops, at).shops[0]?.shopId;

test('nothing chosen: the order the server gave; chosen: that shop first, and the others after it', () => {
  const at = { tab: box(), last: box() };
  assert.deepEqual(chosenFirst('u', ALL, at), { shops: [A, B], gone: null });
  chooseShop('u', B, at);
  assert.deepEqual(chosenFirst('u', ALL, at).shops, [B, A]);
});

test('two tabs show two shops; a new one opens on the shop chosen last', () => {
  const last = box(), one = { tab: box(), last }, two = { tab: box(), last };
  assert.equal(first('u', ALL, one), 'a');   // opened before anything was chosen
  chooseShop('u', B, two);
  assert.equal(first('u', ALL, two), 'b');
  assert.equal(first('u', ALL, one), 'a', 'loading the first tab again does not move it to the other shop');
  assert.equal(first('u', ALL, { tab: box(), last }), 'b');
});

test('the choice is the account’s own: another one signing in on this browser does not get it', () => {
  const at = { tab: box(), last: box() };
  chooseShop('u', B, at);
  assert.deepEqual(chosenFirst('v', ALL, at), { shops: [A, B], gone: null });
  assert.equal(first('u', ALL, at), 'b', 'and it is still there for the first');
});

test('taken out of the chosen shop: one that is still theirs, and its name to say so', () => {
  const at = { tab: box(), last: box() };
  chooseShop('u', B, at);
  assert.deepEqual(chosenFirst('u', [A], at), { shops: [A], gone: 'ข' });
  assert.deepEqual(chosenFirst('u', [A], at), { shops: [A], gone: null }, 'said once');
});

test('no shops told yet leaves the choice alone; broken or missing storage is no choice', () => {
  const at = { tab: box(), last: box() };
  chooseShop('u', B, at);
  assert.deepEqual(chosenFirst('u', [], at).shops, []);
  assert.equal(first('u', ALL, at), 'b');
  const bad = { tab: { getItem: () => '{', setItem() { throw new Error('full'); } }, last: null };
  assert.equal(first('u', ALL, bad), 'a');
  chooseShop('u', B, bad);
});

test('signed out while the page was open: the same person signs in again to the shop that was open', () => {
  const at = { tab: box(), last: box() };
  chooseShop('u', B, at);
  assert.deepEqual(chosenFirst(undefined, [], at).shops, []);
  assert.deepEqual(chosenFirst('u', ALL, at), { shops: [B, A], gone: null });
});

test('at most 10 accounts are remembered on a browser', () => {
  const at = { tab: box(), last: box() };
  for (let i = 0; i < 14; i++) chooseShop(`u${i}`, B, at);
  assert.equal(JSON.parse(at.last.getItem(LAST)).length, 10);
});

test('a link says its shop only when it is another one of theirs', () => {
  assert.equal(linkedShop('?shop=shop-b', ALL), B);
  assert.equal(linkedShop('?shop=shop-a', ALL), null);
  assert.equal(linkedShop('?shop=not-mine', ALL), null);
  assert.equal(linkedShop('', ALL), null);
  assert.equal(withoutShop('?shop=shop-b&lang=en'), '?lang=en');
  assert.equal(withoutShop('?shop=shop-b'), '');
});

test('after switching: the same section, never one booking of the other shop or a page the role may not have', () => {
  assert.equal(pageAfterSwitch('#/bookings/1234.567.890'), '#/bookings');
  assert.equal(pageAfterSwitch('#/tours/list'), '#/tours');
  assert.equal(pageAfterSwitch('#/business'), '#/overview');
  assert.equal(pageAfterSwitch(''), '#/overview');
});
