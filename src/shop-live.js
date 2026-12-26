/* Is what the shop site shows still what the server has? (รล-14) The store tells it how each load of the shop's data ended; the
   pages say so in one bar (src/apps/partner/live-bar.js) and it asks again by itself until the server answers.
   Free of the page and of the store, so a test can hold it */

/** no answer at all, or none from our server's own rules (those have a code and a status under 500) */
export const noAnswer = (e) => (e?.status ? e.status >= 500 : !e?.code || e.code === 'network');
/** did nobody at all answer for our server: no connection, or what stands in front of it said so (502, 503, 504)? A 500 is an answer: one
    account's data may be what is wrong, and the rest of the site works */
export const nobodyThere = (e) => noAnswer(e) && (!e?.status || [502, 503, 504].includes(e.status));
/** in what way: this device has no connection · our server answered that it is in trouble · nobody answered (either one) · signed out ·
    refused for another reason. null: a refusal that is no trouble with the connection (not this role's, not a member any more) */
export const whyOf = (e, online = true) => (e?.status === 401 ? 'signin' : e?.status === 403 ? null : !online ? 'offline' : e?.status >= 500 ? 'server' : noAnswer(e) ? 'unreachable' : 'failed');

const WAITS = [5, 5, 10, 10, 20];   // seconds until the next try; the last one goes on
export function shopLive({ again, online = () => true, now = () => Date.now(), later = setTimeout, stop = clearTimeout }) {
  const s = { at: null, why: null }, told = new Set();
  let timer = null, tries = 0;
  const tell = (back = false) => told.forEach((f) => f({ ...s, back }));
  const plan = () => { stop(timer); timer = null; if (s.why && s.why !== 'signin') timer = later(again, WAITS[Math.min(tries++, WAITS.length - 1)] * 1000); };
  return {
    now: () => ({ ...s }),
    on: (f) => { told.add(f); return () => told.delete(f); },
    /** the shop's data has all come: it is of this moment */
    good() { const back = !!s.why; s.at = now(); s.why = null; tries = 0; stop(timer); timer = null; if (back) tell(true); },
    /** it did not: what is on the screen stays, and is of the last time it did */
    bad(e) { const why = whyOf(e, online()); if (!why) return; const news = why !== s.why; s.why = why; plan(); if (news) tell(); },
  };
}
