/* The order of "แนะนำ", the same in the search's API, the page and the pages for search engines (KickRent spec 7.1, 7.2):
   shops with the badge first, then by review score and how many reviews. A new shop with fewer than NEW_REVIEWS has no score
   to go by yet: it takes the middle one of the ordinary shops in the same results, so it does not sink to the end.
   What a shop pays for ads or commission changes nothing here. */
export const NEW_REVIEWS = 2;

const worth = (s) => (Number(s.score) || 0) * Math.log((Number(s.reviews) || 0) + 2);
const waits = (s) => !!s.isNew && (Number(s.reviews) || 0) < NEW_REVIEWS;

/** list → a new list in that order. of: how to read an item → { recommended, isNew, score, reviews } */
export function byRecommended(list, of = (x) => x) {
  const rows = list.map((item, i) => ({ item, i, s: of(item) }));
  const ordinary = rows.filter(({ s }) => !s.recommended && !waits(s)).map(({ s }) => worth(s)).sort((a, b) => a - b);
  const mid = ordinary.length >> 1, middle = !ordinary.length ? 0 : ordinary.length % 2 ? ordinary[mid] : (ordinary[mid - 1] + ordinary[mid]) / 2;
  const value = ({ s }) => (waits(s) ? Math.max(worth(s), middle) : worth(s));
  return rows.sort((a, b) => (!!b.s.recommended - !!a.s.recommended) || value(b) - value(a) || a.i - b.i).map((r) => r.item);
}
