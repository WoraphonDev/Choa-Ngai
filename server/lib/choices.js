/* The lists people pick from (catalog.choices, 0062): read through a cache of one minute, as the settings are
   (server/lib/settings.js), so a change in the back office reaches the customer and shop API within a minute.
   A list the table lacks keeps the rows src/data/choices.js starts with. */
import { DEFAULT_CHOICES, LISTS, nameOf } from '../../src/data/choices.js';
import { fail } from './errors.js';

const TTL = 60_000;
let cache = null, at = 0;

const rowOf = (r) => ({ code: r.code, nameTh: r.nameTh, nameEn: r.nameEn, nameZh: r.nameZh, detailTh: r.detailTh, detailEn: r.detailEn,
  audiences: r.audiences, isSystem: r.isSystem, sortOrder: r.sortOrder, archived: r.archivedAt != null });

/** list → rows in order, archived ones included (marked). `db` may be a transaction. */
export async function choicesOf(db) {
  if (cache && Date.now() - at < TTL) return cache;
  const rows = await db`select list_code, code, name_th, name_en, name_zh, detail_th, detail_en, audiences, is_system, sort_order, archived_at
                        from catalog.choices order by list_code, sort_order, name_th`;
  const out = structuredClone(DEFAULT_CHOICES);
  for (const k of LISTS) {
    const mine = rows.filter((r) => r.listCode === k);
    if (mine.length) out[k] = mine.map(rowOf);
  }
  cache = out; at = Date.now();
  return cache;
}
export const forgetChoices = () => { cache = null; };
/** the copy the last choicesOf read (or the defaults): for a plain function deep in a response; a route warms it first */
export const choicesNow = () => cache || DEFAULT_CHOICES;

/** the codes people may pick now (not archived), optionally only those for one side */
export const liveCodes = (all, list, who) => (all[list] || []).filter((c) => !c.archived && (!who || !c.audiences || c.audiences.includes(who))).map((c) => c.code);
/** a code (or codes) someone picked must be live in the list: 422 invalid_choice otherwise */
export async function mustChoose(db, list, codes, who) {
  const ok = new Set(liveCodes(await choicesOf(db), list, who));
  for (const c of [].concat(codes ?? [])) if (!ok.has(c)) fail(422, 'invalid_choice', { list, code: c });
  return codes;
}
/** a code's name, from the last read (old records may use an archived row: still named) */
export const nameNow = (list, code, lang = 'th') => nameOf((choicesNow()[list] || []).find((c) => c.code === code), lang) || code || '';
export const detailNow = (list, code, lang = 'th') => {
  const c = (choicesNow()[list] || []).find((x) => x.code === code);
  return (c && (lang === 'th' ? c.detailTh : c.detailEn || c.detailTh)) || '';
};
/** list → { code: name } (Thai), every row: what the back office pages used to get as a fixed object */
export const namesOf = (all, list) => Object.fromEntries((all[list] || []).map((c) => [c.code, c.nameTh]));
