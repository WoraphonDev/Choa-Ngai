/* A PDF drawn in the page: one a shop or an applicant attached, fetched by this page and given as a blob: address, the only
   kind a frame here may show (csp.config.js). A browser that has no viewer of its own (most phones) would leave the frame
   empty, and an iPhone or iPad draws the first page only and says nothing of the rest: they get the words instead, so a
   download button always stands beside this. */
import { T } from './i18n.js';
import { esc } from './ui.js';

const apple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const drawsPdf = () => navigator.pdfViewerEnabled === true && !apple();

/** url: the blob's · opened without the strip of page pictures, as wide as the frame */
export const pdfView = (url, name) => (drawsPdf() ? `<iframe class="cn-pdfview" src="${esc(url)}#navpanes=0&amp;view=FitH" title="${esc(name)}"></iframe>`
  : `<p class="cn-pdfview__alt">${T('แสดงไฟล์ PDF ในหน้านี้ไม่ได้ กดดาวน์โหลดเพื่อเปิดดู')}</p>`);
