/* What a trial machine (SITE_KIND=trial, server/lib/site-kind.js) has on every page and on no other machine: a bar at the very top that says it is
   not the real site. It is written into the pages when they are built (vite.config.js), and not by the app: so the pages the server writes for search
   engines (made from the built one), the page for an address that is not there and the picture guide have it too, and it shows with the API away
   and before any script has run. There is no way to close it. A page built without it has nothing of this file in it.
   The three languages are all in the page; the page's own language says which one is seen. */
export const TRIAL_WORDS = {
  th: 'เว็บทดลอง ข้อมูลสมมติ ไม่มีการเช่าจริงและไม่มีเงินจริง',
  en: 'Test site. Made-up data, no real rentals and no real money',
  zh: '测试网站。数据均为虚构，没有真实租车，也没有真实付款',
};
const MARK = 'data-site="trial"';
/** was this page built for a trial machine? */
export const isTrialPage = (html) => /<html [^>]*data-site="trial"/.test(html) && html.includes('<div class="trial-bar"');

/* the apps leave room at the top by --gk-safe-t, made for a phone's notch: the bar, the side bar, drawers and full screens all start below it.
   The rest of the rules: pages that are not the apps', and what stands still at a distance of its own from the top */
const STYLE = `<style>
:root[${MARK}] { --trial-h: 28px; --gk-safe-t: calc(var(--trial-h) + env(safe-area-inset-top, 0px)); scroll-padding-top: var(--gk-safe-t); }
@media (max-width: 480px) { :root[${MARK}] { --trial-h: 40px; } }
.trial-bar { position: fixed; inset: 0 0 auto; z-index: 2147483000; box-sizing: border-box; height: var(--gk-safe-t); padding: env(safe-area-inset-top, 0px) 12px 0; display: flex; align-items: center; justify-content: center;
  background: #fde047; color: #1d1f24; font: 700 13px/16px Anuphan, 'Plus Jakarta Sans', system-ui, sans-serif; text-align: center; text-wrap: balance; }
.trial-bar [lang] { display: none; }
html:not(:lang(th)):not(:lang(zh)) .trial-bar [lang=en], html:lang(th) .trial-bar [lang=th], html:lang(zh) .trial-bar [lang=zh] { display: inline; }
[${MARK}] body:not(:has(#app)) { padding-top: var(--gk-safe-t); }
[${MARK}] .cn-ssr { padding-top: calc(24px + var(--gk-safe-t)); }
[${MARK}] :is(.cn-results__main, .cn-help__side) { top: calc(84px + var(--gk-safe-t)); }
[${MARK}] .cn-subnav { top: calc(70px + var(--gk-safe-t)); }
[${MARK}] :is(.cn-shp__card, .cn-aud__facets, .toc) { top: calc(16px + var(--gk-safe-t)); }
</style>`;
const BAR = `<div class="trial-bar" role="note">${Object.entries(TRIAL_WORDS).map(([l, text]) => `<span lang="${l}">${text}</span>`).join('')}</div>`;

/** a built page → the same page for a trial machine. One that has it already stays as it is; one it does not fit into stops the build */
export function forTrial(html) {
  if (isTrialPage(html)) return html;
  const out = html.replace(/<html lang="[^"]*"/, (m) => `${m} ${MARK}`)
    .replace('</head>', () => `${/<meta name="robots"/.test(html) ? '' : '<meta name="robots" content="noindex, nofollow">\n'}${STYLE}\n</head>`)
    .replace(/<body[^>]*>/, (m) => `${m}\n${BAR}`);
  if (!isTrialPage(out) || !out.includes(STYLE)) throw new Error('a page of the trial site has no place for the bar that says so');
  return out;
}

/** for Caddy (deploy/Caddyfile imports it when it is there): said with every answer, whoever makes it. Twice: at once, for an answer Caddy ends by
    itself, and last of all, over what the API said */
export const TRIAL_CADDY = `# made by npm run build with SITE_KIND=trial (src/trial-site.js)
header X-Robots-Tag "noindex, nofollow"
header >X-Robots-Tag "noindex, nofollow"
`;
export const TRIAL_ROBOTS = 'User-agent: *\nDisallow: /\n';
