/* A small in-memory limiter: at most `max` hits per key within `windowMs`. Good for one API process; with several
   processes each keeps its own count (the limits then multiply by the number of processes), so a shared store
   (Postgres or Redis) is the next step when the API runs on more than one machine. */
export function limiter({ max, windowMs }) {
  const hits = new Map();   // key → timestamps of hits still inside the window
  const recent = (key, now) => (hits.get(key) || []).filter((t) => now - t < windowMs);
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) { const r = v.filter((t) => now - t < windowMs); r.length ? hits.set(k, r) : hits.delete(k); } }, 60_000).unref();
  return {
    /** true while the key is under its limit */
    ok: (key, now = Date.now()) => recent(key, now).length < max,
    hit: (key, now = Date.now()) => { hits.set(key, [...recent(key, now), now]); },
    reset: (key) => hits.delete(key),
  };
}
