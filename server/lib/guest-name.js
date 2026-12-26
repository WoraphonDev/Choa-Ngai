/* What a shop may call a traveller. Until a booking with it is paid for, and again once its contacts are over (msg.shop_open), that
   is one first name: no surname, and nothing that says how to reach them (KickRent spec 3.6). The chat's own detector
   (lib/contact-mask.js) says what is a contact; this picks the word to show from what is left. A name with none left to show is null,
   which the pages and the bell read as "ลูกค้า". */
import { appIn, findContacts } from './contact-mask.js';
import { hideContacts } from './shop-text.js';

const EN_TITLE = /^(mr|mrs|ms|miss|dr)\.?$/i, TH_TITLE = /^(นาย|นาง|นางสาว|น\.?ส|ด\.?ช|ด\.?ญ|คุณ)\.?$/;
const MARK = /^[\p{P}\p{S}]+$/u;
const AFTER_COMMA = /^(jr|sr|i{1,3}|iv|phd|md|esq)\.?$/i;   // "John Smith, Jr." is not "surname, first name"
/* a word that can be a name: letters with the marks and signs names have (O'Brien, Anne-Marie, J.R.), and no name of a site
   ("som.bike": a dot between longer Latin parts, unless a title stands before it) */
const NAME = /^[\p{L}\p{M}][\p{L}\p{M}'’ʼ`´.‐-―·-]*$/u;
const DOTTED = /[a-z0-9]{3,}\.[a-z]{2,}/i;

/** the first name in a display name, or null. surnames: those known from the account and its bookings, never shown */
export function firstNameOf(display, surnames = []) {
  const text = String(display ?? '').normalize('NFC').trim();
  if (!text) return null;
  const known = [...new Set(surnames.map((n) => String(n ?? '').normalize('NFC').trim().toLowerCase()).filter((n) => n.length >= 2))];
  const found = findContacts(text, { sender: 'shop' });
  const comma = text.match(/^[^,，]*[\p{L}\p{M}][^,，]*[,，](?=\s*\p{L})/u)?.[0].length ?? 0;
  const swapped = comma && !AFTER_COMMA.test(text.slice(comma).trim());   // "Hollingsworth, John"
  const words = [];
  for (const m of text.matchAll(/\S+/gu)) {
    if (/^[\p{P}\p{S}]*[@＠﹫]/u.test(m[0])) continue;   // @name: none of the name
    const mark = MARK.test(m[0]);
    const lead = mark ? 0 : m[0].match(/^[\p{P}\p{S}]*/u)[0].length;
    const t = mark ? m[0] : m[0].slice(lead).split(/[([{<（【/|:;,，、=]/u)[0].replace(/["”»*~!?]+$/u, '');   // "Somchai(…)": what stands before the sign
    const start = m.index + lead;
    words.push({ t, mark, late: !!swapped && start < comma, en: EN_TITLE.test(t), th: TH_TITLE.test(t), app: appIn(t),
      bad: (!!swapped && start < comma) || found.some((x) => x.start < start + t.length && x.end > start) || /@/.test(m[0]) || (!mark && (!NAME.test(t) || DOTTED.test(t))) });
  }
  /* the word after an app's name is what it is called there */
  words.forEach((w, i) => { const before = words[i - 1]; if (before?.app === 'is' && !w.mark && !w.en && !w.th && !(swapped && before.late !== w.late)) w.bad = true; });
  const title = (w) => w.en || w.th || w.mark, real = words.filter((w) => !title(w)), english = words.some((w) => w.en);
  const left = words.filter((w) => !w.bad && w.app !== 'joined' && !known.includes(w.t.toLowerCase()))
    .map((w, i) => ({ ...w, i, rank: title(w) || (english && real.length === 1) ? 2 : w.app ? 1 : 0 }))   // of "Mr. Smith" the one word is more likely a surname
    .sort((a, b) => a.rank - b.rank || a.i - b.i);
  for (const w of left) {
    const glued = known.find((n) => w.t.length > n.length && w.t.toLowerCase().endsWith(n));   // the surname written on: "สมชายใจดี"
    const name = glued ? w.t.slice(0, -glued.length) : w.t;
    if (name) return name;
  }
  /* nothing but a contact: said to be hidden where the chat would say so, else no name at all */
  const only = text.split(/\s+/).find((x) => !/^[\p{P}\p{S}]*[@＠﹫]/u.test(x)), hidden = only && hideContacts(only, 'guest');
  return hidden && hidden !== only && !findContacts(hidden).length && MASK.test(hidden) ? hidden : null;
}
const MASK = /^\[[^\]]+\]$/;

/** what this shop may call these travellers now: Map(id → name or null). The name in full while their contacts are open to it */
export const namesFor = async (tx, shopId, ids) => new Map((ids.length ? await tx`select * from msg.name_parts(${shopId}, ${[...new Set(ids)]}::uuid[])` : [])
  .map((x) => [x.id, x.open ? x.name : firstNameOf(x.name, x.surnames)]));
