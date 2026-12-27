/* Signing out, for the three web apps: the page goes on as signed out only once the server has ended the session. It could not: they are still signed in, the
   page stays as it is and says so, and may be asked again. */
export async function signOutOf(store, { say, go }) {
  try { await store.logout(); } catch { say(); return false; }
  go(); return true;
}
