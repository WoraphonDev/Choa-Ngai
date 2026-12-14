/* A pretend PMS (a rental shop's own management system) that speaks the PMS API in docs/PMS-API.md.
   createMockPms() → { handle(req) }: one in-memory PMS. Two hosts use it:
   - Vite (mock-pms/plugin.js) at /mock-pms/v1 for the demo with no API (the browser calls it)
   - the API server (server/app.js, not in production) at /mock-pms/v1, so the server-side connector (server/pms/) can be
     tried end to end: a shop that picks "ระบบทดลอง" is connected to this one
   It plays the back office of the demo partner shop (นิมมาน วีลส์): every bike is one unit.
   State lives in memory and resets when the server restarts. API key: demo-key */

const KEY = 'demo-key';
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const loc = { city: 'cnx', area: 'นิมมานเหมินท์' };
const unit = (id, n, model, type, cc, color, rate, deposit, status = 'active', gear = 'auto') => ({ id, name: `${model} #${n}`, model, type, cc, gear, year: 2025, color, rate, deposit, location: loc, status });

function fresh() {
  return {
    property: { id: 'prop-nimman', name: 'Nimman Wheels (Demo PMS)', timezone: 'Asia/Bangkok', currency: 'THB' },
    units: [
      unit('U-101', 1, 'Honda Scoopy i', 'scooter', 110, '#f2b84b', 220, 2000), unit('U-102', 2, 'Honda Scoopy i', 'scooter', 110, '#f2b84b', 220, 2000), unit('U-103', 3, 'Honda Scoopy i', 'scooter', 110, '#f2b84b', 220, 2000),
      unit('U-201', 1, 'Honda Click 125i', 'scooter', 125, '#e23b3b', 250, 2000), unit('U-202', 2, 'Honda Click 125i', 'scooter', 125, '#e23b3b', 250, 2000),
      unit('U-203', 3, 'Honda Click 125i', 'scooter', 125, '#e23b3b', 250, 2000), unit('U-204', 4, 'Honda Click 125i', 'scooter', 125, '#e23b3b', 250, 2000),
      unit('U-301', 1, 'Honda Click 160', 'scooter', 160, '#2c2f3a', 300, 2000), unit('U-302', 2, 'Honda Click 160', 'scooter', 160, '#2c2f3a', 300, 2000),
      unit('U-401', 1, 'Honda PCX 160', 'maxi', 160, '#f4f4f2', 420, 2000), unit('U-402', 2, 'Honda PCX 160', 'maxi', 160, '#f4f4f2', 420, 2000), unit('U-403', 3, 'Honda PCX 160', 'maxi', 160, '#f4f4f2', 420, 2000),
      unit('U-501', 1, 'Honda ADV 160', 'maxi', 160, '#b3502c', 480, 2000), unit('U-502', 2, 'Honda ADV 160', 'maxi', 160, '#b3502c', 480, 2000),
      unit('U-601', 1, 'Yamaha XMAX 300', 'maxi', 300, '#2f3640', 900, 2000, 'maintenance'),
      unit('U-701', 1, 'Honda Giorno+', 'scooter', 125, '#9bb7d4', 320, 2000),   // a model the marketplace catalog does not have yet
    ],
    blocked: { 'U-101': [day(3), day(4)], 'U-201': [day(1), day(2), day(3)], 'U-202': [day(8), day(9)], 'U-401': [day(5), day(6), day(7)], 'U-501': [day(2)] },
    reservations: [],
    events: [],
    seq: 1,
    boot: Date.now().toString(36),
  };
}

/* event ids carry when this PMS started: it forgets everything on a restart, and a receiver keeps the ids it has seen */
const emitTo = (db, type, data) => { const e = { id: `evt_${db.boot}_${db.seq++}`, type, created_at: new Date().toISOString(), data }; db.events.push(e); return e; };
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const range = (from, to) => { const out = []; for (let d = parse(from); d <= parse(to); d.setDate(d.getDate() + 1)) out.push(fmt(d)); return out; };

