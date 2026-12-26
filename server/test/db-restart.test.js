/* The database restarts, or stops while the computer sleeps, with connections of signing in open: the ones waiting in their pool,
   and the ones a request is using at that moment. The server goes on, the request fails like any other, and the next one gets a new
   connection. Before, the first one closed ended the whole API. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { authPool, createAuth } from '../better-auth.js';
import { connect } from '../db.js';

const workerUrl = process.env.DATABASE_WORKER_URL;

describe('the database closes connections of signing in', { skip: !workerUrl && 'needs DATABASE_WORKER_URL' }, () => {
  let worker; before(() => { worker = connect(workerUrl); }); after(() => worker.end());
  const cut = (pid) => worker`select pg_terminate_backend(${pid})`, until = async (f) => { for (let i = 0; i < 60 && !f(); i++) await sleep(25); assert.ok(f(), String(f)); };
  const LINE = 'auth: a database connection was closed (57P01)';
  /** a pool, what it says, and what nobody caught while it was open */
  const open = () => { const said = [], loose = [], heard = (e) => loose.push(e.message); process.on('uncaughtException', heard);
    return { said, loose, pool: authPool(workerUrl, { warn: (m) => said.push(m) }), async close() { await this.pool.end(); await sleep(20); process.off('uncaughtException', heard); assert.deepEqual(loose, []); } }; };
  const pidOf = async (c) => (await c.query('select pg_backend_pid() as pid')).rows[0].pid;

  it('while they wait: signing in goes on with a new one', async () => {
    const said = [], auth = createAuth({ workerUrl, worker, baseURL: 'https://example.com', secret: 'test-secret-'.padEnd(40, 'x'), log: { ...console, warn: (m) => said.push(m) } });
    try {
      const mine = async () => (await worker`select pid from pg_stat_activity where usename = 'chounngang_worker' and pid <> pg_backend_pid()`).map((r) => r.pid), others = await mine();
      const { internalAdapter } = await auth.$context, look = () => internalAdapter.findUserByEmail('nobody-here@example.com');
      assert.equal(await look(), null);
      const waiting = (await mine()).filter((p) => !others.includes(p)); assert.ok(waiting.length, 'a connection of the pool is open');
      for (const pid of waiting) await cut(pid);
      await until(() => said.length); await sleep(50); assert.deepEqual(said, waiting.map(() => LINE), 'one line each');
      assert.equal(await look(), null);
    } finally { await auth.close(); }
  });

  it('while a request holds one between two queries: nothing uncaught, its next query fails, and it is not used again', async () => {
    const x = open(); try {
      const c = await x.pool.connect(), pid = await pidOf(c); await cut(pid); await until(() => x.said.length || x.loose.length); assert.deepEqual(x.loose, []);
      await assert.rejects(Promise.race([c.query('select 1'), sleep(2000).then(() => 'still waiting')])); c.release();
      assert.equal(x.pool.totalCount, 0); assert.notEqual(await pidOf(x.pool), pid); assert.deepEqual(x.said, [LINE]);
    } finally { await x.close(); }
  });

  it('in the middle of a query: that query fails at once, and the next request never gets the same connection', async () => {
    const x = open(); try {
      for (let i = 0; i < 5; i++) {
        const c = await x.pool.connect(), pid = await pidOf(c), at = Date.now(), long = c.query('select pg_sleep(30)').then(() => 'slept', (e) => e.code); await sleep(20);
        /* given back as Better Auth does, with no word of the error, and asked for again in the same breath */
        const [, next] = await Promise.all([cut(pid), long.then((code) => { assert.equal(code, '57P01'); c.release(); return pidOf(x.pool); })]);
        assert.notEqual(next, pid); assert.ok(Date.now() - at < 3000);
      }
      await until(() => x.pool.totalCount === 1); assert.ok(x.said.length <= 5 && x.said.every((m) => m === LINE || m === LINE.replace('57P01', 'no code')), x.said.join('\n'));
    } finally { await x.close(); }
  });

  it('what it writes never has the password or the address', async () => {
    const said = [], pool = authPool(workerUrl.replace(/@[^/]+/, '@127.0.0.1:1'), { warn: (m) => said.push(m) }); await assert.rejects(pool.query('select 1')); await pool.end();
    const c = authPool(workerUrl, { warn: (m) => said.push(m) }); c.emit('error', new Error(`cannot reach ${workerUrl}`)); await c.end();
    assert.ok(said.length); assert.doesNotMatch(said.join('\n'), /dev@|127\.0\.0\.1|localhost|postgres:|chounngang/);
  });
});
