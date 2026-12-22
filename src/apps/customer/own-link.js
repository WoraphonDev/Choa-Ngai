/* where a bell row may lead: a page of this site ('#/trips/…') or a path on it ('/partner/#/…'). Read the way the browser
   will read it (new URL drops tabs and line breaks, so '/\t/evil.test' is '//evil.test'): only our own origin, else
   nothing (FIX-24) */
export function ownLink(link, origin = location.origin) {
  const raw = String(link ?? '').trim();
  if (!raw) return null;
  if (raw.startsWith('#')) return { hash: raw };
  let u; try { u = new URL(raw, origin); } catch { return null; }
  if (u.origin !== origin) return null;
  return raw.startsWith('/') ? { path: u.pathname + u.search + u.hash } : { hash: raw };
}
