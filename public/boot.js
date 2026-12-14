/* before first paint, on every page (index.html, partner/, admin/): the theme and sidebar state the shell keeps.
   A file, not an inline <script>, so the Content-Security-Policy can allow scripts from this site only (vite.config.js) */
try {
  const t = localStorage.getItem('choungang:theme'); if (t) document.documentElement.dataset.theme = t;
  const p = localStorage.getItem('choungang:pinned'); if (p === '0' || (p === null && innerWidth < 1280)) document.documentElement.classList.add('gk-is-rail');
} catch {}
