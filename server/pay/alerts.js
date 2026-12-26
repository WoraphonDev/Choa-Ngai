/* The team hears of what needs them (KickRent spec 3.13 no. 6; 0125): the database writes each matter down in the transaction it happens in (pay.team_alerts), once, and
   puts what waits of a kind into one email and one line in the bell for every admin (pay.send_alerts). Called by the runner at the end of each round, and here by the
   sweep that runs on every machine, so that it is told too when the runner itself is what is stuck. */

/** → how many emails there are to send. pay: the provider, or null: then there is no runner to be quiet */
export async function tellAdmins(worker, pay = null) {
  if (pay) await worker`select pay.runner_quiet(${pay.mode})`;
  return (await worker`select pay.send_alerts() as n`)[0].n;
}

const EVERY = 30_000;
/** messages with a wrong signature: the first is written down at once, the rest counted here and added every half minute, however many come */
export function countFalse(worker, { every = EVERY, log = console } = {}) {
  let n = 0, last = 0, timer = null;
  const flush = () => { clearTimeout(timer); timer = null; const now = n; n = 0; last = Date.now(); return worker`select pay.false_messages(${now})`.catch((e) => { n += now; log.error?.('[payments] false messages:', e.code ?? e.name); }); };
  return () => { n++; if (timer) return; const wait = last + every - Date.now(); if (wait <= 0) { flush(); return; } timer = setTimeout(flush, wait); timer.unref?.(); };
}
