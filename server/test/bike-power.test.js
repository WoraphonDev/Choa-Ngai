/* The big-bike licence: 400 cc and up, or 35 kW and up (0133). The database works it out from what the back office keeps on the model. */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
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
  it('the models it starts with: the licence is asked where the rule says, and no description says otherwise', async () => {
    const rows = await w.owner`select code, engine_cc, power_kw, needs_big_bike_licence as big, description_th as says from catalog.bike_models where code not like 't\\_%' and archived_at is null`;
    for (const m of rows) { assert.equal(m.big, m.engineCc >= 400 || m.powerKw >= 35, m.code); if (/ใบขับขี่บิ๊กไบค์/.test(m.says ?? '')) assert.ok(m.big, m.code); }
    assert.deepEqual(['mt03', 'ninja400', 'cb500x', 'forza350'].map((c) => rows.find((m) => m.code === c).big), [false, true, true, false]);
  });
});
