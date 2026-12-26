/* Drawn bike "photos" (SVG data URIs) so the demo runs offline with no image files.
   In a real app the listing photos come from uploads: pass URLs instead. */

const uri = (svg) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/* ---------- backgrounds (400 × 300) ---------- */
const SCENES = {
  studio: (a, b) => `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    <rect width="400" height="300" fill="url(#bg)"/><rect y="236" width="400" height="64" fill="#000" fill-opacity=".06"/>`,
  city: () => `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb39a"/><stop offset=".7" stop-color="#ffd9b8"/></linearGradient></defs>
    <rect width="400" height="300" fill="url(#bg)"/><circle cx="300" cy="96" r="38" fill="#fff4d6" fill-opacity=".8"/>
    <g fill="#c98a86" fill-opacity=".55"><rect x="10" y="120" width="46" height="140"/><rect x="62" y="90" width="34" height="170"/><rect x="104" y="140" width="52" height="120"/><rect x="236" y="110" width="40" height="150"/><rect x="284" y="150" width="56" height="110"/><rect x="346" y="100" width="44" height="160"/></g>
    <g fill="#fff" fill-opacity=".45"><rect x="70" y="104" width="6" height="8"/><rect x="82" y="104" width="6" height="8"/><rect x="70" y="122" width="6" height="8"/><rect x="244" y="124" width="6" height="8"/><rect x="258" y="124" width="6" height="8"/><rect x="354" y="116" width="6" height="8"/></g>
    <rect y="246" width="400" height="54" fill="#6f5a6b"/><rect y="270" width="400" height="4" fill="#fff" fill-opacity=".35" stroke-dasharray="20 16"/>`,
  beach: () => `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fd3ff"/><stop offset="1" stop-color="#d8f3ff"/></linearGradient></defs>
    <rect width="400" height="300" fill="url(#bg)"/><circle cx="80" cy="70" r="30" fill="#fff6c9"/>
    <path d="M0 176 Q100 166 200 176 T400 172 V214 H0z" fill="#2fb3c9"/><path d="M0 196 Q100 188 200 198 T400 194 V230 H0z" fill="#6fd6dd"/>
    <path d="M0 226 Q120 214 260 224 T400 222 V300 H0z" fill="#f6dca7"/>
    <path d="M352 236 Q356 170 340 120" stroke="#8a6a44" stroke-width="7" fill="none"/><g fill="#3f9c5d"><path d="M340 120 q-40 -8 -64 14 q30 -6 64 -14z"/><path d="M340 120 q30 -26 62 -16 q-34 0 -62 16z"/><path d="M340 120 q-14 -34 -48 -36 q26 12 48 36z"/></g>`,
  hills: () => `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe3a3"/><stop offset="1" stop-color="#fff4dc"/></linearGradient></defs>
    <rect width="400" height="300" fill="url(#bg)"/><circle cx="292" cy="80" r="34" fill="#ffb86b" fill-opacity=".85"/>
    <path d="M0 170 L70 112 L130 160 L210 92 L300 168 L360 128 L400 150 V300 H0z" fill="#8fbf8a" fill-opacity=".7"/>
    <path d="M0 210 Q90 160 180 200 T400 190 V300 H0z" fill="#5f9e6a"/>
    <path d="M0 244 Q200 236 400 246 V300 H0z" fill="#b08a63"/>`,
  night: () => `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1f2350"/><stop offset="1" stop-color="#4b3f7a"/></linearGradient></defs>
    <rect width="400" height="300" fill="url(#bg)"/><circle cx="320" cy="64" r="20" fill="#f4f0d6"/>
    <g fill="#fff" fill-opacity=".8"><circle cx="40" cy="40" r="1.5"/><circle cx="120" cy="70" r="1.2"/><circle cx="200" cy="30" r="1.5"/><circle cx="260" cy="90" r="1"/><circle cx="370" cy="120" r="1.4"/></g>
    <g fill="#2b2a55"><rect x="0" y="150" width="60" height="110"/><rect x="70" y="120" width="40" height="140"/><rect x="250" y="130" width="50" height="130"/><rect x="310" y="160" width="90" height="100"/></g>
    <g fill="#ffd27a" fill-opacity=".8"><rect x="80" y="134" width="6" height="8"/><rect x="94" y="150" width="6" height="8"/><rect x="262" y="146" width="6" height="8"/><rect x="330" y="176" width="6" height="8"/></g>
    <rect y="246" width="400" height="54" fill="#23203f"/>`,
};

/* ---------- bikes (facing right, wheels touch y≈256) ---------- */
const wheel = (cx, cy, r, spokes = false) => `<g><circle cx="${cx}" cy="${cy}" r="${r}" fill="#1d1d24"/><circle cx="${cx}" cy="${cy}" r="${r * 0.62}" fill="#c9cbd3"/>`
  + (spokes ? `<g stroke="#8a8d99" stroke-width="1.4">${Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; return `<line x1="${cx}" y1="${cy}" x2="${cx + Math.cos(a) * r * 0.6}" y2="${cy + Math.sin(a) * r * 0.6}"/>`; }).join('')}</g>` : `<circle cx="${cx}" cy="${cy}" r="${r * 0.44}" fill="#9a9dab"/>`)
  + `<circle cx="${cx}" cy="${cy}" r="${r * 0.14}" fill="#55586a"/></g>`;
