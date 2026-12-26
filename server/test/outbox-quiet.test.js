/* The database away for a night wrote the same error every 2 seconds, 14 MB of it: said in full once, then a line now and then,
   and one when it is back. How often the outbox looks does not change, and any other error is still said in full. No database needed. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createOutbox } from '../outbox.js';

const err = (code, message = code) => Object.assign(new Error(message), { code });
/** an outbox whose every look answers what `now.answer` says: an error to fail with, or rows */
function make(remind) {
  const now = { answer: [], looks: 0 }, said = [], log = Object.fromEntries(['error', 'warn', 'info'].map((k) => [k, (...x) => said.push(x)]));
  const worker = async () => { now.looks++; if (now.answer instanceof Error) throw now.answer; return now.answer; };
  const box = createOutbox({ worker, senders: { 'email.': async () => {} }, log, every: 5, scrub: false, remind });
  const looks = async (n) => { const to = now.looks + n; while (now.looks < to) await sleep(2); await sleep(2); };
  return { now, said, box, looks, full: () => said.filter((x) => x[1] instanceof Error).map((x) => x[1].code) };
}

test('away: in full once, whichever way it is told, then nothing until a minute is over, and one line when it is back', async () => {
  const x = make(60_000); x.box.start(); await x.looks(3); assert.deepEqual(x.said, []);
  x.now.answer = err('CONNECTION_CLOSED'); await x.looks(3); x.now.answer = err('ECONNREFUSED'); await x.looks(10); x.now.answer = err('57P03'); await x.looks(3);
  assert.deepEqual(x.full(), ['CONNECTION_CLOSED']); assert.equal(x.said.length, 1);
  x.now.answer = []; await x.looks(5); await x.box.stop();
  assert.equal(x.said.length, 2); assert.equal(x.said[1][0], '[outbox] ฐานข้อมูลกลับมาแล้ว');
});

test('a line now and then while it stays away, short ones; away again later is said in full again', async () => {
  const x = make(40); x.now.answer = err('ECONNREFUSED'); x.box.start(); await sleep(150);
  const lines = x.said.slice(1); assert.ok(lines.length >= 1 && lines.length <= 4 && x.now.looks > lines.length * 2, `${lines.length} lines, ${x.now.looks} looks`);
  for (const l of lines) { assert.equal(l.length, 1); assert.match(l[0], /^\[outbox\] ฐานข้อมูลยังไม่กลับมา \(ECONNREFUSED\)/); }
  x.now.answer = []; await x.looks(3); x.now.answer = err('ECONNREFUSED'); await x.looks(2); await x.box.stop();
  assert.deepEqual(x.full(), ['ECONNREFUSED', 'ECONNREFUSED']);
});

test('another error is said in full every time, while the database is away too', async () => {
  const x = make(60_000); x.now.answer = err('42P01', 'no such table'); x.box.start(); await x.looks(3); const n = x.now.looks;
  assert.ok(x.full().length >= n - 1 && x.full().every((c) => c === '42P01'));
  x.now.answer = err('ECONNREFUSED'); await x.looks(3); x.now.answer = err('23505'); await x.looks(1); await x.box.stop();
  assert.equal(x.full().filter((c) => c === 'ECONNREFUSED').length, 1); assert.ok(x.full().includes('23505'));
});
