/* ป้ายร้านแนะนำ (KickRent spec 7.1, 0102): what a shop's work over the last 90 days has to be. One place for the rule and
   its words: the server decides with judge(), and the shop's page, the back office and the emails say it with criteria().
   The numbers come from the database (shop.badge_numbers), the limits from the platform's settings (badge.*). */

export const CRITERIA = ['score', 'rentals', 'cancels', 'returns', 'chat', 'documents'];

/** the settings as limits; badge.stage picks one of the two sets */
export const limitsOf = (st) => {
  const stage = st['badge.stage'] === 'later' ? 'later' : 'launch';
  return { stage, reviews: st[`badge.${stage}_reviews`], rentals: st[`badge.${stage}_rentals`], minScore: st['badge.min_score'],
    cancelMax: st['badge.cancel_max'], cancelOver: st['badge.cancel_over'], cancelShare: st['badge.cancel_share'],
    returnsOnTime: st['badge.returns_on_time'], returnHours: st['badge.return_hours'], chatOnTime: st['badge.chat_on_time'], chatHours: st['badge.chat_hours'], days: st['badge.days'] };
};

/** a shop's numbers against the limits → the keys it fails, in the order of CRITERIA. Nothing is rounded: 7.95 is not 8 */
export const failsOf = (n, lim) => {
  const ok = {
    score: n.reviews >= lim.reviews && n.score != null && Number(n.score) >= lim.minScore,
    rentals: n.rentals >= lim.rentals,
    cancels: n.cancels <= lim.cancelMax || (n.confirmed > lim.cancelOver && n.cancels / n.confirmed <= lim.cancelShare),
    returns: !n.returnsDue || n.returnsOk / n.returnsDue >= lim.returnsOnTime,
    chat: !n.chats || n.chatsOk / n.chats >= lim.chatOnTime,
    documents: !!n.documents,
  };
  return CRITERIA.filter((k) => !ok[k]);
};

const down = (x) => String(Math.floor(Number(x) * 100 + 1e-6) / 100);   // 7.996 reads 7.99, never 8
const pct = (x) => `${+(x * 100).toFixed(2)}%`;

/** each criterion in words → [{ key, ok, name, need, have }]. T: (thai, vars) → text in the reader's language */
export const criteria = (n, lim, T) => {
  const fails = failsOf(n, lim);
  const words = {
    score: [T('คะแนนรีวิว'), T('เฉลี่ย {min} ขึ้นไป จากอย่างน้อย {n} รีวิว', { min: lim.minScore, n: lim.reviews }),
      n.reviews ? T('เฉลี่ย {s} จาก {n} รีวิว', { s: down(n.score), n: n.reviews }) : T('ยังไม่มีรีวิว')],
    rentals: [T('เช่าสำเร็จ'), T('คืนรถแล้วอย่างน้อย {n} ครั้ง', { n: lim.rentals }), n.rentals < lim.rentals ? T('{n} จาก {need} ครั้ง', { n: n.rentals, need: lim.rentals }) : T('{n} ครั้ง', { n: n.rentals })],
    cancels: [T('ร้านยกเลิกเอง'), T('ร้านยกเลิก ขอให้ทีมงานยกเลิกแทน หรือแจ้งว่าจัดรถให้ไม่ได้ รวมไม่เกิน {n} ครั้ง หรือไม่เกิน {p} ถ้ามีการจองเกิน {over} ครั้ง', { n: lim.cancelMax, p: pct(lim.cancelShare), over: lim.cancelOver }),
      T('{n} ครั้ง จาก {m} การจอง', { n: n.cancels, m: n.confirmed })],
    returns: [T('กดคืนรถทันเวลา'), T('ภายใน {h} ชม. หลังครบกำหนดคืน อย่างน้อย {p}', { h: lim.returnHours, p: pct(lim.returnsOnTime) }),
      n.returnsDue ? T('ทัน {ok} จาก {n} ครั้ง', { ok: n.returnsOk, n: n.returnsDue }) : T('ยังไม่มีการคืนรถ')],
    chat: [T('ตอบแชตทันเวลา'), T('ภายใน {h} ชม. อย่างน้อย {p}', { h: lim.chatHours, p: pct(lim.chatOnTime) }),
      n.chats ? T('ทัน {ok} จาก {n} ครั้ง', { ok: n.chatsOk, n: n.chats }) : T('ยังไม่มีแชตที่ต้องตอบ')],
    documents: [T('เอกสารร้าน'), T('ทีมงานตรวจข้อมูลผู้ประกอบการผ่านแล้ว'), n.documents ? T('ผ่านแล้ว') : T('ยังไม่ผ่านการตรวจ')],
  };
  return CRITERIA.map((key) => ({ key, ok: !fails.includes(key), name: words[key][0], need: words[key][1], have: words[key][2] }));
};
