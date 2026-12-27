/* Start the back office API:  npm run admin   (reads .env: DATABASE_ADMIN_URL, BETTER_AUTH_SECRET; ADMIN_PORT, default 8789)
   A process of its own, as docs/FINANCE-PLAN.md asks: the customer and shop API (server/index.js) has no /api/admin, and
   this one has no sign-in, bookings or payments of its own. Signing in happens on the main API (/api/auth), with a passkey. */
import { serve } from '@hono/node-server';
import { connectFor } from '../db.js';
import { createAdminApp } from './app.js';
import { adminOriginFrom } from '../lib/admin-site.js';
import { listenHost } from '../lib/listen-host.js';
import { proxyHops } from '../lib/client-ip.js';
import { checkSiteKind } from '../lib/site-kind.js';
import { adminStorageFromEnv } from '../lib/storage.js';
import { checkTrial } from '../lib/trial.js';
import { checkPayoutKey, payoutKey } from '../pay/payout-secret.js';

const env = process.env;
checkSiteKind(env);   // a SITE_KIND that is not one: stop here, as the API does (lib/site-kind.js)
checkTrial(env);
checkPayoutKey(env);   // nor without the key that opens the accounts refunds are transferred to, where the fee is taken at Beam
payoutKey(env);   // set wrongly: stop here and name it, as the API does. Not set: the back office opens, and no account can be opened
const devLogin = env.DEV_LOGIN === '1';
if (devLogin && env.NODE_ENV === 'production') throw new Error('DEV_LOGIN must not be on in production');
proxyHops(env);   // no TRUST_PROXY in production: the team's history would keep the proxy's address for everyone (lib/client-ip.js)
adminOriginFrom(env);   // no ADMIN_URL in production: stop here rather than take the customer site's sessions (lib/admin-site.js)
if (!env.BETTER_AUTH_SECRET || env.BETTER_AUTH_SECRET.length < 32) throw new Error('BETTER_AUTH_SECRET must be set (32+ characters)');
/* the API's storage, or stop here: nothing set in production, or STORAGE=s3 with a setting missing (lib/storage.js) */
const storage = adminStorageFromEnv(env);
const db = connectFor('admin', env.DATABASE_ADMIN_URL, { max: 4 });
const app = createAdminApp({ db, secret: env.BETTER_AUTH_SECRET, devLogin, storage });
const port = Number(env.ADMIN_PORT || 8789);
const server = serve({ fetch: app.fetch, port, hostname: listenHost(env) }, (info) => console.log(`หลังบ้าน API ที่ http://localhost:${info.port}/api/admin${devLogin ? ' · DEV_LOGIN: ไม่บังคับ passkey' : ''}`));

const stop = async () => { server.close(); await db.end(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
