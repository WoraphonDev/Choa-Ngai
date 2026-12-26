/* Something to read before pressing again ("we are not sure it went through, look in My bookings"), as a box in the page instead of a
   toast that is gone before it is read: by the button until the next press, or at the top of the page opened next until it is left. */
import { esc, icon } from './ui.js';
import { T } from './i18n.js';

export const MY_BOOKINGS = () => ({ href: '#/trips/upcoming', text: T('ไปที่การจองของฉัน') });
const noteHTML = (text, link) => `<div class="cn-warnbox cn-staynote" role="alert">${icon('alert')}<span>${esc(text)}${link ? ` <a href="${esc(link.href)}">${esc(link.text)}</a>` : ''}</span></div>`;

/* the whole foot of a drawer or window, the row it stands in on a page, or the button itself */
const rowOf = (button) => button.closest('.gk-drawer__foot, .gk-modal__foot') || button.closest('.cn-book__next') || button;
/** just before the button (or its row) → take it away. One at a time by a button */
export function noteBy(button, text, link) {
  const at = rowOf(button);
  offNote(button);
  at.insertAdjacentHTML('beforebegin', noteHTML(text, link));
  const box = at.previousElementSibling; box.scrollIntoView?.({ block: 'nearest' });
  return () => box.remove();
}
export function offNote(button) { const at = rowOf(button); if (at.previousElementSibling?.matches('.cn-staynote')) at.previousElementSibling.remove(); }

let waiting = null;   // { path, html }
/** on the page at `path` ('trips/1234.567.890'), each time it is drawn, until another is opened */
export function noteOn(path, notes) { waiting = { path, html: notes.map(([text, link]) => noteHTML(text, link)).join('') }; }
/** the shell draws a page (apps/shell.js) */
export function drawNote(el, path) {
  if (!waiting) return;
  if (String(path).split('?')[0] !== waiting.path) { waiting = null; return; }
  el.insertAdjacentHTML('afterbegin', waiting.html);
}
