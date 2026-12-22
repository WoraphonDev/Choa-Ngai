/* PMS connector: the marketplace's side of docs/PMS-API.md.
   A rental shop's own system (PMS) knows every bike ("unit"), which days each one is out, and the price.
   createPms(config) talks to one PMS; the functions below keep the two in step:
   units → how many bikes of each model the shop sells here · blocked days → what travellers can book ·
   bookings made here → PMS reservations, delivered right AFTER the traveller is told "confirmed" (the way the big
   booking sites work: sell from the availability the shop sent, then tell its system) · PMS events → local changes. */
import { http, ApiError } from './http.js';
import { store, MY_SHOP, riderName } from '../store.js';
import { MODELS, registerModel, modelByName, daysOf, iso, addDays, today } from '../data/catalog.js';
import { t } from '../i18n.js';

export { ApiError };
export const MOCK_URL = '/mock-pms/v1';
export const CHANNEL = 'choungang';
export const SIGNATURE_HEADER = 'X-ChouNgang-Signature';
export const TIMESTAMP_HEADER = 'X-ChouNgang-Timestamp';

/** the API calls, one per endpoint of the contract */
export function createPms({ baseUrl, apiKey }) {
  const api = http({ baseUrl, apiKey });
  return {
    health: () => api.get('/health'),
    units: () => api.get('/units').then((r) => r.data),
    availability: (unitId, from, to) => api.get(`/units/${encodeURIComponent(unitId)}/availability`, { query: { from, to } }),
    updateUnit: (unitId, patch) => api.patch(`/units/${encodeURIComponent(unitId)}`, patch).then((r) => r.data),
    createReservation: (body) => api.post('/reservations', body).then((r) => r.data),
    cancelReservation: (id) => api.post(`/reservations/${encodeURIComponent(id)}/cancel`).then((r) => r.data),
    events: (after) => api.get('/events', { query: { after } }).then((r) => r.data),
    simulate: (kind, unitId) => api.post('/_simulate', { kind, unit_id: unitId }).then((r) => r.data),   // mock PMS only
  };
}

const client = () => { const c = store.pms(); return c.connected && c.baseUrl && c.apiKey ? createPms(c) : null; };
const log = (level, text, meta) => store.pmsLog({ at: new Date().toISOString(), level, text, ...meta });
const unitOf = (id) => (store.pms().units || []).find((u) => u.id === id);
const nameOf = (id) => unitOf(id)?.name || id;

/** A model the catalog does not have (the PMS rents it): add it, and remember it for the next visit. */
function learnModels(units) {
  const known = store.pms().models || [];
  for (const u of units) {
    if (modelByName(u.model)) continue;
    const id = store.pmsModelOf({ ...u, id: '__new__' });   // the automatic id, whatever the mapping says
    if (MODELS[id]) continue;
    const m = registerModel({ id, name: u.model || u.name, type: u.type, cc: u.cc, gear: u.gear, color: u.color, note: t('รุ่นจากระบบหลังร้าน (PMS) ของร้าน') });
    known.push(m);
  }
  store.setPms({ models: known });
}

/** 1) units from the PMS, 2) the blocked days of each one (120 days ahead) */
export async function syncAll({ onProgress, config } = {}) {
  const pms = config ? createPms(config) : client();
  if (!pms) throw new ApiError(t('ยังไม่ได้ตั้งค่า PMS'), { code: 'not_configured' });
  onProgress?.(0.05, t('กำลังดึงรายการรถจาก PMS…'));
  const units = await pms.units();
  learnModels(units);
  store.setPms({ units });
  const from = today(), to = iso(addDays(from, 120));
  const linked = units.filter((u) => store.pmsModelOf(u));
  for (const [i, u] of linked.entries()) {
    onProgress?.(0.15 + (0.8 * (i + 1)) / linked.length, t('ปฏิทิน {name} ({n}/{total})', { name: u.name, n: i + 1, total: linked.length }));
    const av = await pms.availability(u.id, from, to);
    store.setUnitBlocked(u.id, av.blocked);
  }
  store.setPms({ lastSync: new Date().toISOString(), status: 'ok', error: null });
  const models = Object.keys(store.pmsUnitsByModel()).length;
  log('good', t('ซิงก์สำเร็จ: {units} คันใน PMS · ขายเป็น {models} รุ่น · ไม่ซิงก์ {skipped} คัน', { units: units.length, models, skipped: units.length - linked.length }));
  return { units: units.length, linked: linked.length, models };
}

/** read new PMS events (the polling twin of webhooks) and apply them */
export async function pullEvents() {
  const pms = client(); if (!pms) return 0;
  const events = await pms.events(store.pms().cursor);
  for (const e of events) applyEvent(e);
  if (events.length) store.setPms({ cursor: events[events.length - 1].id });
  return events.length;
}

