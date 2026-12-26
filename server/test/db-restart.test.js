/* The database restarts, or stops while the computer sleeps, with connections of signing in waiting in their pool: the server
   goes on, and asks for a new connection. Before, the first one closed ended the whole API. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createAuth } from '../better-auth.js';
import { connect } from '../db.js';

const workerUrl = process.env.DATABASE_WORKER_URL;

test('signing in outlives the database closing its waiting connections', { skip: !workerUrl && 'needs DATABASE_WORKER_URL' }, async () => {
  const worker = connect(workerUrl), said = [];
  const auth = createAuth({ workerUrl, worker, baseURL: 'https://example.com', secret: 'test-secret-'.padEnd(40, 'x'), log: { ...console, warn: (m) => said.push(m) } });
  try {
    const mine = async () => (await worker`select pid from pg_stat_activity where usename = 'chounngang_worker' and pid <> pg_backend_pid()`).map((r) => r.pid), before = await mine();
    const { internalAdapter } = await auth.$context, look = () => internalAdapter.findUserByEmail('nobody-here@example.com');
    assert.equal(await look(), null);
    const waiting = (await mine()).filter((p) => !before.includes(p)); assert.ok(waiting.length, 'a connection of the pool is open');
    for (const pid of waiting) await worker`select pg_terminate_backend(${pid})`;
    for (let i = 0; i < 40 && !said.length; i++) await sleep(50);
    assert.match(said.join('\n'), /a waiting database connection was closed \(57P01\)/);
    assert.equal(await look(), null);
  } finally { await auth.close(); await worker.end(); }
});
