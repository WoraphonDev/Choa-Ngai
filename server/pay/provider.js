/* Who takes and gives back the booking fee, and what every one of them must be able to do (KickRent spec 3.13, 3.15). The
   rest of the server knows these commands and never the provider: that is beam.js alone.
     createLink({ reference, key, amount, expiresAt, description, returnUrl })   → { linkId, url }   url is left out of anything printed
     readLink(linkId)                             → { linkId, status, amount, reference, expiresAt }
     disableLink(linkId, { key })                 → { accepted: true }   asked for: readLink says when it is so
     chargesOf({ linkId } or { reference })       → every try at paying: { charges: [{ chargeId, status, amount, reference, linkId, method, refundable, paidAt, failureCode }], paid, unread, doubtful }
       paid        'yes', 'no', or 'unknown': the only word on whether money came in. "no" is never said while a row is doubtful, so an empty
                   list of payments alone means nothing
       doubtful    how many rows say that money came in, or do not say, and cannot be read: with "yes" too there may be more. A person looks
       unread      how many could not be read and say themselves that nothing came in by them (still waiting, or failed)
     refund({ chargeId, amount, refundId, key, asked })  → { providerRefundId }   asked for, not done. asked: when leave to send it was asked for
                                                  (Date.now()): more than seconds ago by the time it would go, and it does not go: retry, allowed_too_long_ago
     readRefund(providerRefundId)                 → { providerRefundId, status, chargeId, amount, refundId, failureCode }
     transactions({ reference, offset, limit })   → { rows, total, unread }   unread: how many of this page could not be read. With any, nothing may be
                                                  concluded from what is not there
     readCharge(chargeId)                         → one of them as chargesOf has it
     movesOf({ chargeId })                        → { rows, unread, seen }   all that moved for one payment that has no link of ours. seen: the payment itself is
                                                  there; unless it is, nothing may be concluded
     readWebhook({ body, headers })               → { event, … } of a message with a right signature
   and they carry two words of their own, provider and mode, for what is written down about them.
   Amounts are satang; reference and refundId are our own ids, and come back with what they were sent with.
   key: against doing it twice. The caller makes it and writes it down before asking. No command makes one, and none asks
   twice by itself.

   What goes wrong is a PayError, of one of four kinds:
     retry      it was not done, and may be asked again with the same key
     refused    this request was not done and will not be. It speaks of this request alone: when an earlier one with the same key
                ended as unknown, that one may still have been done
     waiting    something before it is not over yet: later
     unknown    it may have been done. Never taken for a failure: look for it before asking anything new */
import { siteKind } from '../lib/site-kind.js';
import { beamSettings, createBeam } from './beam.js';

export { PayError } from './errors.js';
export const COMMANDS = ['createLink', 'readLink', 'disableLink', 'chargesOf', 'refund', 'readRefund', 'transactions', 'readCharge', 'movesOf', 'readWebhook'];
const NAMES = ['beam', 'beam-mock'];
const text = (env, key) => String(env[key] || '').trim();

/** what is wrong with the settings for a provider, in words that never hold a value. FEE_PAYMENTS empty or "simulate": none is asked for */
export function payProblems(env = process.env) {
  const name = text(env, 'FEE_PAYMENTS'), kind = siteKind(env), mode = text(env, 'BEAM_MODE');
  if (!name || name === 'simulate') return [];
  if (!NAMES.includes(name)) return ['FEE_PAYMENTS names a provider that is not known'];
  if (kind === 'unknown') return ['SITE_KIND does not say what kind of machine this is'];
  if (name === 'beam-mock') return [...(kind === 'dev' ? [] : ['FEE_PAYMENTS=beam-mock is for a developer\'s machine only']), ...(mode ? ['BEAM_MODE must be empty with beam-mock'] : [])];
  const out = [];
  if (!['playground', 'live'].includes(mode)) out.push('BEAM_MODE must be playground or live');
  else if (mode === 'live' && kind !== 'real') out.push('BEAM_MODE=live is for the real site only');
  else if (mode === 'playground' && kind === 'real') out.push('BEAM_MODE must be live on the real site (a trial machine says SITE_KIND=trial)');
  return [...out, ...beamSettings(env).problems];
}

/** the provider the settings name, or null when they name none. Throws when they are wrong: money is never taken on a guess.
    fetch: how it reaches the provider (tests hand in their own) · mock: a pretend Beam to use instead of a new one */
export async function payProvider(env = process.env, { fetch = globalThis.fetch, mock = null, timeoutMs } = {}) {
  const name = text(env, 'FEE_PAYMENTS'), problems = payProblems(env);
  if (problems.length) throw new Error(`The payment provider is not opened: ${problems.join(' · ')}`);
  if (!NAMES.includes(name)) return null;
  let made;
  if (name === 'beam-mock') {
    /* only here, and only on a developer's machine: the image of the real site does not even have the file (Dockerfile) */
    const pretend = mock ?? (await import('../../mock-beam/core.js')).createMockBeam();
    made = createBeam({ mode: 'mock', ...pretend.settings, fetch: pretend.fetch, timeoutMs });
  } else made = createBeam({ mode: text(env, 'BEAM_MODE'), ...beamSettings(env).settings, fetch, timeoutMs });
  const missing = COMMANDS.filter((c) => typeof made[c] !== 'function');
  if (missing.length) throw new Error(`The payment provider cannot do: ${missing.join(', ')}`);
  return made;
}
