/* What the team's work puts in a shop's bell is in the language the shop chose (shop.shops.language, 0023), as its emails are.
   What the team typed itself (a reason, a note) goes in as it was typed. */
/** the shop's name in its language · shop: { nameTh, nameEn, language } */
export const nameFor = (shop) => (shop.language === 'en' && shop.nameEn) || shop.nameTh;
/** { th, en }, each a function of the shop's name or the thing itself → the one in the shop's language */
export const inShopsLanguage = (shop, words) => { const w = words[shop.language === 'en' ? 'en' : 'th']; return typeof w === 'function' ? w(nameFor(shop)) : w; };
/** a shop's language and names by its id, for work that has only that */
export const shopWords = async (tx, id) => (await tx`select name_th, name_en, language from shop.shops where id = ${id}`)[0];
