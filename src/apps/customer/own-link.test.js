import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownLink } from './own-link.js';

const HOME = 'https://example.com', link = (x) => ownLink(x, HOME);

test('a bell row never leads off this site (FIX-24)', () => {
  for (const bad of ['/\t/evil.com', '/\n/evil.com', '/\r\n/evil.com', '//evil.com', '/\\evil.com', '\\\\evil.com', 'https://evil.com', 'http://example.com/', 'https://example.com.evil.com/', 'javascript:alert(1)', 'java\nscript:alert(1)',
    'data:text/html,x', '', '  ', null, undefined]) assert.equal(link(bad), null, JSON.stringify(bad));
});

test('a page of this site opens', () => {
  assert.deepEqual(link('#/trips/upcoming'), { hash: '#/trips/upcoming' });
  assert.deepEqual(link('/partner/#/overview'), { path: '/partner/#/overview' });
  assert.deepEqual(link(' /partner/?x=1#/bookings/1 '), { path: '/partner/?x=1#/bookings/1' });
});
