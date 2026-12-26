/* Two pieces of work that wait for each other: the database ends one of them, all of it taken back (40P01, or 40001), and it is done again at once, three times at
   most, after a short wait that is not the same for both. For work inside the database alone: never around a request to somebody else, which has been made by then.
   So is one that met a new column (0A000, once for each question a connection has asked before a migration ran): taken back whole too.
   A connection that broke is another matter: whether that was committed is not known, and it is not done again here. */
const CLASH = ['40P01', '40001'];
export const clashed = (e) => CLASH.includes(e?.code) || (e?.code === '0A000' && e.routine === 'RevalidateCachedQuery');
export async function again(fn, times = 3) {
  for (let n = 1; ; n++) {
    try { return await fn(); } catch (e) { if (!clashed(e) || n > times) throw e; }
    await new Promise((ok) => { setTimeout(ok, 5 + Math.random() * 40 * n); });
  }
}
