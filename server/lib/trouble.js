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
export function troublePage(path, again = '') {
  const L = /^\/(th|en|zh)(?:\/|$)/.exec(path)?.[1], langs = L ? [L] : ['th', 'en', 'zh'];
  return `<!doctype html><html lang="${langs[0]}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${SAY[langs[0]][0]} · ${BRAND}</title></head>
<body style="margin:0;font:16px/1.6 system-ui,sans-serif;color:#2b2522;background:#f6f4f2"><main style="max-width:420px;margin:15vh auto;padding:0 20px">${langs.map((l) => `<section lang="${l}" style="margin-bottom:28px"><h1 style="font-size:20px;margin:0 0 4px">${SAY[l][0]}</h1><p style="margin:0 0 10px">${SAY[l][1]}</p><p style="margin:0"><a href="${again}" style="color:#c2410c">${SAY[l][2]}</a></p></section>`).join('')}</main></body></html>`;
}
export const answerTrouble = (log) => (e, c) => {
  const err = e instanceof ApiError ? e : fromDb(e), auth = c.req.path.startsWith('/api/auth/'), back = /^\/api\/auth\/(callback|error)(\/|$)/.test(c.req.path), page = back || (!c.req.path.startsWith('/api/') && !c.req.path.startsWith('/uploads/'));
  if (!err) log.error?.(e);
  if (err?.code === 'busy') { c.header('retry-after', '3'); log.warn?.(`[busy] ${c.req.method} ${c.req.routePath ?? ''} ${e.code ?? ''}`); }
  if (page && (!err || err.status >= 500)) { c.header('cache-control', 'no-store'); return c.html(troublePage(c.req.path, back ? '/' : ''), err ? err.status : 500); }
  const code = err?.code ?? 'server_error'; return c.json({ error: code, ...(auth && { code, message: code }), ...err?.extra }, err?.status ?? 500);   // Better Auth's own client reads `code`
};
