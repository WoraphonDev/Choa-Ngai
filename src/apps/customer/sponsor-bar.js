/* the sponsor bar: a strip of sponsor logos that rolls along, a pause button and "see all offers".
   It sits on the home page, in the free space beside the three ticks under the search box (it used to be on top of
   every page, above the top bar). A sponsor in it opens its offer in a pop-up (see main.js), never a jump. */
import * as C from '@gecko-ui-kit/components';
import * as M from '@gecko-ui-kit/motion';
import { SPONSORS, logo } from '../../data/sponsors.js';
import { THIRD_PARTY_SPONSORS } from '../../config.js';
import { T } from '../../i18n.js';

/** fills `host` with the bar; returns a clean-up for the page's unmount */
export function sponsorBar(host) {
  if (!THIRD_PARTY_SPONSORS || !host || !SPONSORS.length) return () => {};   // none showing: no bar
  host.className = 'cn-spbar'; host.setAttribute('role', 'region'); host.setAttribute('aria-label', T('ผู้สนับสนุน'));
  host.innerHTML = `<span class="cn-spbar__label">${C.icon('sparkle')}<span>${T('ผู้สนับสนุน')}</span></span>`
    + `<div class="cn-spbar__strip"><ul>${SPONSORS.map((s) => `<li><a href="#/sponsors/${C.esc(s.id)}" title="${C.esc(s.offer)}">${logo(s)}<small>${C.esc(s.sub)}</small></a></li>`).join('')}</ul></div>`
    + `<button type="button" class="cn-spbar__pause">${C.icon('pause')}${C.icon('play')}</button>`
    + `<a class="cn-spbar__all" href="#/sponsors"><span>${T('ดูสิทธิพิเศษทั้งหมด')}</span>${C.icon('arrowR')}</a>`;
  const mq = M.marquee(host.querySelector('.cn-spbar__strip'), { speed: 34, gap: 34, button: host.querySelector('.cn-spbar__pause'), words: { pause: T('หยุดแถบผู้สนับสนุน'), play: T('เลื่อนแถบผู้สนับสนุนต่อ') } });
  return () => mq?.destroy();
}