const shadow = (x1, x2) => `<ellipse cx="${(x1 + x2) / 2}" cy="258" rx="${(x2 - x1) / 2 + 30}" ry="7" fill="#000" fill-opacity=".18"/>`;

const BIKES = {
  scooter: (c, { screen = false, long = false } = {}) => {
    const k = long ? 14 : 0;
    return shadow(125 - k, 285 + k) + wheel(125 - k, 224, 32) + wheel(285 + k, 224, 32)
      + `<path d="M${90 - k} 200 Q${92 - k} 152 ${142 - k} 148 L224 148 Q238 148 242 162 L250 198 Q250 208 240 208 L214 208 Q210 182 182 182 L${152 - k} 182 Q${134 - k} 184 ${128 - k} 208 L${102 - k} 208 Q${90 - k} 208 ${90 - k} 200Z" fill="${c}"/>`
      + `<path d="M${132 - k} 146 Q${134 - k} 128 ${154 - k} 128 L212 128 Q228 128 228 146Z" fill="#2a2a33"/>`
      + `<rect x="170" y="196" width="${84 + k}" height="12" rx="4" fill="#3a3a44"/>`
      + `<line x1="${285 + k}" y1="224" x2="${270 + k / 2}" y2="128" stroke="#7b7e8c" stroke-width="7" stroke-linecap="round"/>`
      + `<path d="M${236 + k / 2} 204 L${262 + k / 2} 120 Q${266 + k / 2} 106 ${280 + k / 2} 108 L${292 + k / 2} 112 Q${300 + k / 2} 118 ${295 + k / 2} 130 L${268 + k / 2} 200 Q${264 + k / 2} 210 ${250 + k / 2} 210Z" fill="${c}"/>`
      + `<path d="M${254 + k} 218 Q${285 + k} 176 ${316 + k} 218" stroke="${c}" stroke-width="9" fill="none" stroke-linecap="round"/>`
      + `<line x1="${276 + k / 2}" y1="106" x2="${258 + k / 2}" y2="94" stroke="#2a2a33" stroke-width="6" stroke-linecap="round"/>`
      + `<circle cx="${296 + k / 2}" cy="124" r="7" fill="#fff3b0"/>`
      + `<rect x="${92 - k}" y="176" width="16" height="8" rx="3" fill="#ff6b5a"/>`
      + (screen ? `<path d="M${270 + k / 2} 108 L${262 + k / 2} 70 Q${280 + k / 2} 66 ${290 + k / 2} 78 L${288 + k / 2} 110Z" fill="#bfe6ff" fill-opacity=".75"/>` : '');
  },
  sport: (c, { naked = false } = {}) => shadow(115, 295) + wheel(115, 222, 34) + wheel(295, 222, 34)
    + `<line x1="115" y1="222" x2="196" y2="204" stroke="#6b6e7a" stroke-width="9" stroke-linecap="round"/>`
    + `<path d="M162 232 L238 232 L250 192 L172 186Z" fill="#4a4c57"/>`
    + `<path d="M178 226 L236 226 L242 214 L186 214Z" fill="#c2c5cf"/>`
    + `<line x1="295" y1="222" x2="266" y2="140" stroke="#8c8f9b" stroke-width="8" stroke-linecap="round"/>`
    + `<path d="M84 146 L178 150 L184 178 L112 172Z" fill="${c}"/>`
    + `<path d="M126 140 L180 144 L184 156 L132 152Z" fill="#2a2a33"/>`
    + `<path d="M174 152 Q204 126 244 136 L256 168 L186 178Z" fill="${c}"/>`
    + (naked
      ? `<circle cx="282" cy="142" r="14" fill="#2a2a33"/><circle cx="286" cy="142" r="9" fill="#fff3b0"/><line x1="262" y1="128" x2="244" y2="118" stroke="#2a2a33" stroke-width="6" stroke-linecap="round"/>`
      : `<path d="M240 128 Q284 108 318 152 L302 198 L250 202 L246 160Z" fill="${c}"/><path d="M262 120 Q286 108 302 126 L280 132Z" fill="#bfe6ff" fill-opacity=".8"/><path d="M300 154 L314 156 L308 168 L298 166Z" fill="#fff3b0"/>`)
    + `<path d="M262 214 Q295 180 328 214" stroke="${c}" stroke-width="7" fill="none" stroke-linecap="round"/>`,
  adventure: (c) => shadow(112, 298) + wheel(112, 218, 38, true) + wheel(298, 218, 40, true)
    + `<line x1="112" y1="218" x2="196" y2="196" stroke="#6b6e7a" stroke-width="9" stroke-linecap="round"/>`
    + `<path d="M160 226 L236 226 L248 182 L170 178Z" fill="#4a4c57"/>`
    + `<rect x="150" y="226" width="84" height="8" rx="3" fill="#2a2a33"/>`
    + `<line x1="298" y1="218" x2="268" y2="118" stroke="#8c8f9b" stroke-width="8" stroke-linecap="round"/>`
    + `<rect x="66" y="112" width="58" height="46" rx="8" fill="#3a3a44"/>`
    + `<path d="M96 138 L176 138 L182 170 L120 166Z" fill="${c}"/>`
    + `<path d="M118 128 L182 130 L186 144 L122 142Z" fill="#2a2a33"/>`
    + `<path d="M172 140 Q200 108 246 118 L262 160 L184 172Z" fill="${c}"/>`
    + `<path d="M246 116 Q276 104 296 134 L300 150 L262 156Z" fill="#2a2a33"/>`
    + `<path d="M256 106 L268 70 Q284 68 290 82 L282 112Z" fill="#bfe6ff" fill-opacity=".75"/>`
    + `<path d="M290 136 L320 150 L314 162 L296 156Z" fill="${c}"/>`
    + `<circle cx="296" cy="142" r="7" fill="#fff3b0"/>`,
  classic: (c) => shadow(118, 292) + wheel(118, 222, 36, true) + wheel(292, 222, 36, true)
    + `<line x1="118" y1="222" x2="198" y2="208" stroke="#6b6e7a" stroke-width="8" stroke-linecap="round"/>`
    + `<rect x="162" y="190" width="72" height="44" rx="10" fill="#55586a"/>`
    + `<rect x="174" y="198" width="48" height="28" rx="6" fill="#9a9dab"/>`
    + `<path d="M150 232 L96 236 L92 244 L152 240Z" fill="#c2c5cf"/>`
    + `<line x1="292" y1="222" x2="262" y2="140" stroke="#c2c5cf" stroke-width="7" stroke-linecap="round"/>`
    + `<path d="M98 214 Q118 180 150 204" stroke="${c}" stroke-width="8" fill="none" stroke-linecap="round"/>`
    + `<path d="M112 160 Q116 150 132 150 L176 152 L176 166 L114 168Z" fill="#5a3b2a"/>`
    + `<path d="M170 168 Q176 132 222 134 Q252 136 252 160 Q236 178 186 178Z" fill="${c}"/>`
    + `<path d="M186 150 Q210 142 236 148" stroke="#fff" stroke-opacity=".5" stroke-width="3" fill="none"/>`
    + `<circle cx="272" cy="140" r="15" fill="#c2c5cf"/><circle cx="275" cy="140" r="10" fill="#fff3b0"/>`
    + `<line x1="258" y1="124" x2="234" y2="112" stroke="#2a2a33" stroke-width="6" stroke-linecap="round"/>`
    + `<path d="M262 212 Q292 178 322 212" stroke="${c}" stroke-width="7" fill="none" stroke-linecap="round"/>`,
};

