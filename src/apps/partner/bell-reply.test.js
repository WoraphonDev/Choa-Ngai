/* A reply from the shop's bell gets there as one from the inbox does: what is sent is what the server takes, { body: text } (server/routes/chat.js), through the store's own request. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { sendFromBell } from './bell-reply.js';

/** the store's own shopReply, taken from its source, over a server that answers as chat.js does: a body that is not text is refused, and a key seen before makes nothing */
const world = () => {
  const line = /^ {4}shopReply: (\(guestId, text, key\) => .+),$/m.exec(readFileSync(new URL('../../store.js', import.meta.url), 'utf8'))[1], kept = new Map(); let lose = false, keys = 0;
  const asShop = async (path, { method, body, key }) => {
    const { body: text } = JSON.parse(JSON.stringify(body)); assert.deepEqual([method, path], ['POST', '/partner/threads/t1/messages']);
    if (typeof text !== 'string' || !text.trim()) throw Object.assign(new Error('invalid_input'), { code: 'invalid_input', status: 422 });
    assert.ok(key); if (!kept.has(key)) kept.set(key, text); if (lose) { lose = false; throw new TypeError('Failed to fetch'); } return { message: { body: kept.get(key) } };
  };
  const shopReply = new Function('asShop', 'repliedTo', `return ${line}`)(asShop, async (id, request) => (await request).message);
  return { store: { remote: true, shopReply }, all: () => [...kept.values()], loseNext: () => { lose = true; }, newKey: () => `k${++keys}` };
};
test('the text gets there; pressed again after no answer it is one message; another text is another one', async () => {
  const w = world(), held = {}, send = (text) => sendFromBell({ store: w.store, held, threadId: 't1', text, newKey: w.newKey });
  assert.equal((await send('พร้อมให้เช่าครับ')).body, 'พร้อมให้เช่าครับ'); assert.deepEqual(w.all(), ['พร้อมให้เช่าครับ']);
  w.loseNext(); await assert.rejects(send('มาได้เลย'), TypeError); await send('มาได้เลย'); assert.deepEqual(w.all(), ['พร้อมให้เช่าครับ', 'มาได้เลย']); await send('มาได้เลยครับ'); assert.equal(w.all().length, 3);
});
test('refused by the server: the page is told, and does not say that it was sent', async () => { const w = world(); await assert.rejects(sendFromBell({ store: w.store, held: {}, threadId: 't1', text: '  ', newKey: w.newKey }), /invalid_input/); });
