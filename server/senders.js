/* The services that deliver outbox messages. Each sender is async (message, { key }) → the provider's message id,
   and throws on failure; an error marked .permanent (the provider refused it, sending again will not help) is not
   retried. Which senders exist depends on the keys in .env (see .env.example). */

import { BRAND } from '../src/data/brand.js';

/** Email through Resend (https://resend.com/docs/api-reference/emails/send-email). key = idempotency key. */
export const resend = ({ apiKey, from, replyTo, fetch = globalThis.fetch }) => async (msg, { key }) => {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', 'idempotency-key': key },
    body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html, ...(replyTo ? { reply_to: replyTo } : {}) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).slice(0, 300);
    /* 429: too fast or over quota · 409: the same key is still being sent · 5xx: theirs: all worth trying again */
    throw Object.assign(new Error(`Resend ${res.status} ${body}`), { permanent: res.status < 500 && ![408, 409, 429].includes(res.status) });
  }
  return (await res.json().catch(() => ({}))).id ?? null;
};

/** The senders this server has keys for: { 'email.': fn } now; 'sms.' once an SMS provider is chosen. */
export function sendersFromEnv(env = process.env) {
  const senders = {};
  if (env.RESEND_API_KEY) {
    if (!env.MAIL_FROM) throw new Error(`MAIL_FROM must be set with RESEND_API_KEY, e.g. "${BRAND} <no-reply@your-domain>"`);
    senders['email.'] = resend({ apiKey: env.RESEND_API_KEY, from: env.MAIL_FROM, replyTo: env.MAIL_REPLY_TO || undefined });
  }
  return senders;
}