export function createMockPms({ latency = true } = {}) {
  let db = fresh();
  const emit = (type, data) => emitTo(db, type, data);
  /** req: { method, url (path + query), authorization, body (parsed JSON or null) } → { status, body } */
  async function handle(req) {
  const json = (_, status, body) => ({ status, body });
  const res = null;
  const readBody = async () => req.body ?? {};
  const url = new URL(req.url, 'http://x');
  const path = url.pathname.replace(/^\/mock-pms\/v1/, '') || '/';
  if (latency) await new Promise((r) => setTimeout(r, 60 + Math.random() * 120));   // a little latency, like a real server

  if (req.authorization !== `Bearer ${KEY}`) return json(res, 401, { error: { code: 'unauthorized', message: 'Missing or wrong API key' } });

  const m = (re) => path.match(re);
  let p;
  if (req.method === 'GET' && path === '/health') return json(res, 200, { ok: true, property: db.property, api_version: '1.0' });
  if (req.method === 'GET' && path === '/units') return json(res, 200, { data: db.units });
  if (req.method === 'GET' && (p = m(/^\/units\/([\w-]+)\/availability$/))) {
    const u = db.units.find((x) => x.id === p[1]); if (!u) return json(res, 404, { error: { code: 'not_found', message: 'Unknown unit' } });
    const from = url.searchParams.get('from') || day(0), to = url.searchParams.get('to') || day(90);
    return json(res, 200, { unit_id: u.id, from, to, blocked: (db.blocked[u.id] || []).filter((d) => d >= from && d <= to).sort() });
  }
  if (req.method === 'PATCH' && (p = m(/^\/units\/([\w-]+)$/))) {
    const u = db.units.find((x) => x.id === p[1]); const body = await readBody(req);
    if (!u) return json(res, 404, { error: { code: 'not_found', message: 'Unknown unit' } });
    if (!body || (body.rate != null && !(+body.rate > 0))) return json(res, 422, { error: { code: 'invalid', message: 'rate must be a positive number' } });
    Object.assign(u, body.rate != null ? { rate: +body.rate } : {}, body.status ? { status: body.status } : {});
    return json(res, 200, { data: u });
  }
  if (req.method === 'POST' && path === '/reservations') {
    const b = await readBody(req);
    if (!b?.unit_id || !b.start || !b.end) return json(res, 422, { error: { code: 'invalid', message: 'unit_id, start and end are required' } });
    const dup = db.reservations.find((r) => r.external_id === b.external_id && r.status !== 'cancelled');
    if (dup) return json(res, 200, { data: dup });   // idempotent on external_id
    const u = db.units.find((x) => x.id === b.unit_id);
    if (!u) return json(res, 404, { error: { code: 'not_found', message: 'Unknown unit' } });
    const days = range(b.start, b.end);
    if (u.status !== 'active' || days.some((d) => (db.blocked[b.unit_id] || []).includes(d))) return json(res, 409, { error: { code: 'not_available', message: 'The unit is not free on those dates' } });
    const r = { id: `RES-${1000 + db.seq++}`, external_id: b.external_id, unit_id: b.unit_id, start: b.start, end: b.end, pickup_time: b.pickup_time, return_time: b.return_time, guest: b.guest, total: b.total, plan: b.plan, channel: b.channel, status: 'confirmed', created_at: new Date().toISOString() };
    db.reservations.push(r); db.blocked[b.unit_id] = [...(db.blocked[b.unit_id] || []), ...days];
    return json(res, 201, { data: r });
  }
  if (req.method === 'POST' && (p = m(/^\/reservations\/([\w-]+)\/cancel$/))) {
    const r = db.reservations.find((x) => x.id === p[1]); if (!r) return json(res, 404, { error: { code: 'not_found', message: 'Unknown reservation' } });
    if (r.status !== 'cancelled') { r.status = 'cancelled'; const days = range(r.start, r.end); db.blocked[r.unit_id] = (db.blocked[r.unit_id] || []).filter((d) => !days.includes(d)); }
    return json(res, 200, { data: r });
  }
  if (req.method === 'GET' && path === '/events') {
    const after = url.searchParams.get('after');
    const i = after ? db.events.findIndex((e) => e.id === after) + 1 : 0;
    return json(res, 200, { data: db.events.slice(i) });
  }
  /* demo only: make the PMS do something on its own, so the app has an event to pick up */
  if (req.method === 'POST' && path === '/_simulate') {
    const b = await readBody(req); const u = db.units.find((x) => x.id === (b?.unit_id || 'U-201')) || db.units[0];
    if (b?.kind === 'rate') {
      const rate = Math.round((u.rate * (1 + (Math.random() > 0.5 ? 0.1 : -0.1))) / 10) * 10;
      const same = db.units.filter((x) => x.model === u.model); same.forEach((x) => { x.rate = rate; });
      return json(res, 200, { data: same.map((x) => emit('unit.updated', { unit: x })) });
    }
    if (b?.kind === 'walkin') {
      const s = 1 + Math.floor(Math.random() * 12), dates = [day(s), day(s + 1)];
      db.blocked[u.id] = [...new Set([...(db.blocked[u.id] || []), ...dates])];
      return json(res, 200, { data: [emit('availability.updated', { unit_id: u.id, blocked: db.blocked[u.id], reason: 'ลูกค้า walk-in ที่หน้าร้าน' })] });
    }
    if (b?.kind === 'drift') {   // rented out at the counter, and no event is sent: the marketplace's copy is now out of date
      db.blocked[u.id] = [...new Set([...(db.blocked[u.id] || []), ...Array.from({ length: 60 }, (_, i) => day(i))])];
      return json(res, 200, { data: [] });
    }
    if (b?.kind === 'cancel') {
      const r = [...db.reservations].reverse().find((x) => x.status === 'confirmed'); if (!r) return json(res, 404, { error: { code: 'not_found', message: 'No reservation to cancel' } });
      r.status = 'cancelled'; const days = range(r.start, r.end); db.blocked[r.unit_id] = (db.blocked[r.unit_id] || []).filter((d) => !days.includes(d));
      return json(res, 200, { data: [emit('reservation.cancelled', { id: r.id, external_id: r.external_id })] });
    }
    return json(res, 422, { error: { code: 'invalid', message: 'kind must be rate, walkin, drift or cancel' } });
  }
  if (req.method === 'POST' && path === '/_reset') { db = fresh(); return json(res, 200, { ok: true }); }
  return json(res, 404, { error: { code: 'not_found', message: `No route ${req.method} ${path}` } });
  }
  return { handle, reset: () => { db = fresh(); } };
}
