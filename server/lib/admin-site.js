/* The back office on its own address (ADMIN_URL, e.g. https://admin.example.com). Sessions signed in there are marked
   'admin' (better-auth.js signInAppOf) and the back office takes only those (admin/session.js). Without the address it
   would take the customer site's sessions too, so production does not start: both servers ask here. */
import { originOf } from './guard.js';

/** ADMIN_URL → its origin, or null when it is not set (a developer's machine: /admin/ on the main address). Stops the
    server when production has none, or has one that shares the main site's host name, and so its sign-in cookie */
export function adminOriginFrom(env = process.env) {
  const raw = env.ADMIN_URL?.trim(), production = env.NODE_ENV === 'production';
  if (!raw) {
    if (production) throw new Error('ADMIN_URL must be set in production: without it the back office takes the customer site\'s sign-in (deploy/README.md). Set ADMIN_HOST and ADMIN_URL in deploy/.env');
    return null;
  }
  const origin = originOf(raw);
  if (!origin || !/^https?:/.test(origin)) throw new Error('ADMIN_URL must be an address such as https://admin.example.com');
  if (production) for (const key of ['PUBLIC_URL', 'BETTER_AUTH_URL']) {
    const other = originOf(env[key]?.trim());
    if (other && new URL(other).hostname === new URL(origin).hostname) throw new Error(`ADMIN_URL and ${key} must have different host names: the same one would share the sign-in cookie`);
  }
  return origin;
}
