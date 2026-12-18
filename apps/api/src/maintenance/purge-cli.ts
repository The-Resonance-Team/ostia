/**
 * Purges Workspaces whose deletion retention window has ended.
 *
 * Run from the deployment with DATABASE_URL set (the migration role is fine:
 * this is a cross-Workspace maintenance query, not a tenant request):
 *
 *   bun run purge
 *
 * It prints one JSON line with the purged Workspace ids, and exits 0 even when
 * nothing was due, so a scheduler can run it on a timer.
 */
import { AccountData, accountDataConfigFromEnv } from '../platform/account/account-data';
import { AuditLog } from '../platform/audit/audit-log';
import { SqlDatabase } from '../platform/database';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}
const db = new SqlDatabase(databaseUrl);
try {
  const account = new AccountData(db, new AuditLog(db), accountDataConfigFromEnv());
  const purged = await account.purgeDue();
  console.log(JSON.stringify({ event: 'account.purge', purged, at: new Date().toISOString() }));
} finally {
  await db.close();
}
