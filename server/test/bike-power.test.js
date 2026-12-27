/* The big-bike licence: 400 cc and up, or 35 kW and up (0133). The database works it out from what the back office keeps on the model. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { render } from '../messages.js';
import { SKIP, world } from './hold-world.js';

describe('the power of a bike, and the licence it asks for', { skip: SKIP }, () => {
  let w, type; const made = [];
  before(async () => { w = await world(); [{ id: type }] = await w.owner`select id from catalog.bike_types where code = 'naked'`; });
  after(async () => { await w.owner`update catalog.bike_models set archived_at = now() where id = any(${made}::uuid[])`; await w.close(); });
  const body = (x) => ({ code: `t_kw_${Date.now().toString(36)}_${made.length}`, name: 'Power Test', bikeTypeId: type, engineCc: 300, gear: 'manual', seats: 2, reason: 'ทดสอบกำลังเครื่อง', ...x });
  const add = async (x) => { const r = await w.adm('/catalog/bike-models', { method: 'POST', body: body(x) }); if (r.status === 201) made.push((r.json.row ?? r.json).id); return r; };
  const of = async (code) => (await w.adm('/catalog/bike-models')).json.rows.find((m) => m.code === code);

  it('from 400 cc, or from 35 kW, and nothing under both; an unknown power counts for nothing', async () => {
    for (const [engineCc, powerKw, big] of [[399, null, false], [400, null, true], [401, null, true], [321, 34.99, false], [321, 35, true], [125, 35.01, true], [650, 20, true]]) {
      const x = body({ engineCc, powerKw }), r = await add(x); assert.equal(r.status, 201, r.text);
      const m = await of(x.code); assert.deepEqual([m.needsBigBikeLicence, m.powerKw], [big, powerKw], `${engineCc} cc ${powerKw} kW`);
    }
  });
  it('the back office changes it, takes it off again, and refuses what is no power', async () => {
    const x = body({}), r = await add(x); assert.equal(r.status, 201, r.text);
    const put = async (powerKw) => { const m = await of(x.code), { code: _c, reason, ...rest } = x; return w.adm(`/catalog/bike-models/${m.id}`, { method: 'PUT', body: { ...rest, powerKw, reason, rowVersion: m.rowVersion } }); };
    assert.equal((await put(35)).status, 200); assert.equal((await of(x.code)).needsBigBikeLicence, true);
    assert.equal((await put(null)).status, 200); assert.deepEqual([(await of(x.code)).powerKw, (await of(x.code)).needsBigBikeLicence], [null, false]);
    for (const bad of [0, -1, 301, 'x', 12.345]) assert.equal((await put(bad)).status, 422, String(bad));
  });
  it('a booking with one of them: the confirmation asks for that licence in both languages, and the traveller and the shop are told on its page; another says nothing of it', async () => {
    const s = await w.newShop({ units: 2 }), who = await w.newUser('power'), [was] = await w.owner`select power_kw from catalog.bike_models where code = ${s.model}`, says = [/ใบขับขี่บิ๊กไบค์/, /big-bike licence/];
    try {
      for (const powerKw of [35, 34.99]) {
        await w.owner`update catalog.bike_models set power_kw = ${powerKw} where code = ${s.model}`; const h = await w.hold(s, who); assert.equal((await w.pay(h.refNo, who)).status, 200); const mail = (await w.mails(h.id)).find((m) => m.eventType === 'email.booking_confirmed');
        ['th', 'en'].forEach((lang, i) => { const m = render(mail.eventType, { ...mail.payload, lang }, { siteUrl: 'https://example.test' }); for (const t of [m.text, m.html]) assert.equal(says[i].test(t), powerKw === 35, `${lang} ${powerKw}`); });
        const seen = [(await w.api(`/bookings/${h.refNo}`, { token: who.token })).json.booking, (await w.shopApi(s, `/bookings/${h.refNo}`)).json.booking]; for (const b of seen) assert.equal(b.items[0].needsBigBikeLicence, powerKw === 35);
      }
    } finally { await w.owner`update catalog.bike_models set power_kw = ${was.powerKw} where code = ${s.model}`; }
  });
  it('the models it starts with: the licence is asked where the rule says, and no description says otherwise', async () => {
    const rows = await w.owner`select code, engine_cc, power_kw, needs_big_bike_licence as big, description_th as says from catalog.bike_models where code not like 't\\_%' and archived_at is null`;
    for (const m of rows) { assert.equal(m.big, m.engineCc >= 400 || m.powerKw >= 35, m.code); if (/ใบขับขี่บิ๊กไบค์/.test(m.says ?? '')) assert.ok(m.big, m.code); }
    assert.deepEqual(['mt03', 'ninja400', 'cb500x', 'forza350'].map((c) => rows.find((m) => m.code === c).big), [false, true, true, false]);
  });
});
