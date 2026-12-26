/* Errors the web pages get: { error: 'code' } in English, the page words it in Thai (as in Motocycle). */
export class ApiError extends Error {
  constructor(status, code, extra = {}) { super(code); this.status = status; this.code = code; this.extra = extra; }
}
export const fail = (status, code, extra) => { throw new ApiError(status, code, extra); };

/* it waited too long for a row or for an answer, or was one of two that waited for each other (db.js LIMITS): all of it is taken back, and it may be asked again */
const BUSY = new Set(['55P03', '57014', '25P03', '40P01', '40001']);

/** A database error as an API error: what the client did wrong, never the SQL. */
export function fromDb(e) {
  if (e instanceof ApiError) return e;
  if (BUSY.has(e?.code)) return new ApiError(503, 'busy');
  if (e?.code === 'P0001' && e.message === 'sold_out') return new ApiError(409, 'sold_out', { fleetLineId: e.detail });
  if (e?.code === 'P0001' && /^[a-z_]{3,40}$/.test(e.hint || '')) return new ApiError(409, e.hint);   // a function's own refusal, named in HINT
  if (e?.code === '42501') return new ApiError(403, 'forbidden');                       // no grant, or a row RLS refused
  /* no table or constraint names in the answer: they map the database for whoever reads them (QA L6) */
  if (e?.code === '23505') return new ApiError(409, 'conflict');
  if (e?.code === '23514' || e?.code === '23502' || e?.code === '22P02' || e?.code === '22007' || e?.code === '22008') return new ApiError(422, 'invalid');
  if (e?.code === '23503') return new ApiError(422, 'unknown_reference');
  if (e?.code === '22021' || e?.code === '22P05') return new ApiError(422, 'invalid_text');   // a NUL byte or text the database cannot hold (QA L22)
  return null;
}
