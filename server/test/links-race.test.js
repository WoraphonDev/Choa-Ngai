/* Two copies asking for the same payment link at once (pay/links.js; 0124): what one is told never overrules another that began before or after it, and a link the
   traveller may have the address of is followed until the provider says that it is closed. Asked of the pretend Beam: which links are there, and how they are. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PayError } from '../pay/errors.js';
import { SKIP } from './hold-world.js';
import { beamWorld } from './beam-world.js';

let B, w, mock;
before(async () => { if (SKIP) return; B = await beamWorld(); ({ w, mock } = B); });
after(async () => { await B?.close(); });
const T = (name, fn) => test(name, { skip: SKIP }, fn);
const same = (over) => ({ ...B.pay, provider: B.pay.provider, mode: B.pay.mode, ...over }), links = (pay = B.pay) => B.runnerWith({ pay }).links;
const turn = async (b, l) => { await w.owner`update pay.fee_links set work_at = clock_timestamp() where booking_id = ${b.id} and status = 'creating'`; return l.prepare({ customerId: b.who.id, bookingId: b.id }); };
/** the first copy asks, and `meanwhile` happens before it has its answer, which is what `meanwhile` returns or throws */
const first = async (b, meanwhile) => { const l = links(same({ createLink: (x) => meanwhile(x) })), p = await turn(b, l); assert.equal(p.state, 'make'); return l.make(p.link); };
const REFUSED = () => { throw new PayError('refused', 'API_VALIDATION_ERROR'); }, closed = async (b) => { for (let i = 0; i < 4; i++) { mock.advance(3000); await w.owner`update pay.fee_links set work_at = clock_timestamp() where booking_id = ${b.id} and status in ('creating', 'closing')`; await B.runner.runOnce(); } };

T('one is refused while another, begun after it, makes the link: the row is not given up, the traveller gets that link, and there is one', async () => {
  for (const written of [true, false]) {
    const b = await B.booking(); let open; const gate = new Promise((ok) => { open = ok; }); let second;
    const r = await first(b, async () => { const l = links(same({ createLink: async (x) => { const made = await B.pay.createLink(x); if (!written) { open(); await new Promise((ok) => { setTimeout(ok, 150); }); } return made; } })), p = await turn(b, l); second = l.make(p.link); if (written) await second; else await gate; return REFUSED(); });
    const got = await second, row = await B.link(b); assert.equal(got.state, 'open'); assert.equal(row.status, 'open', `${written} ${r.state}`); assert.equal(mock.linksOf(row.id).length, 1); mock.pay(row.providerLinkId); await B.WAYS.message(b); assert.equal(await B.state(b), 'confirmed');
  }
});
T('refused after one that got no answer: that one may have made it, so the same is asked for again; refused outright, with no other, it is given up', async () => {
  const b = await B.booking(); await first(b, async (x) => { await B.pay.createLink(x); throw new PayError('unknown', 'no_answer'); }); await first(b, REFUSED); const row = await B.link(b); assert.deepEqual([row.status, row.asks, row.doubtAsk], ['creating', 2, 1]); const l = links(), p = await turn(b, l); assert.equal((await l.make(p.link)).state, 'open'); assert.equal(mock.linksOf(row.id).length, 1);
  const c = await B.booking(); assert.equal((await first(c, REFUSED)).state, 'unavailable'); assert.equal((await B.link(c)).status, 'failed'); const d = await B.booking(); await first(d, () => { throw new PayError('retry', 'TOO_MANY_REQUESTS_ERROR'); }); assert.equal((await B.link(d)).doubtAsk, null, 'surely not made'); assert.equal((await first(d, REFUSED)).state, 'unavailable');
});
T('the traveller had the address, and the booking ended: an old refusal that comes now does not stop it from being closed', async () => {
  const b = await B.booking(); await first(b, async () => { const l = links(), p = await turn(b, l); assert.equal((await l.make(p.link)).state, 'open'); assert.equal((await B.post(`/bookings/${b.ref}/cancel`, b.who)).status, 200); return REFUSED(); });
  const row = await B.link(b); assert.equal(row.status, 'closing'); assert.equal(mock.linksOf(row.id)[0].status, 'ACTIVE'); await closed(b); assert.equal((await B.link(b)).status, 'disabled'); assert.equal(mock.linksOf(row.id)[0].status, 'DISABLED');
});
T('a copy that slept on its turn makes no second link: its key is forgotten there by now', async () => {
  const b = await B.booking(), at = (ms, fn) => { const real = Date.now; Date.now = () => real() + ms; try { return fn(); } finally { Date.now = real; } }; let id;
  await first(b, async (x) => { const l = links(), p = await turn(b, l); await l.make(p.link); id = x.reference; mock.advance(13 * 3600_000); try { return await at(13 * 3600_000, () => B.pay.createLink({ ...x, expiresAt: new Date(Date.now() + 14 * 3600_000) })); } finally { mock.advance(-13 * 3600_000); } }); assert.equal(mock.linksOf(id).length, 1); assert.equal((await B.link(b)).status, 'open');
  const c = await B.booking(); await first(c, (x) => at(120_000, () => B.pay.createLink(x))); const row = await B.link(c); assert.deepEqual([row.status, row.lastError, row.doubtAsk], ['creating', 'allowed_too_long_ago', null]); assert.equal(mock.linksOf(row.id).length, 0);
});
T('given up on, and made after all: closed at once, and a person is told', async () => {
  const b = await B.booking(); await first(b, async (x) => { const made = await B.pay.createLink(x); await w.owner`update pay.fee_links set status = 'failed' where id = ${x.reference}`; return made; }); const row = await B.link(b); assert.equal(row.status, 'failed'); mock.advance(3000); assert.equal(mock.linksOf(row.id)[0].status, 'DISABLED'); assert.equal((await w.owner`select 1 from sys.audit_log where action = 'payment.link_left_open' and entity_id = ${row.id}`).length, 1); mock.advance(-3000);
});
