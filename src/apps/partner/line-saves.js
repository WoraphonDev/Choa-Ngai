/* รุ่นรถและราคา: a price, a count and the on-sale switch, saved as they are changed. What the shop is told is what the server has: saved only once it says so,
   and back to the server's own value, with the reason, when it does not (page: pages/partner.js).
   One request at a time for a model, a field at a time, so no answer can overtake another and a count that is refused takes nothing else with it. Pressed again
   meanwhile: the last value is the one that is sent next, and the one that is spoken of. No answer at all is not "not saved" until the server has been asked what
   it has. It goes on when the page is left, and says how it ended there. Free of the page and of the store, so a test can hold it. */
import { noAnswer } from '../../shop-live.js';

const FIRST = ['closed', 'price', 'units'];   // what stops a sale never waits behind a number

/** send(model, patch) → a promise, done when the server has it and `now` shows it · read() → a promise: `now` is the server's again · now(model) → { price, units, closed }
    tell({ model, field, value, ok, error }): once for each value that was the last one asked for */
export function lineSaves({ send, read, now, tell, wait = 20_000, later = setTimeout, stop = clearTimeout }) {
  const at = new Map(), told = new Set(), changed = () => told.forEach((f) => f());
  const of = (model) => at.get(model) || at.set(model, { want: new Map(), going: null, busy: false }).get(model);
  /* an answer that never comes must not keep the next change waiting for ever */
  const inTime = (p) => new Promise((ok, no) => { const t = later(() => no(Object.assign(new Error('timeout'), { code: 'network' })), wait); p.then(ok, no).finally(() => stop(t)); });
  async function run(model) {
    const s = of(model); if (s.busy) return;
    s.busy = true;
    for (let field; (field = FIRST.find((f) => s.want.has(f)));) {
      const it = s.want.get(field); s.want.delete(field); s.going = { field, value: it.value }; changed();
      let error = null;
      try { await inTime(send(model, { [field]: it.value })); } catch (e) {
        error = e;
        if (!s.want.has(field)) { const known = await inTime(read()).then(() => true, () => false); if (known && noAnswer(e) && now(model)?.[field] === it.value) error = null; }   // it had got there: only its answer was lost
      }
      s.going = null;
      const next = s.want.get(field);
      if (next) { next.done.push(...it.done); continue; }   // changed again meanwhile: that one is spoken of
      changed(); tell({ model, field, value: it.value, ok: !error, error }); it.done.forEach((f) => f({ ok: !error, error }));
    }
    s.busy = false; changed();
  }
  return {
    /** → { ok, error } of the last value asked for, this one or a later one */
    set(model, field, value) {
      const s = of(model), before = s.want.get(field);
      return new Promise((done) => { s.want.set(field, { value, done: [...(before?.done ?? []), done] }); changed(); run(model); });
    },
    /** what the page shows: what is being saved, else what the server has */
    shown(model) { const s = of(model); return { ...now(model), ...(s.going && { [s.going.field]: s.going.value }), ...Object.fromEntries([...s.want].map(([k, x]) => [k, x.value])) }; },
    saving(model, field) { const s = of(model); return s.want.has(field) || s.going?.field === field; },
    on(f) { told.add(f); return () => told.delete(f); },
  };
}

/** the store's side: the lines as the server last said they are, whichever answer comes first. put(model, line) shows one; all(lines) shows the list */
export function lineBook({ put, all }) {
  let n = 0, seen = 0; const sent = new Map(), known = new Map();   // the last request of each model, and when its answer came
  return {
    /** one line's own answer: a later request of that model makes it an old one */
    async change(model, ask) { const mine = ++n; sent.set(model, mine); const line = await ask(); if (sent.get(model) === mine) { known.set(model, ++n); put(model, line); } return line; },
    /** the whole list. Asked for before a line was saved, it does not take that line back to what it was; nor does an older list after a newer one */
    async list(ask) { const from = ++n, lines = await ask(); if (from > seen) { seen = from; all(lines, (model) => (known.get(model) ?? 0) > from); } return lines; },
  };
}
