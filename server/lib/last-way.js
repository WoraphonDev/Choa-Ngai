/* Someone on the back office team, or in a shop's team, always keeps one way in: the last passkey is not removed and the authenticator
   app not turned off while nothing else is left (KickRent spec 3.13). Counted and removed in one transaction that holds the account's
   row, so two requests at once cannot take the last two. A traveller may remove everything: an emailed code still signs them in. */
const TABLES = { site: { keys: 'auth.passkey', app: 'auth."twoFactor"', flag: 'twoFactorEnabled' }, shop: { keys: 'auth."shopPasskey"', app: 'auth."shopTwoFactor"' } };

/** passkey: the id of the one to remove, or none for the app · app: what to do with the app's row (tx) → 'last' | 'none' (nothing there) | 'gone' */
export const removeWay = (worker, { site, userId, passkey = null, app = null }) => worker.begin(async (tx) => {
  const t = TABLES[site], keysOf = tx.unsafe(t.keys), appOf = tx.unsafe(t.app);   // names from the list above
  const [u] = await tx`select * from auth."user" where id = ${userId} for update`;
  const keys = (await tx`select id from ${keysOf} where "userId" = ${userId}`).map((k) => k.id);
  const [on] = await tx`select 1 from ${appOf} where "userId" = ${userId} and verified is not false`, hasApp = !!on && (!t.flag || !!u?.[t.flag]);
  if (passkey) {
    if (!keys.includes(passkey)) return 'none';
    if (keys.length < 2 && !hasApp) return 'last';
    await tx`delete from ${keysOf} where id = ${passkey}`;
    return 'gone';
  }
  if (!hasApp) return 'none';
  if (!keys.length) return 'last';
  await app(tx);
  return 'gone';
});
