/* One person in the teams of two shops (รล-01): the shop a request names is the only one it reads and writes, whoever is not in its
   team gets 403 whatever they send, and a letter about one of the two says which in its link.
   Skipped without the three database addresses. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createOutbox } from '../outbox.js';
import { SKIP, world } from './hold-world.js';

describe('คนที่อยู่ในทีม 2 ร้าน', { skip: SKIP }, () => {
  let w, A, B, C, both, one, other;
  const refs = {};
  const as = (who, shop, path, init) => w.api(`/partner${path}`, { token: who.token, shop: shop.id, ...init });
  const join = (shop, who, role) => w.owner`insert into shop.shop_members (shop_id, user_id, role) values (${shop.id}, ${who.id}, ${role})`;
  const setup = async () => {
    w = await world();
    [A, B, C] = [await w.newShop(), await w.newShop(), await w.newShop()];
    [both, one, other] = [await w.newUser('both'), await w.newUser('one'), await w.newUser('other')];
    await join(A, both, 'manager'); await join(B, both, 'staff'); await join(C, one, 'staff');
    for (const s of [A, B]) {   // a question for each shop: something of its own to see
      const q = await w.api(`/shops/${s.slug}/questions`, { token: other.token, method: 'POST', body: { body: `คำถามถึง ${s.slug} ค่ะ`, language: 'th' } });
      assert.equal(q.status, 201, q.text);
      refs[s.id] = q.json.question.id;
    }
  };
  before(setup);
  after(() => w?.close?.());

  it('hears of both shops, with the role in each', async () => {
    const { json } = await w.api('/me', { token: both.token });
    assert.deepEqual(new Map(json.shops.map((s) => [s.shopId, s.role])), new Map([[A.id, 'manager'], [B.id, 'staff']]));
  });

  it('sees the named shop’s own and nothing of the other', async () => {
    for (const [s, no] of [[A, B], [B, A]]) {
      const q = await as(both, s, '/questions?filter=open');
      assert.deepEqual(q.json.questions.map((x) => x.id), [refs[s.id]]);
      const bell = await as(both, s, '/notifications?limit=50');
      assert.ok(bell.json.items.some((n) => n.body.includes(s.slug)) && !bell.text.includes(no.slug));
      assert.equal((await as(both, s, '/details')).json.shop.slug, s.slug);
    }
  });

  it('writes only to the named shop, with the role held there', async () => {
    const price = async (s) => (await as(both, s, '/fleet')).json.lines[0].basePricePerDay;
    assert.equal((await as(both, A, `/fleet/${A.model}`, { method: 'PATCH', body: { basePricePerDay: 31000 } })).status, 200);
    assert.deepEqual([await price(A), await price(B)], [31000, 25000]);
    assert.equal((await as(both, B, `/fleet/${B.model}`, { method: 'PATCH', body: { basePricePerDay: 31000 } })).json.error, 'owner_only', 'a manager of A is staff at B');
    assert.equal(await price(B), 25000);
    /* a question of B answered as A is not there to answer */
    assert.equal((await as(both, A, `/questions/${refs[B.id]}/answer`, { method: 'PUT', body: { answer: 'ผิดร้าน ไม่ควรบันทึก' } })).status, 404);
  });

  it('refuses a shop they are not in the team of, on every kind of request', async () => {
    const GET = ['/overview', '/bookings', '/threads', '/fleet', '/questions?filter=open', '/reviews', '/notifications', '/details', '/team', '/holds', '/bookings/1234.567.890'];
    for (const who of [one, both, other]) for (const path of GET) {
      const r = await as(who, who === one ? A : C, path);
      assert.deepEqual([r.status, r.json.error], [403, 'not_a_member'], path);
    }
    assert.equal((await as(one, A, `/fleet/${A.model}`, { method: 'PATCH', body: { basePricePerDay: 26000 } })).status, 403);
    assert.equal((await as(both, C, `/questions/${refs[A.id]}/answer`, { method: 'PUT', body: { answer: 'ไม่ใช่ทีมร้านนี้' } })).status, 403);
  });

  it('is refused at once by the shop they were taken out of, and still works for the other', async () => {
    await w.owner`update shop.shop_members set archived_at = now() where shop_id = ${B.id} and user_id = ${both.id}`;
    assert.equal((await as(both, B, '/overview')).json.error, 'not_a_member');
    assert.equal((await as(both, A, '/overview')).status, 200);
    await w.owner`update shop.shop_members set archived_at = null where shop_id = ${B.id} and user_id = ${both.id}`;
  });

  it('a letter’s link names the shop when someone in its team works for another too, and stays as it was when nobody does', async () => {
    const solo = await w.newShop();   // its owner has the other shops of this test: taken out, so nobody of its team has two
    await w.owner`update shop.shop_members set archived_at = now() where shop_id = ${solo.id}`;
    await join(solo, other, 'owner');
    const [{ nameTh }] = await w.owner`select name_th from shop.shops where id = ${A.id}`;
    const put = (to, type, id, payload) => w.owner`insert into sys.outbox (event_type, aggregate_type, aggregate_id, payload) values ('email.shop_bell', ${type}, ${id}, ${w.owner.json({ to, lang: 'th', shop: nameTh, title: 'หัวเรื่อง', body: 'เนื้อหา', link: '/partner/#/questions', ...payload })})`;
    const mine = [`a-${A.slug}@example.com`, `u-${A.slug}@example.com`, `s-${solo.slug}@example.com`], got = {};
    await put(mine[0], 'shop.shops', A.id); await put(mine[1], 'core.users', both.id); await put(mine[2], 'shop.shops', solo.id, { shop: 'ร้านเดียว' });
    const box = createOutbox({ worker: w.worker, batch: 200, log: {}, siteUrl: 'http://x', scrub: false, senders: { 'email.shop_bell': async (m) => { if (mine.includes(m.to)) got[m.to] = m.text; } } });
    for (let i = 0; i < 20 && Object.keys(got).length < 3; i++) await box.once();
    assert.ok(got[mine[0]].includes(`http://x/partner/?shop=${A.slug}#/questions`), got[mine[0]]);
    assert.ok(got[mine[1]].includes(`http://x/partner/?shop=${A.slug}#/questions`), got[mine[1]]);
    assert.ok(got[mine[2]].includes('http://x/partner/#/questions'), got[mine[2]]);
  });
});
