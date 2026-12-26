/* Maps: MapLibre GL JS on OpenStreetMap data (the choice in KheePai's ARCHITECTURE.md). The library (about 1 MB) is
   fetched the first time a map is opened. The demo reads vector tiles from OpenFreeMap, which needs no key; for
   production host one Protomaps file yourself and change STYLE here. */
import { t } from './i18n.js';

const STYLE = { light: 'https://tiles.openfreemap.org/styles/positron', dark: 'https://tiles.openfreemap.org/styles/dark' };

let lib = null;
async function load() {
  if (!lib) {
    lib = Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl-worker.mjs?url'), import('maplibre-gl/dist/maplibre-gl.css')])
      .then(([gl, worker]) => { gl.setWorkerUrl?.(worker.default); return gl; })
      .catch((e) => { lib = null; throw e; });   // a failed download is tried again the next time a map opens
  }
  return lib;
}
const dark = () => document.documentElement.dataset.theme === 'dark';
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* the pin: a drop with its point at the bottom centre, where the place is */
const DROP = '<svg viewBox="0 0 28 36" aria-hidden="true"><path d="M14 34.5S25.5 22.4 25.5 13.6a11.5 11.5 0 1 0-23 0C2.5 22.4 14 34.5 14 34.5Z"/><circle cx="14" cy="13.6" r="4.4"/></svg>';

/** Is a point [lat, lng] inside an area { w, s, e, n }? */
export const inArea = (at, a) => !a || (at[0] >= a.s && at[0] <= a.n && at[1] >= a.w && at[1] <= a.e);

/**
 * A map of points: a label on each (a price), or a plain pin with shape: 'pin' (a place, as on a hotel's own map).
 * The centre (the landmark distances are measured from) is a small pin; its name opens on a click.
 * shopMap(el, { points: [{ id, at: [lat, lng], label, shape, title, html (pop-up), tone }], centre: { at, name }, zoom, interactive,
 *               cooperative: false lets the wheel zoom at once (a map that fills the window),
 *               pad: extra room to keep clear when fitting ({ bottom: 180 } or a function, for things drawn over the map),
 *               onPick(id), onMove(area { w, s, e, n }): after the person drags or zooms the map (not after fit) })
 * → Promise<{ setPoints(points, { fit }), fit(), highlight(id | null), open(id), area(), destroy() }>.
 * Rejects when the map cannot start (no WebGL, no network, the map's own server not answering).
 */
