/* Which ways the box "confirm it's you" offers (src/reauth.js). The server decides what is enough; this only offers what will be.
   On the customer and shop sites: a passkey, or a code by email or SMS.
   In the back office a code alone is never enough (server/admin/session.js STRONG): a code is offered only to an account whose
   authenticator app is on, and its number, or a backup code, comes right after. An account with neither (a setup code is next: apps/admin/setup.js) signs in again.
     admin · canPasskey: this browser has passkeys · passkeys: how many the account has, null when not known · app: its authenticator app is on
   → { passkey, code: 'email' | 'phone' | null, second: the app's number must follow the code, again: offer to sign in again } */
export function waysOf({ admin = false, canPasskey = false, passkeys = null, app = false, email = '', phone = '' }) {
  const by = email ? 'email' : phone ? 'phone' : null;
  if (!admin) return { passkey: canPasskey, code: by, second: false, again: false };
  const code = app ? by : null;
  return { passkey: canPasskey && passkeys !== 0, code, second: true, again: !code };
}
