/* The team hears of what needs them (KickRent spec 3.13 no. 6; 0125): the database writes each matter down in the transaction it happens in (pay.team_alerts), once, and
   puts what waits of a kind into one email and one line in the bell for every admin (pay.send_alerts). Called by the runner, and here by a watch of
   its own on every machine, on connections of its own that wait for nobody (pay/db.js), so that it is told too when the runner itself, or a row, is what is stuck. */

/** → how many emails there are to send. pay: the provider, or null: then there is no runner to be quiet */
export async function tellAdmins(worker, pay = null) {
  if (pay) await worker`select pay.runner_quiet(${pay.mode})`;
  return (await worker`select pay.send_alerts() as n`)[0].n;
}

/** the watch: on every machine, with or without a provider */
export function createAlerts({ worker, pay = null, every = 15_000, log = console, onQueued = () => {} }) {
  let timer = null, running = null;
  const look = () => tellAdmins(worker, pay).then((n) => { if (n) onQueued(); return n; }, (e) => { log.error?.('[payments] watch:', e.code ?? e.name); return 0; });
  const runOnce = () => (running ??= look().finally(() => { running = null; }));
  return { runOnce, start() { timer = setInterval(runOnce, every); timer.unref?.(); runOnce(); }, async stop() { clearInterval(timer); await running; } };
}

const EVERY = 30_000;
/** messages with a wrong signature: the first is written down at once, the rest counted here and added every half minute, however many come */
export function countFalse(worker, { every = EVERY, log = console } = {}) {
  let n = 0, last = 0, timer = null;
  const flush = () => { clearTimeout(timer); timer = null; const now = n; n = 0; last = Date.now(); return worker`select pay.false_messages(${now})`.catch((e) => { n += now; log.error?.('[payments] false messages:', e.code ?? e.name); }); };
  return () => { n++; if (timer) return; const wait = last + every - Date.now(); if (wait <= 0) { flush(); return; } timer = setTimeout(flush, wait); timer.unref?.(); };
}
