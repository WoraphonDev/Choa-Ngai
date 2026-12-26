/* Is there something typed on this page that has not been saved? Asked before switching shops, which loads the page again.
   A field counts when the person changed it and it is still there with another value than it had: a page that saved draws its
   form again, with new fields. Fields that save themselves, a search and a calculator stand in no form and do not count.
   A choice made with buttons counts by the save button beside it: it is marked, and a page that saved has a new one. */
const FIELD = 'input, textarea, select', BOX = 'form, .cn-hand, .gk-modal, .gk-drawer, .gk-pop';
const PICK = '[aria-pressed], [aria-checked], [role="radio"], [role="switch"], .gk-seg button, .gk-step button';
const was = new WeakMap(), touched = new Set(), waiting = new Set();

const valueOf = (el) => (el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : el.type === 'file' ? String(el.files?.length || 0) : el.value);
const firstOf = (el) => (el.type === 'checkbox' || el.type === 'radio' ? String(el.defaultChecked) : el.type === 'file' ? '0'
  : el.tagName === 'SELECT' ? ([...el.options].find((o) => o.defaultSelected) || el.options[0])?.value ?? '' : el.defaultValue);
const counts = (el) => el.matches?.(FIELD) && el.type !== 'search' && (el.tagName === 'TEXTAREA' || !!el.closest(BOX));
const markSave = (el) => { const save = el.closest?.(`${BOX}, .gk-view`)?.querySelector('[data-save]'); if (save && !save.contains(el)) waiting.add(save); };

export function watchUnsaved(doc = document) {
  doc.addEventListener('focusin', (e) => { const el = e.target; if (counts(el) && !was.has(el)) was.set(el, valueOf(el)); }, true);
  const typed = (e) => { const el = e.target; if (el.type === 'search') return; markSave(el); if (!counts(el)) return; if (!was.has(el)) was.set(el, firstOf(el)); touched.add(el); };
  doc.addEventListener('input', typed, true);
  doc.addEventListener('change', typed, true);
  doc.addEventListener('click', (e) => { const b = e.target.closest?.(PICK); if (b) markSave(b); }, true);
}

export function hasUnsaved() {
  for (const el of touched) if (!el.isConnected) touched.delete(el);
  for (const el of waiting) if (!el.isConnected) waiting.delete(el);
  return [...touched].some((el) => valueOf(el) !== was.get(el)) || [...waiting].some((b) => !b.disabled);
}