/** one PMS event → local change. A server receiving webhooks calls the same thing after checking the signature. */
export function applyEvent(e) {
  switch (e.type) {
    case 'availability.updated':
      store.setUnitBlocked(e.data.unit_id, e.data.blocked);
      log('info', `${t('PMS ปิดวันว่าง {name}', { name: nameOf(e.data.unit_id) })}${e.data.reason ? ` (${e.data.reason})` : ''}`, { event: e.id });
      break;
    case 'unit.updated': {
      const u = e.data.unit, units = (store.pms().units || []).map((x) => (x.id === u.id ? u : x));
      if (!units.some((x) => x.id === u.id)) units.push(u);
      learnModels([u]); store.setPms({ units });
      log('info', `${t('PMS อัปเดต {name}: ฿{rate}/วัน', { name: u.name, rate: u.rate })} · ${u.status === 'active' ? t('พร้อมเช่า') : t('ไม่พร้อมเช่า')}`, { event: e.id });
      break;
    }
    case 'reservation.cancelled': {
      const b = store.bookings().find((x) => (x.pmsReservations || []).some((r) => r.id === e.data.id));
      if (b && b.status !== 'cancelled') store.updateBooking(b.id, { status: 'cancelled', cancelledAt: new Date().toISOString(), fee: 0, cancelledBy: 'shop' });
      log('warn', `${t('PMS ยกเลิกการจอง {id}', { id: e.data.id })}${b ? ` (${t('การจอง {id}', { id: b.id })})` : ''}`, { event: e.id });
      /* the booking is one thing to the traveller: its other bikes are released in the PMS too, then the days are read again */
      setTimeout(() => (b ? cancelInPms({ ...b, pmsReservations: b.pmsReservations.filter((r) => r.id !== e.data.id) }) : Promise.resolve()).then(() => syncAll()).catch(() => {}), 0);
      break;
    }
    default: log('info', t('ได้รับเหตุการณ์ {type}', { type: e.type }), { event: e.id });
  }
}

/** Does this booking have bikes that live in the shop's PMS? */
export const needsPms = (shopId, lines) => {
  if (store.remote || shopId !== MY_SHOP || !store.pms().connected) return false;   // on the API the PMS link is not built yet
  const shop = store.shop(shopId);
  return lines.some((l) => shop.fleet.find((f) => f.model === l.model)?.pms);
};

/**
 * Deliver a booking that is ALREADY CONFIRMED to the shop's PMS: one reservation per bike.
 * Like the big booking sites, the traveller does not wait for the shop's system: the booking was sold from the
 * availability the PMS last sent. When the PMS then says a bike is taken (409: its calendar moved on since the last
 * sync), another free bike of the model is tried; when there is none, the booking stays confirmed and is flagged as
 * an overbooking for the shop to settle (find a bike, or cancel and tell the guest).
 * → { pmsStatus: 'synced' | 'conflict' | 'pending', pmsReservations: [{ id, unit, model }], pmsShort: [{ model, qty }] }
 */
export async function deliver(booking) {
  const pms = client(); if (!pms) return null;
  const shop = store.shop(booking.shopId), days = daysOf(booking.from, booking.to, booking.pick, booking.drop);
  const made = [...(booking.pmsReservations || [])], short = [];
  const bikes = booking.lines.reduce((n, x) => n + x.qty, 0);
  let offline = false, stale = false;
  lines: for (const l of booking.lines) {
    const line = shop.fleet.find((f) => f.model === l.model); if (!line?.pms) continue;
    let need = l.qty - made.filter((r) => r.model === l.model).length;
    while (need > 0) {
      const unit = store.pmsFreeUnits(line, days)[0];
      if (!unit) { short.push({ model: l.model, qty: need }); break; }
      try {
        const r = await pms.createReservation({
          external_id: `${booking.id}/${l.model}/${l.qty - need + 1}`, unit_id: unit, start: days[0], end: days[days.length - 1],
          pickup_time: booking.pick, return_time: booking.drop, guest: { name: riderName(booking), phone: booking.guest.phone },   // the rider comes for the bike; the booker's phone
          total: Math.round(booking.total / bikes), currency: 'THB', plan: l.plan, channel: CHANNEL,
        });
        made.push({ id: r.id, unit, model: l.model }); need--;
        store.setUnitBlocked(unit, [...(store.pms().blocked[unit] || []), ...days]);
      } catch (e) {
        if (e.status !== 409) { offline = e; break lines; }
        /* our copy of that bike's calendar was out of date: mark it and try the next free bike */
        stale = true;
        store.setUnitBlocked(unit, [...(store.pms().blocked[unit] || []), ...days]);
      }
    }
  }
  const patch = { pmsStatus: offline ? 'pending' : short.length ? 'conflict' : 'synced', pmsReservations: made, pmsShort: short,
    ...(short.length && !booking.pmsAt && { pmsAt: new Date().toISOString() }) };   // the shop's time to settle it counts from here (store.js overbookingOf)
  store.updateBooking(booking.id, patch);
  if (offline) log('warn', t('ส่งการจอง {id} เข้า PMS ไม่ได้ ({err}) จะส่งอีกครั้งอัตโนมัติ', { id: booking.id, err: offline.message }));
  else if (short.length) log('bad', t('จองซ้อน: การจอง {id} ยืนยันกับลูกค้าแล้ว แต่ PMS ไม่มี {list} ว่าง', { id: booking.id, list: short.map((x) => `${MODELS[x.model]?.name ?? x.model} ${t(x.qty === 1 ? '{n} คัน·1' : '{n} คัน', { n: x.qty })}`).join(', ') }));
  else log('good', t('ส่งการจอง {id} เข้า PMS แล้ว → {refs}', { id: booking.id, refs: made.map((r) => r.id).join(', ') }));
  if (stale) { try { await syncAll(); } catch {} }   // read the real calendars again
  return patch;
}

