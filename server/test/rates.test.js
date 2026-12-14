/* exchange rates for showing prices in other currencies (server/rates.js): no network, a fake ECB answer */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseEcb, ratesRoutes } from '../rates.js';

const XML = `<gesmes:Envelope><Cube><Cube time='2026-12-10'>
  <Cube currency='USD' rate='1.0855'/><Cube currency='JPY' rate='175.0'/><Cube currency='THB' rate='36.766'/><Cube currency='ZAR' rate='19.5'/>
</Cube></Cube></gesmes:Envelope>`;

describe('exchange rates', () => {
  it('turns the ECB euro rates into rates per baht, for our currencies only', () => {
    const r = parseEcb(XML);
    assert.equal(r.base, 'THB');
    assert.equal(r.date, '2026-12-10');
    assert.equal(r.rates.THB, 1);
    assert.ok(Math.abs(r.rates.USD - 1.0855 / 36.766) < 1e-12);
    assert.ok(Math.abs(r.rates.EUR - 1 / 36.766) < 1e-12);
    assert.ok(!('ZAR' in r.rates));                 // not in the picker
    assert.equal(parseEcb('<Cube/>'), null);        // no baht rate: nothing
  });

  it('fetches once, then answers from memory; 503 when the ECB never answered', async () => {
    let calls = 0;
    const ok = ratesRoutes({ url: 'https://ecb.test', fetcher: async () => { calls++; return new Response(XML); }, log: {} });
    const a = await ok.request('/rates'), b = await ok.request('/rates');
    assert.equal(a.status, 200);
    assert.equal((await b.json()).rates.JPY, 175 / 36.766);
    assert.equal(calls, 1);
    const down = ratesRoutes({ url: 'https://ecb.test', fetcher: async () => new Response('', { status: 500 }), log: {} });
    assert.equal((await down.request('/rates')).status, 503);
    assert.equal((await ratesRoutes({ url: 'off', log: {} }).request('/rates')).status, 503);
  });
});
