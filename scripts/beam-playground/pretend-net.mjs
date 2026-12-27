/* Loaded before the server by the rehearsal alone (npm run beam:playground -- --mock): what would go to Beam's trial system goes to the pretend one beside it
   (pretend.mjs), and to nobody else. The server itself is the real one, unchanged. */
const TRIAL = 'https://playground.api.beamcheckout.com', at = process.env.BEAM_PRETEND_AT;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(at ?? '')) throw new Error('BEAM_PRETEND_AT must be an address on this computer');
const real = globalThis.fetch;
globalThis.fetch = (url, init) => (String(url).startsWith(`${TRIAL}/`) ? real(at + String(url).slice(TRIAL.length), init) : Promise.reject(new TypeError('fetch failed')));
