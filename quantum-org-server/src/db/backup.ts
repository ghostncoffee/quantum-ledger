import type { Client } from '@libsql/client';
import fs from 'fs';
import path from 'path';

/** Raise this when a release changes existing data or tables, so that a copy is made before it does. */
const DATA_VERSION = 4;

export const backupPath = (dbPath: string) => path.join(path.dirname(dbPath), `backup-before-update-${DATA_VERSION}.db`);

/** The copies from before this update and earlier ones. */
export function backupPaths(dbPath: string): string[] {
  const dir = path.dirname(dbPath);
  return fs.readdirSync(dir).filter(name => /^backup-before-update-\d+\.db$/.test(name)).map(name => path.join(dir, name));
}

/**
 * Runs `migrate`, after saving a copy of a database that an older version made. A copy that
 * can't be made, for example because the disk is full, doesn't stop the update.
 * Returns whether the database is new.
 */
export async function backUpAndMigrate(client: Client, dbPath: string, migrate: () => Promise<void>): Promise<boolean> {
  const isOld = Number((await client.execute('PRAGMA user_version')).rows[0][0]) < DATA_VERSION;
  const isEmpty = Number((await client.execute('SELECT COUNT(*) FROM sqlite_master')).rows[0][0]) === 0;
  const backup = backupPath(dbPath);
  // An existing copy is from an update that was cut short, and holds the older data.
  if (isOld && !isEmpty && !fs.existsSync(backup)) {
    const unfinished = `${backup}.tmp`;
    try {
      fs.rmSync(unfinished, { force: true });
      await client.execute({ sql: 'VACUUM INTO ?', args: [unfinished] });
      try { fs.chmodSync(unfinished, 0o600); } catch { /* a file system without permissions */ }
      fs.renameSync(unfinished, backup);
      console.log(`[db] Saved a copy from before the update as ${backup}`);
    } catch (err) {
      console.error('[db] Could not save a copy before the update:', err);
      try { fs.rmSync(unfinished, { force: true }); } catch { /* tried again next time */ }
    }
  }
  await migrate();
  if (isOld) await client.execute(`PRAGMA user_version = ${DATA_VERSION}`);
  return isEmpty;
}
