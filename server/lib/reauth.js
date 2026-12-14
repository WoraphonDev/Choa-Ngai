/* Work that can hurt a shop if someone else got into a signed-in browser (a manager made, a PMS that receives the
   bookings, the cancellation policy, a traveller's booking cancelled) asks the person to confirm it is them first:
   a sign-in made in the last 10 minutes, with a passkey or a code (the web asks in a small box by the button and
   repeats the request; src/reauth.js). Any session older than that gets 403 reauth_required, so skipping the box
   and calling the API directly does not get past it. */
import { fail } from './errors.js';

export const REAUTH_MINUTES = 10;

export function needFresh(c) {
  const at = c.get('authAt');
  if (!at || Date.now() - new Date(at).getTime() > REAUTH_MINUTES * 60_000) fail(403, 'reauth_required', { minutes: REAUTH_MINUTES });
}