/** a booking cancelled here → its reservations cancelled in the PMS */
export async function cancelInPms(booking) {
  const pms = client(); if (!pms || !booking.pmsReservations?.length) return;
  for (const r of booking.pmsReservations) {
    try { await pms.cancelReservation(r.id); log('info', t('ยกเลิก {ref} ใน PMS แล้ว (การจอง {id})', { ref: r.id, id: booking.id })); }
    catch (e) { log('bad', t('ยกเลิก {ref} ใน PMS ไม่สำเร็จ: {err}', { ref: r.id, err: e.message })); }
  }
  try { await syncAll(); } catch {}
}

/** A booking moved to other dates here (already confirmed to the traveller): the old reservations go, new ones are delivered. */
export async function redeliver(booking, old = []) {
  const pms = client(); if (!pms) return null;
  for (const r of old) { try { await pms.cancelReservation(r.id); } catch {} }
  try { await syncAll(); } catch {}
  return deliver({ ...store.booking(booking.id), pmsReservations: [] });
}

/** bookings that could not reach the PMS earlier */
export async function retryPending() {
  for (const b of store.bookings().filter((x) => x.pmsStatus === 'pending' && ['confirmed', 'riding'].includes(x.status))) await deliver(b);
}

/** The shop settles an overbooking: it found a bike outside the PMS ('replaced'), or cancels and tells the guest ('cancel'). */
export async function settleOverbooking(id, how) {
  if (store.remote) return store.settleOverbooking(id, how);   // the server does it (server/routes/partner-pms.js)
  const b = store.booking(id); if (!b) return;
  if (how === 'replaced') { store.updateBooking(id, { pmsStatus: 'resolved' }); log('good', t('การจอง {id}: ร้านจัดรถทดแทนให้ลูกค้าแล้ว', { id })); return; }
  store.updateBooking(id, { status: 'cancelled', cancelledAt: new Date().toISOString(), fee: 0, cancelledBy: 'shop', pmsStatus: 'resolved' });
  log('warn', t('การจอง {id}: ร้านยกเลิกเพราะจองซ้อน แจ้งลูกค้าแล้ว', { id }));
  await cancelInPms(b);
}

/** a price set here → every bike of that model in the PMS (when the shop chose this app as the source of prices) */
export async function pushRate(model, rate) {
  const pms = client(); if (!pms || store.pms().priceSource !== CHANNEL) return false;
  const units = store.pmsUnitsByModel()[model] || [];
  const next = [];
  for (const u of units) next.push(await pms.updateUnit(u.id, { rate }));
  store.setPms({ units: store.pms().units.map((u) => next.find((n) => n.id === u.id) || u) });
  log('info', t('ส่งราคา {model} ฿{rate}/วัน ไป PMS ({n} คัน)', { model: MODELS[model]?.name ?? model, rate, n: units.length }));
  return true;
}

/* automatic sync while the app is open */
let timer = null;
export function startAutoSync() {
  clearInterval(timer);
  const mins = +store.pms().interval || 0;
  if (!mins || !store.pms().connected) return;
  timer = setInterval(async () => {
    try { const n = await pullEvents(); await retryPending(); if (n) store.setPms({ lastSync: new Date().toISOString() }); }
    catch (e) { store.setPms({ status: 'error', error: e.message }); }
  }, mins * 60e3);
}

/** HMAC-SHA256 of "<timestamp>.<raw body>", hex: how a webhook receiver checks the signature header, with the unix
    seconds in TIMESTAMP_HEADER (see docs/PMS-API.md) */
export async function sign(secret, body, timestamp) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
