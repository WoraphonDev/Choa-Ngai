/* pages the server writes for search engines (server/seo.js): its text stays hidden until the app has drawn its own
   page, so there is no flash of a second layout; if the app has not started after 6 s, the text shows after all.
   Not at / with another page of the app behind the # (/#/trips/…, the links in our emails): the text there is the home
   page's, not the one asked for, so a slow start shows nothing rather than the wrong page */
document.documentElement.classList.add('cn-js');
setTimeout(function () {
  if (location.pathname === '/' && /^#\/./.test(location.hash) && !/^#\/home(\?|$)/.test(location.hash)) return;
  if (document.querySelector('#app > .cn-ssr')) document.documentElement.classList.remove('cn-js');
}, 6000);
