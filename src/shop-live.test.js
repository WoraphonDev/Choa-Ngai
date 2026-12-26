/* The shop site says when what it shows is old, and stops by itself (รล-14) */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noAnswer, shopLive, whyOf } from './shop-live.js';

const net = new TypeError('Failed to fetch'), err = (status, code) => Object.assign(new Error(code), { status, code });
const make = () => {
  const w = { t: 1000, online: true, timers: [], tries: 0, said: [] };
  w.live = shopLive({ again: () => { w.tries++; }, online: () => w.online, now: () => w.t, later: (f, ms) => { const x = { f, ms }; w.timers.push(x); return x; }, stop: (x) => { w.timers = w.timers.filter((y) => y !== x); } });
  w.live.on((s) => w.said.push(s));
  return w;
};

test('why: the device, our server, nobody answering, and what is no trouble at all', () => {
  assert.equal(whyOf(net, false), 'offline');
  assert.equal(whyOf(net, true), 'unreachable');
  assert.equal(whyOf(err(502, 'http_502')), 'server');
  assert.equal(whyOf(err(429, 'slow_down')), 'failed');
  assert.equal(whyOf(err(401, 'not_signed_in')), 'signin');
  assert.equal(whyOf(err(403, 'owner_only')), null);
  assert.deepEqual([net, err(0, 'network'), err(500, 'x'), err(409, 'changed')].map(noAnswer), [true, true, true, false]);
});

test('a load that failed keeps the time of the last good one, and is said once', () => {
  const w = make();
  w.live.good(); w.t = 5000; w.live.bad(err(502)); w.live.bad(err(503));
  assert.deepEqual(w.said, [{ at: 1000, why: 'server', back: false }]);
  w.live.bad(net);
  assert.equal(w.said.at(-1).why, 'unreachable', 'another reason is said');
});

test('it asks again by itself, less often as time goes, and stops when the data is here', () => {
  const w = make(), waits = [];
  w.live.good();
  for (let i = 0; i < 6; i++) { w.live.bad(net); assert.equal(w.timers.length, 1); waits.push(w.timers[0].ms / 1000); w.timers[0].f(); }
  assert.deepEqual(waits, [5, 5, 10, 10, 20, 20]);
  assert.equal(w.tries, 6);
  w.t = 9000; w.live.good();
  assert.equal(w.timers.length, 0);
  assert.deepEqual(w.said.at(-1), { at: 9000, why: null, back: true });
  w.live.good();
  assert.equal(w.said.filter((s) => s.back).length, 1, 'an ordinary load says nothing');
});

test('signed out: said, with the time of what is shown, and not asked for again by itself', () => {
  const w = make();
  w.live.good(); w.live.bad(err(401, 'unauthenticated'));
  assert.deepEqual([w.said, w.timers.length], [[{ at: 1000, why: 'signin', back: false }], 0]);
});

test('never loaded: no time to say; a refusal changes nothing', () => {
  const w = make();
  w.live.bad(err(403, 'not_a_member'));
  assert.deepEqual([w.live.now(), w.said], [{ at: null, why: null }, []]);
  w.live.bad(net);
  assert.equal(w.live.now().at, null);
});