const ART = {
  scooter: (c) => BIKES.scooter(c),
  cub: (c) => BIKES.scooter(c),
  maxi: (c) => BIKES.scooter(c, { screen: true, long: true }),
  sport: (c) => BIKES.sport(c),
  naked: (c) => BIKES.sport(c, { naked: true }),
  adventure: (c) => BIKES.adventure(c),
  classic: (c) => BIKES.classic(c),
};
const STUDIO = [['#f4f1ff', '#e3ddff'], ['#fff2e8', '#ffdcc4'], ['#eaf7f2', '#cdeee2'], ['#eef3ff', '#d7e2ff']];
const PLACE_SCENES = { beach: ['beach', 'studio', 'hills', 'city'], hills: ['hills', 'studio', 'city', 'night'], city: ['city', 'studio', 'night', 'hills'] };

/** The v-th photo of a bike. type: scooter · cub · maxi · sport · naked · adventure · classic; any other type (an ATV) gets the place alone, never another kind of bike */
export function bikePhoto({ type, color, scene = 'city', hue = 0 }, v = 0) {
  const sc = (PLACE_SCENES[scene] || PLACE_SCENES.city)[v % 4];
  const [a, b] = STUDIO[(hue + v) % STUDIO.length];
  const flip = v === 2 ? ' transform="translate(400 0) scale(-1 1)"' : '';
  const zoom = v === 3 ? ' transform="translate(-60 -70) scale(1.3)"' : '';
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="800" height="600">${SCENES[sc](a, b)}<g${flip}><g${zoom}>${ART[type]?.(color) ?? ''}</g></g></svg>`);
}

export const bikePhotos = (bike, n = 4) => Array.from({ length: n }, (_, v) => ({ src: bikePhoto(bike, v), alt: v ? '' : bike.model }));

/** A place rather than a bike: the scene with a small bike parked in it (destination tiles, banners). */
export function scenePhoto(scene = 'city', { type = 'scooter', color = '#e23b3b', hue = 0 } = {}) {
  const [a, b] = STUDIO[hue % STUDIO.length];
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" width="800" height="600">${(SCENES[scene] || SCENES.city)(a, b)}<g transform="translate(196 150) scale(.42)">${ART[type]?.(color) ?? ''}</g></svg>`);
}
