import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waysOf } from './reauth-ways.js';

const team = { admin: true, canPasskey: true, email: 'team@example.com', phone: '+66800000000' };

test('the back office never offers a code alone', () => {
  for (const passkeys of [null, 0, 1]) for (const canPasskey of [true, false]) {
    const w = waysOf({ ...team, passkeys, canPasskey, app: false }); assert.equal(w.code, null); assert.equal(w.again, true);
    assert.equal(waysOf({ ...team, passkeys, canPasskey, app: true }).second, true);
  }
});

test('with the app on: a code, then its number; a passkey beside it only when there is one', () => {
  assert.deepEqual(waysOf({ ...team, passkeys: 0, app: true }), { passkey: false, code: 'email', second: true, again: false });
  assert.deepEqual(waysOf({ ...team, passkeys: 2, app: true }), { passkey: true, code: 'email', second: true, again: false });
  assert.deepEqual(waysOf({ ...team, email: '', passkeys: 0, app: true }).code, 'phone');
});

test('neither passkey nor app: signing in again is all there is', () => assert.deepEqual(waysOf({ ...team, passkeys: 0 }), { passkey: false, code: null, second: true, again: true }));

test('the other sites as before: a passkey or a code', () => assert.deepEqual(waysOf({ canPasskey: true, email: 'a@example.com' }), { passkey: true, code: 'email', second: false, again: false }));
