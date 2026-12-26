/** "ร้าน" before a shop's name in a Thai sentence, unless the name starts with that word itself: "ร้านนิมมาน วีลส์",
    "ร้านทดสอบ", never "ร้านร้านทดสอบ". gap: what stands between the two where a sentence has a space there */
export const withShopWord = (name, gap = '') => (/^\s*ร้าน/.test(name) ? String(name).trimStart() : `ร้าน${gap}${name}`);
