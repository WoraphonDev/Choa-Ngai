/* What a trial machine (SITE_KIND=trial, lib/site-kind.js) does otherwise than the real one: its letters go to the addresses it is told and nowhere
   else, and its pages say what it is (src/trial-site.js). Asked at start; both servers. */
import { isTrialPage } from '../../src/trial-site.js';
import { siteKind } from './site-kind.js';

const KEY = 'TRIAL_MAIL_TO';
const ONE = /^[^\s@,<>"]*@[a-z0-9-]+(\.[a-z0-9-]+)+$/;
/** TRIAL_MAIL_TO → the addresses, and the domains (as @example.com), a trial machine may write to. Not set: nobody */
export function trialMailTo(env = process.env) {
  const all = String(env[KEY] || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!all.every((x) => ONE.test(x))) throw new Error(`${KEY} must be email addresses or @domains with commas between them`);
  return all;
}
/** at start: the setting where it does not belong, or one that cannot be read */
export function checkTrial(env = process.env) {
  if (!String(env[KEY] || '').trim()) return;
  if (siteKind(env) === 'real') throw new Error(`${KEY} is for a trial machine only (SITE_KIND=trial): the server does not start on the real site with it`);
  trialMailTo(env);
}
/** the senders (senders.js) of this machine: on a trial one every email passes here first. One that may not go is given up at once, and its row in
    sys.outbox says why. There is a sender without a key for one as well: what waited would otherwise go the day the key is put in */
export function trialSenders(senders, env = process.env) {
  if (siteKind(env) !== 'trial') return senders;
  const may = new Set(trialMailTo(env)), send = senders['email.'], no = (why) => { throw Object.assign(new Error(why), { permanent: true }); };
  return { ...senders, 'email.': async (msg, opts) => {
    const to = String(msg.to ?? '').trim().toLowerCase();
    if (!ONE.test(to) || to.startsWith('@') || !(may.has(to) || may.has(to.slice(to.indexOf('@'))))) no(`not sent: a trial machine, and the address is not in ${KEY}`);
    if (!send) no('not sent: a trial machine without RESEND_API_KEY');
    return send(msg, opts);
  } };
}
/** at start: are the pages those of this kind of machine? A trial site that does not say so, or the real one that says it is a trial, does not open */
export function checkPages(html, env = process.env) {
  const kind = siteKind(env);
  if (kind === 'trial' && !isTrialPage(html)) throw new Error('The pages were built without SITE_KIND=trial, so they do not say that this is a trial site: the server does not start. Build them again (deploy/README.md)');
  if (kind === 'real' && isTrialPage(html)) throw new Error('The pages were built for a trial site (SITE_KIND=trial): the server does not start on the real one. Build them again without it');
}
