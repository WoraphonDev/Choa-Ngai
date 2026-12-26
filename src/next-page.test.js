import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageAfter } from './next-page.js';

test('signing in never leads off this site, nor back to signing in', () => {
  for (const bad of ['https://evil.com', '//evil.com', '/\\evil.com', '/trips', '#//evil.com', '#/\\evil.com', '#/https://evil.com', 'javascript:alert(1)', '#/javascript:alert(1)', 'java\nscript:alert(1)', '#/trips\n//evil.com', ' #/trips', '#/"><img src=x>',
    'data:text/html,x', '#/signin', '#/signin?next=%23%2Ftrips', '#/signup', '#trips', '', null, undefined]) assert.equal(pageAfter(bad), '', JSON.stringify(bad));
});

test('a page of this app is kept whole, its query too', () => {
  for (const page of ['#/', '#/account/security', '#/trips/1234.567.890?tax=1', '#/trips/1234.567.890?add=1&new=1', '#/tours/booking/AB-12', '#/messages/nimman-wheels', '#/search?city=cnx&pick=10%3A00']) assert.equal(pageAfter(page), page);
});
