/* Which of the three web apps this page is. The shop's says so itself (<html data-app="partner"> in partner/index.html):
   it opens at / on its own address (PARTNER_URL) and at /partner/ on a developer's machine, so the path does not tell. */
const page = typeof document !== 'undefined' && typeof location !== 'undefined';
export const PARTNER = page && document.documentElement.dataset.app === 'partner';
export const ADMIN = page && /^\/admin(\/|$)/.test(location.pathname);
