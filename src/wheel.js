/* A number box never changes under the mouse wheel. The browsers step the one being typed in when the page is scrolled with the
   pointer on it: 12000 on a meter was saved as 11999. A box that is read-only is not stepped and lets the page scroll, so it is
   read-only while the browser handles that one turn of the wheel, and itself again right after: it keeps its focus, what is
   typed and where the caret is, and no event of its own is sent. The arrow keys, + and −, typing and pasting are not touched.
   Loaded once by apps/shell.js, for the customer site, the shop's app and the back office. */
export function calmNumbers(root) {
  let held = null;
  const free = () => { if (held) { held.readOnly = false; held = null; } };
  root.addEventListener('wheel', (e) => {
    const box = e.target;
    if (box?.tagName !== 'INPUT' || box.type !== 'number' || box.readOnly || box !== box.ownerDocument.activeElement) return;
    free();   // on a busy machine the wheel can reach another box before the timer of the first: that one is let go now, not left read-only
    held = box; box.readOnly = true;
    setTimeout(free, 0);   // after the browser's own answer to this event
  }, { capture: true, passive: true });   // before any other listener, and never in the way of scrolling
  /* a key can come before that timer while a trackpad is still gliding: it finds the box as it was, so no digit is lost */
  root.addEventListener('keydown', free, { capture: true });
}
if (typeof window !== 'undefined') calmNumbers(window);