export async function shopMap(el, { points = [], centre = null, zoom = 13, interactive = true, cooperative = true, pad = {}, onPick, onMove } = {}) {
  el.querySelector('.cn-map__fail')?.remove();
  el.classList.add('cn-map', 'is-loading');
  const gl = await load();
  if (!el.isConnected) throw new Error('gone');
  let style = dark() ? STYLE.dark : STYLE.light;
  const map = new gl.Map({
    container: el, style, center: (points[0]?.at || centre?.at || [13.75, 100.5]).slice().reverse(), zoom,
    interactive, attributionControl: { compact: true }, cooperativeGestures: interactive && cooperative, dragRotate: false, pitchWithRotate: false,
  });
  /* without its style there is nothing to show under the pins: say so, rather than wait for good. A tile that fails later is no matter. */
  try {
    await new Promise((ok, no) => { const late = setTimeout(() => no(new Error('map timeout')), 15000), end = (f) => (e) => { clearTimeout(late); f(e?.error || e); }; map.once('style.load', end(ok)); map.once('error', end(no)); });
  } catch (e) { map.remove(); throw e; }
  if (!el.isConnected) { map.remove(); throw new Error('gone'); }
  if (interactive) map.addControl(new gl.NavigationControl({ showCompass: false }), 'top-right');
  const markers = new Map();
  let popup = null, dock = null, lit = null, now = [];
  const area = () => { const b = map.getBounds(); return { w: b.getWest(), s: b.getSouth(), e: b.getEast(), n: b.getNorth() }; };
  const shut = () => { popup?.remove(); popup = null; dock?.remove(); dock = null; };
  /* what a pin opens. On a wide map it floats over the pin; on a narrow one (a phone) a card that wide would run off
     the map, so it docks along the lower edge instead. */
  const say = (at, html, offset) => {
    shut();
    if (el.clientWidth < 520) {
      dock = document.createElement('div'); dock.className = 'cn-map__pop cn-map__dock';
      dock.innerHTML = `${html}<button type="button" class="cn-map__dockx" aria-label="ปิด">×</button>`;
      dock.querySelector('.cn-map__dockx').addEventListener('click', shut);
      el.append(dock);
      /* keep the pin it belongs to in sight, above the card */
      const y = map.project([at[1], at[0]]).y, room = el.clientHeight - dock.offsetHeight - 20;
      if (y > room) map.panBy([0, y - room + 24], { duration: 300 });
      return;
    }
    popup = new gl.Popup({ offset, closeButton: true, maxWidth: '340px', className: 'cn-map__pop' }).setLngLat([at[1], at[0]]).setHTML(html).addTo(map);
  };
  const open = (id) => {
    const p = now.find((x) => x.id === id); if (!p?.html) { shut(); return; }
    say(p.at, p.html, p.shape === 'pin' ? (p.tone === 'main' ? 42 : p.tone === 'soft' ? 30 : 36) : 18);
  };
  function highlight(id) { lit = id; markers.forEach((m, k) => { m.el.classList.toggle('is-on', k === id); m.holder.style.zIndex = k === id ? 3 : ''; }); }
  const fit = () => {
    const all = [...now.map((p) => p.at), ...(centre ? [centre.at] : [])];
    if (all.length < 2) { if (all[0]) map.jumpTo({ center: [all[0][1], all[0][0]] }); return; }
    const bounds = all.reduce((bb, [la, ln]) => bb.extend([ln, la]), new gl.LngLatBounds([all[0][1], all[0][0]], [all[0][1], all[0][0]]));
    map.fitBounds(bounds, { padding: { top: 70, right: 60, bottom: 40, left: 60, ...(typeof pad === 'function' ? pad() : pad) }, maxZoom: 15, duration: 0 });
  };
  /** Put these points on the map: pins that stay keep their place, new ones appear, the rest go. */
  function setPoints(next, { fit: doFit = false } = {}) {
    now = next;
    const keep = new Set(next.map((p) => p.id));
    markers.forEach((m, id) => { if (!keep.has(id)) { m.marker.remove(); markers.delete(id); } });
    for (const p of next) {
      let m = markers.get(p.id);
      if (!m) {
        /* the library puts its own classes on the element it is given: the pin's look lives on a button inside it */
        const holder = document.createElement('div'), b = document.createElement('button'); b.type = 'button'; holder.append(b);
        b.addEventListener('click', (e) => { e.stopPropagation(); highlight(p.id); open(p.id); onPick?.(p.id); });
        m = { el: b, holder, marker: new gl.Marker({ element: holder, anchor: 'bottom' }).setLngLat([p.at[1], p.at[0]]).addTo(map) };
        markers.set(p.id, m);
      }
      const drop = p.shape === 'pin';
      m.el.className = `${drop ? 'cn-drop' : 'cn-pin'} ${p.tone ? 'is-' + p.tone : ''} ${lit === p.id ? 'is-on' : ''}`;
      if (drop) m.el.innerHTML = DROP; else m.el.textContent = p.label;
      m.el.setAttribute('aria-label', `${p.title || ''} ${p.label || ''}`.trim()); if (drop && p.title) m.el.title = p.title;
    }
    if ((popup || dock) && !keep.has(lit)) shut();
    if (doFit) fit();
  }
  if (centre) {
    /* a small pin, not a name tag: a tag sat on top of the pins and the map's own place names */
    const holder = document.createElement('div'), c = document.createElement('button'); c.type = 'button'; holder.append(c);
    c.className = 'cn-drop is-centre'; c.innerHTML = DROP; c.title = centre.name; c.setAttribute('aria-label', centre.name);
    c.addEventListener('click', (e) => { e.stopPropagation(); say(centre.at, `<div class="cn-mappop"><b>${esc(centre.name)}</b></div>`, 28); });
    new gl.Marker({ element: holder, anchor: 'bottom' }).setLngLat([centre.at[1], centre.at[0]]).addTo(map);
  }
  setPoints(points, { fit: true });
  /* only moves the person made: a fit() or a resize has no originalEvent */
  let touched = false;
  map.on('moveend', (e) => { if (e.originalEvent) { touched = true; onMove?.(area()); } });
  const shown = () => el.classList.remove('is-loading');
  if (map.loaded()) shown(); else { map.once('load', shown); setTimeout(shown, 8000); }   // a slow or missing tile does not hide the pins
  map.on('click', () => dock && shut());   // a tap on the map puts the docked card away (a floating one closes itself)
  /* the map follows the theme when it is switched while the map is open; the pins stay where they are */
  const themeWatch = new MutationObserver(() => { const want = dark() ? STYLE.dark : STYLE.light; if (want !== style) map.setStyle(style = want); });
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  /* the box often gets its real size a moment after it is shown: until the person moves the map, keep every pin in view */
  const ro = new ResizeObserver(() => { map.resize(); if (!touched) fit(); }); ro.observe(el);
  return { setPoints, fit, highlight, open, area, destroy: () => { ro.disconnect(); themeWatch.disconnect(); shut(); map.remove(); el.classList.remove('cn-map', 'is-loading'); } };
}

/** What to show in a map box when the map cannot start; again: starts it once more. */
export const mapFailed = (el, again) => { el.classList.remove('is-loading'); el.innerHTML = `<div class="cn-map__fail" role="alert"><span>${t('โหลดแผนที่ไม่ได้ ตรวจการเชื่อมต่ออินเทอร์เน็ตแล้วลองอีกครั้ง')}</span>${again ? `<button type="button" class="gk-btn gk-btn--sm">${t('ลองอีกครั้ง')}</button>` : ''}</div>`; if (again) el.querySelector('.cn-map__fail button').addEventListener('click', again); };
