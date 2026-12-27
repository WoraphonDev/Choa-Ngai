/* What an app says when a request failed (createApp and createAdminApp onError): a refusal by its code; the database too long busy as 503 `busy`, which may be asked
   again; anything else as 500, with nothing of it told. Whoever opened a page, and not an address of the API, gets a page, in the language of its address;
   so does whoever comes back from Google or LINE, who begins again from the first page. */
import { BRAND } from '../../src/data/brand.js';
import { ApiError, fromDb } from './errors.js';

const SAY = {
  th: ['ระบบใช้เวลานานกว่าปกติ', 'ลองอีกครั้งในอีกสักครู่', 'ลองอีกครั้ง'],
  en: ['This is taking longer than usual', 'Please try again in a moment.', 'Try again'],
  zh: ['处理时间比平时长', '请稍后再试。', '重试'],
};
const AGAIN = {
  th: ['ต้องเริ่มเข้าสู่ระบบใหม่', 'การเข้าสู่ระบบครั้งก่อนใช้ต่อไม่ได้แล้ว กดปุ่มนี้เพื่อเริ่มใหม่', 'เข้าสู่ระบบ'],
  en: ['Please start signing in again', 'The last sign-in can no longer be used. Press the button to start again.', 'Sign in'],
  zh: ['请重新登录', '上次的登录已失效，请点击按钮重新开始。', '登录'],
};
const LINK = 'color:#c2410c', BUTTON = 'display:inline-block;padding:10px 20px;border-radius:10px;background:#c2410c;color:#fff;font-weight:600;text-decoration:none';
const pageOf = (say, langs, href, style) => `<!doctype html><html lang="${langs[0]}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${say[langs[0]][0]} · ${BRAND}</title></head>
<body style="margin:0;font:16px/1.6 system-ui,sans-serif;color:#2b2522;background:#f6f4f2"><main style="max-width:420px;margin:15vh auto;padding:0 20px">${langs.map((l) => `<section lang="${l}" style="margin-bottom:28px"><h1 style="font-size:20px;margin:0 0 4px">${say[l][0]}</h1><p style="margin:0 0 10px">${say[l][1]}</p><p style="margin:0"><a href="${href}" style="${style}">${say[l][2]}</a></p></section>`).join('')}</main></body></html>`;
export function troublePage(path, again = '') {
  const L = /^\/(th|en|zh)(?:\/|$)/.exec(path)?.[1]; return pageOf(SAY, L ? [L] : ['th', 'en', 'zh'], again, LINK);
}
/** Google or LINE sent somebody back with a sign-in that is over: the page they came back to, loaded again, or left open too long. Better Auth's own
    page for it (/api/auth/error) is in English and leads nowhere, so this one is given in its place. → null when it is about something else */
const OVER = ['state_mismatch', 'state_not_found', 'state_invalid'];
export const signInAgain = (c, signIn) => {
  if (c.req.path !== '/api/auth/error' || !OVER.includes(c.req.query('error'))) return null;
  c.header('cache-control', 'no-store'); return c.html(pageOf(AGAIN, ['th', 'en', 'zh'], signIn, BUTTON), 400);
};
export const answerTrouble = (log) => (e, c) => {
  const err = e instanceof ApiError ? e : fromDb(e), auth = c.req.path.startsWith('/api/auth/'), back = /^\/api\/auth\/(callback|error)(\/|$)/.test(c.req.path), page = back || (!c.req.path.startsWith('/api/') && !c.req.path.startsWith('/uploads/'));
  if (!err) log.error?.(e);
  if (err?.code === 'busy') { c.header('retry-after', '3'); log.warn?.(`[busy] ${c.req.method} ${c.req.routePath ?? ''} ${e.code ?? ''}`); }
  if (page && (!err || err.status >= 500)) { c.header('cache-control', 'no-store'); return c.html(troublePage(c.req.path, back ? '/' : ''), err ? err.status : 500); }
  const code = err?.code ?? 'server_error'; return c.json({ error: code, ...(auth && { code, message: code }), ...err?.extra }, err?.status ?? 500);   // Better Auth's own client reads `code`
};
