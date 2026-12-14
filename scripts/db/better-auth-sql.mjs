/* Writes the SQL Better Auth still needs (0004_better_auth.sql made its tables, 0005 the phone columns) from the same settings the API uses,
   by asking Better Auth what it would create or add in the "auth" schema of a database where the earlier migrations ran:
     node --env-file=.env scripts/db/better-auth-sql.mjs */
import { writeFileSync } from 'node:fs';
import { getMigrations } from 'better-auth/db/migration';
import { connect } from '../../server/db.js';
import { createAuth } from '../../server/better-auth.js';

const worker = connect(process.env.DATABASE_WORKER_URL, { max: 1 });
const auth = createAuth({ workerUrl: process.env.DATABASE_WORKER_URL, worker, baseURL: 'http://localhost:5192', secret: 'x'.repeat(32), devLogin: false });
const { toBeCreated, toBeAdded, compileMigrations } = await getMigrations(auth.options);
console.log('create:', toBeCreated.map((t) => t.table).join(', '), '· add:', toBeAdded.map((t) => t.table).join(', ') || '-');
const sql = await compileMigrations();
writeFileSync(process.argv[2] || '/dev/stdout', sql);
await auth.close(); await worker.end();
