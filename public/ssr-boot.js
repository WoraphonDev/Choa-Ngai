/* pages the server writes for search engines (server/seo.js): its text stays hidden until the app has drawn its own
   page, so there is no flash of a second layout; if the app has not started after 6 s, the text shows after all */
document.documentElement.classList.add('cn-js');
setTimeout(function () { if (document.querySelector('#app > .cn-ssr')) document.documentElement.classList.remove('cn-js'); }, 6000);
