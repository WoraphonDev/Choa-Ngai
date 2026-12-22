import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dataMode } from './data-mode.js';

const FAILED = [false, null, 'timeout', new Error('network'), { ok: false }, 0];

test('the built site never shows sample data (FIX-14)', () => {
  for (const search of ['', '?data=local', '?lang=en&data=local', '?data=LOCAL']) {
    assert.equal(dataMode({ isProd: true, search }), 'ask', search);   // the address decides nothing: the API is asked
    assert.equal(dataMode({ isProd: true, search, health: true }), 'api', search);
    for (const health of FAILED) assert.equal(dataMode({ isProd: true, search, health }), 'unreachable', `${search} ${health}`);
  }
});

test('while developing, ?data=local or an API that is off gives the sample data', () => {
  assert.equal(dataMode({ isProd: false, search: '?data=local' }), 'sample');
  assert.equal(dataMode({ isProd: false, search: '' }), 'ask');
  assert.equal(dataMode({ isProd: false, search: '', health: true }), 'api');
  for (const health of FAILED) assert.equal(dataMode({ isProd: false, search: '', health }), 'sample');
});

test('a build made to be a demo is one', () => assert.equal(dataMode({ isProd: true, demoBuild: true, search: '' }), 'sample'));
