/* What the built pages may load: the one place it is written. The build puts it in each page (a <meta>, so it holds wherever
   the page is served from) and writes it for Caddy (dist/csp.caddy), which sends it as a header with every page, one without
   the <meta> included (FIX-26). frame-ancestors works in the header only.
   Scripts only from this site: the pre-paint code lives in public/boot.js and public/ssr-boot.js for this. Styles keep
   'unsafe-inline': the UI kit and the pages set style="…" on what they draw (positions, colours, bar widths), and GSAP does so
   in every frame. The map: style, tiles, glyphs and sprites from OpenFreeMap, its worker from this site (src/map.js) and blob:
   images. Photos from this site or the bucket: its address (UPLOAD_PUBLIC_URL) is read when the pages are built (the
   Dockerfile's build argument), so no other host can serve a picture into a page. Fonts from this site only (public/fonts,
   FIX-34). Forms post only to this site. A frame shows only a blob: this page made itself, for the PDFs a shop or an applicant
   attached (src/pdf-view.js): no address, this site's included, can be put in one, and the frame keeps this policy. */
const originOf = (u) => { try { return u ? new URL(u).origin : ''; } catch { return ''; } };

export function csp(env = process.env) {
  const bucket = originOf(env.UPLOAD_PUBLIC_URL);
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    `img-src 'self' data: blob:${bucket ? ` ${bucket}` : ''}`,
    "connect-src 'self' https://tiles.openfreemap.org",
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    'frame-src blob:',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}
export const caddyFile = (policy) => `# made by npm run build from csp.config.js; deploy/Caddyfile imports it\nheader Content-Security-Policy "${policy}; frame-ancestors 'none'"\n`;
