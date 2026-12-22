/* the guide page's behaviour; a file of its own because the site's CSP runs no script written into a page */
/* a screen that fails to load (a busy moment on the server) tries again, up to 4 times, waiting a little longer each time */
const retry = (img) => { const n = +(img.dataset.try || 0); if (n >= 4) return; img.dataset.try = n + 1; const base = img.getAttribute('src').split('?')[0]; setTimeout(() => { img.src = base + '?r=' + (n + 1); }, 800 * (n + 1)); };
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG' && e.target.closest('.shot')) retry(e.target); }, true);
document.querySelectorAll('.shot img').forEach((img) => { if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) retry(img); });
/* tap a screen: open it large in place (no jump); Esc or × closes */
const dlg = document.querySelector('dialog.zoom'), big = dlg.querySelector('img');
document.addEventListener('click', (e) => { const b = e.target.closest('[data-zoom]'); if (!b) return; big.src = b.querySelector('img').currentSrc || b.dataset.zoom; big.alt = b.querySelector('img').alt; dlg.showModal(); });
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
/* contents: mark the chapter on screen; on phones the list starts closed */
const toc = document.querySelector('details.toc-m');
if (matchMedia('(max-width:1079px)').matches) toc.open = false;
toc.addEventListener('click', (e) => { if (e.target.closest('a') && matchMedia('(max-width:1079px)').matches) toc.open = false; });
const links = new Map([...document.querySelectorAll('.toc a')].map((a) => [a.getAttribute('href').slice(1), a]));
const io = new IntersectionObserver((es) => es.forEach((en) => { if (!en.isIntersecting) return; links.forEach((a) => a.classList.remove('is-on')); links.get(en.target.id)?.classList.add('is-on'); }), { rootMargin: '-20% 0px -70% 0px' });
document.querySelectorAll('section[id]').forEach((s) => io.observe(s));
