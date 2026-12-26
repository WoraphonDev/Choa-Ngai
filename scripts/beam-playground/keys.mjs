/* The keys of Beam's trial system (Playground) on this computer: kept outside the repository, readable by its owner alone, and taken only once Beam's trial system has
   said that they are its own. A key of the real system is never kept (tryKeys). Nothing here prints one, and no error has one in it. */
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beamSettings, createBeam } from '../../server/pay/beam.js';
import { PayError } from '../../server/pay/errors.js';

export const homeOf = (env = process.env) => env.KICKRENT_HOME || join(homedir(), '.kickrent');
export const fileOf = (env) => join(homeOf(env), 'beam-playground.env');
const NAMES = { merchantId: 'BEAM_MERCHANT_ID', apiKey: 'BEAM_API_KEY', webhookKey: 'BEAM_WEBHOOK_KEY' };
/** as it was copied: spaces, line ends and marks nobody sees around it are not part of it */
export const tidy = (x) => String(x ?? '').replace(/[\s\u200b-\u200f\u2028-\u202f\u2060\ufeff]/g, '');
/** which of them does not even look like one: 'merchantId', 'apiKey', 'webhookKey' or null */
export function odd(k) {
  const { problems } = beamSettings({ BEAM_MERCHANT_ID: k.merchantId, BEAM_API_KEY: k.apiKey, BEAM_WEBHOOK_KEY: k.webhookKey || Buffer.alloc(32, 1).toString('base64') });
  return Object.keys(NAMES).find((n) => problems.some((p) => p.startsWith(`${NAMES[n]} `))) ?? null;
}

/** → { merchantId, apiKey, webhookKey (may be '') }, or null when there are none */
export function readKeys(env = process.env) {
  const file = fileOf(env); if (!existsSync(file)) return null;
  if (!lstatSync(file).isFile()) throw new Error(`${file} is not a plain file`);
  chmodSync(file, 0o600);
  const said = Object.fromEntries(readFileSync(file, 'utf8').split('\n').map((l) => /^([A-Z_]+)=(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], tidy(m[2])]));
  const k = Object.fromEntries(Object.entries(NAMES).map(([n, name]) => [n, said[name] ?? '']));
  return k.merchantId && k.apiKey && !odd(k) ? k : null;
}
export function saveKeys(k, env = process.env) {
  if (odd(k)) throw new Error(`${odd(k)} does not look right`);
  const dir = homeOf(env), file = fileOf(env), part = `${file}.${process.pid}`;
  mkdirSync(dir, { recursive: true, mode: 0o700 }); chmodSync(dir, 0o700);
  if (existsSync(file) && !lstatSync(file).isFile()) throw new Error(`${file} is not a plain file`);
  rmSync(part, { force: true });
  writeFileSync(part, `# กุญแจของระบบทดลอง Beam (Playground) เท่านั้น · ห้ามส่งให้ใคร\nBEAM_MODE=playground\n${Object.entries(NAMES).map(([n, name]) => `${name}=${k[n] ?? ''}`).join('\n')}\n`, { mode: 0o600, flag: 'wx' });
  renameSync(part, file);
}
export const removeKeys = (env = process.env) => { const had = existsSync(fileOf(env)); rmSync(fileOf(env), { force: true }); return had; };

/** are these the trial system's? Asked with a list of what moved, one row of it: no money moves by that, on either system.
    → { ok: true } or { ok: false, why }: live (they open the real system) · wrong (neither knows them) · unsure (not the trial system's, and the real one could not be asked) ·
      not_allowed · account · busy · no_answer · strange */
export async function tryKeys({ merchantId, apiKey }, { fetch = globalThis.fetch, timeoutMs } = {}) {
  const ask = async (mode) => {
    try { await createBeam({ mode, merchantId, apiKey, fetch, timeoutMs }).transactions({ limit: 1 }); return 'yes'; } catch (e) {
      if (!(e instanceof PayError)) return 'strange';
      if (e.code === 'bad_answer') return 'yes';   // it let us in; what it said is the trial's own business
      return { INVALID_CREDENTIALS_ERROR: 'no', NO_PERMISSION_ERROR: 'not_allowed', OPERATION_NOT_ALLOWED_ERROR: 'not_allowed', MERCHANT_STATUS_INVALID_ERROR: 'account', TOO_MANY_REQUESTS_ERROR: 'busy' }[e.code]
        ?? (['timeout', 'no_answer', 'server_error'].includes(e.code) ? 'no_answer' : 'strange');
    }
  };
  const trial = await ask('playground'); if (trial === 'yes') return { ok: true };
  if (trial !== 'no') return { ok: false, why: trial };
  const real = await ask('live');   // only to say which it is: either way it is not kept
  return { ok: false, why: real === 'no' ? 'wrong' : ['yes', 'not_allowed', 'account'].includes(real) ? 'live' : 'unsure' };
}
