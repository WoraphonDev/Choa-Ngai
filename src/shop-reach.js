/* How to reach a shop, on a confirmed booking's page (KickRent 3.5): the server sends these only while the booking is
   confirmed, out or returned, so the pages draw what came. What the shop did not fill in has no line. */
import { esc, icon } from './ui.js';
import { T } from './i18n.js';
import { lineHref } from './data/shop-contact.js';

const SOCIAL = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok']];
const out = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
/** [[label, html]]: phone, LINE, email, pages */
export const reachRows = ({ phone, contact: x }) => [
  phone && [T('โทร'), `<a href="tel:${esc(phone)}">${esc(phone)}</a>`],
  x?.line && ['LINE', lineHref(x.line) ? out(lineHref(x.line), x.line.replace(/^https:\/\//, '')) : esc(x.line)],
  x?.email && [T('อีเมล'), `<a href="mailto:${esc(x.email)}">${esc(x.email)}</a>`],
  ...SOCIAL.map(([k, name]) => x?.[k] && [name, out(x[k], x[k].replace(/^https:\/\/www\.[a-z]+\.com\//, ''))]),
].filter(Boolean);
/** the card: the chat first, then the rest · '' when there is nothing to show */
export const reachCard = (shop, { chat = '' } = {}) => {
  const rows = reachRows(shop);
  return !rows.length ? '' : `<div class="cn-reach">${chat ? `<p>${icon('chat')}<span>${T('แนะนำให้ทักทางแชตก่อน')}</span>${chat}</p>` : ''}
    <dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></div>`;
};
