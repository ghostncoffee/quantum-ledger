import { createClient, type Client } from '@libsql/client';
import fs from 'fs';
import path from 'path';
import { client, db, DB_PATH, migrate, wrap } from '../db';
import { DATA_VERSION } from '../db/backup';
import { forgetRunsOfUploads } from './clanSync';

/** Left out of backups, because these files get copied to other disks and cloud storage. */
const SECRETS = ['clanAuthToken', 'telemetryPassphrase'];
/** When a backup was made. Only in the backup itself. */
const MADE_AT = 'backupMadeAt';

/**
 * Settings that belong together, and to this computer. Where `key` is set here, a restore keeps all
 * of them. That way a token is never sent to a server address that came from a file.
 */
const THIS_COMPUTER = [
  {
    key: 'clanAuthToken',
    keep: [
      'clanSyncEnabled', 'clanHandle', 'clanServerUrl', 'clanServerId', 'clanAuthToken',
      // The org server knows this app's ships under the code in use here, not under an older one.
      'clanAnonymousFleet', 'clanFleetCode', 'clanFleetCodeSent',
    ],
  },
  { key: 'telemetryPassphrase', keep: ['telemetryEnabled', 'telemetryPassphrase'] },
  { key: 'logPath', keep: ['logPath'] },
];
/**
 * What this computer still has to send to its org. A restore leaves it alone: what waits in a file
 * may have been sent since, or may be meant for another org. Only what was held back is dropped.
 */
const UNSENT = 'unsent_uploads';
/** These can't work without their secret, so they are off until it is entered again. */
const NEEDS_SECRET = ['clanSyncEnabled', 'telemetryEnabled'];

/** Why a file can't be restored, in words for the user. */
export class BackupError extends Error {}

export interface BackupContents {
  /** Null for a copy that wasn't made with the Back up button. */
  madeAt: string | null;
  runs: number;
  ledgerEntries: number;
  ships: number;
  blueprints: number;
}

const dataDir = path.dirname(DB_PATH);

// ─── Temporary files ─────────────────────────────────────────────────────────
// Kept next to the database, where only this user can read them. Windows can't delete a file that
// is still open, and a closed database can stay open for a while, so the rest goes at the next start.

const TEMPORARY = 'backup-temp-';

export const makeFolder = () => fs.mkdtempSync(path.join(dataDir, TEMPORARY));

export function removeFolder(folder: string): void {
  try {
    fs.rmSync(folder, { recursive: true, force: true });
  } catch (err) {
    console.warn('[backup] A temporary file is still in use. It is removed at the next start:', err);
  }
}

/** Call at the start of the app, before anything here is used. */
export function removeLeftovers(): void {
  for (const name of fs.readdirSync(dataDir)) {
    if (name.startsWith(TEMPORARY) || /^backup-before-restore-\d+\.db\.tmp$/.test(name)) removeFolder(path.join(dataDir, name));
  }
}

type Db = ReturnType<typeof wrap>;

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;
const marks = (list: unknown[]) => list.map(() => '?').join(', ');

const tablesOf = async (d: Db): Promise<string[]> =>
  (await d.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")).map(t => t.name);
const columnsOf = async (d: Db, table: string): Promise<string[]> =>
  (await d.all(`PRAGMA table_info(${q(table)})`)).map(c => c.name);

async function openFile<T>(file: string, use: (client: Client, d: Db) => Promise<T>): Promise<T> {
  const opened = createClient({ url: `file:${file}` });
  try {
    return await use(opened, wrap(opened));
  } finally {
    opened.close();
  }
}

export async function contents(d: Db = db): Promise<BackupContents> {
  const count = async (from: string) => Number((await d.get(`SELECT COUNT(*) AS n FROM ${from}`)).n);
  return {
    madeAt: (await d.get('SELECT value FROM settings WHERE key = ?', [MADE_AT]))?.value ?? null,
    runs: await count('runs'),
    ledgerEntries: await count('ledger_entries'),
    ships: await count('vehicles WHERE wipe_id IS NULL'),
    blueprints: await count('blueprints'),
  };
}

/** Writes all data to a new file, without the secrets. */
export async function writeBackup(file: string): Promise<void> {
  await client.execute({ sql: 'VACUUM INTO ?', args: [file] });
  await openFile(file, async (opened, d) => {
    await d.run(`DELETE FROM settings WHERE key IN (${marks(SECRETS)})`, SECRETS);
    await d.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [MADE_AT, new Date().toISOString()]);
    // Deleted values stay readable in the file until it is rewritten.
    await opened.execute('VACUUM');
  });
}

/** Checks a file someone picked, and brings it up to this version so that it can be restored. */
export async function prepareBackup(file: string): Promise<BackupContents> {
  const notOurs = () => new BackupError("This isn't a Quantum Ledger backup. Pick a file you saved with Back up.");
  const damaged = () => new BackupError("This backup is damaged, so it can't be restored. Try another copy of it.");
  const newer = () => new BackupError('This backup is from a newer version of Quantum Ledger. Update the app, then restore it.');

  const head = Buffer.alloc(16);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
  if (head.toString('latin1') !== 'SQLite format 3\0') throw notOurs();

  return openFile(file, async (_opened, d) => {
    try {
      const check = await d.get('PRAGMA quick_check(1)');
      if (check?.quick_check !== 'ok') throw damaged();
      const tables = await tablesOf(d);
      const extras = await d.get("SELECT COUNT(*) AS n FROM sqlite_master WHERE type IN ('trigger', 'view')");
      if (!['games', 'runs', 'settings', 'vehicles'].every(t => tables.includes(t)) || Number(extras.n) > 0) throw notOurs();
      if (Number((await d.get('PRAGMA user_version')).user_version) > DATA_VERSION) throw newer();

      await migrate(d);
      // Anything this version doesn't know would be lost without a word.
      for (const table of await tablesOf(d)) {
        const known = await columnsOf(db, table);
        if ((await columnsOf(d, table)).some(c => !known.includes(c))) throw newer();
      }
      return await contents(d);
    } catch (err) {
      if (err instanceof BackupError) throw err;
      console.error('[backup] Could not read the file:', err);
      throw damaged();
    }
  });
}

/** Replaces all data with that of a prepared file: all of it, or nothing if anything goes wrong. */
async function replaceData(file: string): Promise<void> {
  const settings = new Map((await db.all('SELECT key, value FROM settings')).map(s => [s.key, s.value]));
  const kept = THIS_COMPUTER.filter(c => settings.get(c.key)).flatMap(c => c.keep);
  const off = NEEDS_SECRET.filter(k => !kept.includes(k));
  const remove = [...SECRETS, ...kept, MADE_AT];

  await client.execute({ sql: 'ATTACH DATABASE ? AS backup', args: [file] });
  try {
    const stmts: { sql: string; args: any[] }[] = [...forgetRunsOfUploads];
    for (const table of (await tablesOf(db)).filter(t => t !== UNSENT)) {
      const columns = (await columnsOf(db, table)).map(q).join(', ');
      stmts.push(
        { sql: `DELETE FROM main.${q(table)}`, args: [] },
        { sql: `INSERT INTO main.${q(table)} (${columns}) SELECT ${columns} FROM backup.${q(table)}`, args: [] },
      );
    }
    stmts.push(
      // Ids of deleted records are never used again, also after a restore.
      { sql: 'DELETE FROM main.sqlite_sequence WHERE name <> ?', args: [UNSENT] },
      { sql: 'INSERT INTO main.sqlite_sequence (name, seq) SELECT name, seq FROM backup.sqlite_sequence WHERE name <> ?', args: [UNSENT] },
      { sql: `DELETE FROM main.settings WHERE key IN (${marks(remove)})`, args: remove },
      ...off.map(key => ({ sql: "UPDATE main.settings SET value = 'false' WHERE key = ?", args: [key] })),
      ...kept.filter(k => settings.has(k)).map(k => ({
        sql: 'INSERT INTO main.settings (key, value) VALUES (?, ?)', args: [k, settings.get(k)],
      })),
    );
    // One transaction, with foreign keys off, so that the order of the tables doesn't matter.
    await client.migrate(stmts);
  } finally {
    await client.execute('DETACH DATABASE backup');
  }
}

// ─── Going back ──────────────────────────────────────────────────────────────
// Each restore first saves the data it replaces next to the database.

const COPY_NAME = /^backup-before-restore-(\d+)\.db$/;
/** The copy from before the latest restore that wasn't undone. */
function latestCopy(): { file: string; at: number } | null {
  const times = fs.readdirSync(dataDir).map(name => Number(COPY_NAME.exec(name)?.[1])).filter(Boolean);
  if (times.length === 0) return null;
  const at = Math.max(...times);
  return { file: path.join(dataDir, `backup-before-restore-${at}.db`), at };
}

/** When the latest restore was that can be undone, or null. */
export function lastRestore(): string | null {
  const copy = latestCopy();
  return copy && new Date(copy.at).toISOString();
}

/** Restores a file that prepareBackup accepted. Nothing changes if the current data can't be saved first. */
export async function restoreBackup(file: string): Promise<void> {
  const copy = path.join(dataDir, `backup-before-restore-${Date.now()}.db`);
  const unfinished = `${copy}.tmp`;
  try {
    await client.execute({ sql: 'VACUUM INTO ?', args: [unfinished] });
    try { fs.chmodSync(unfinished, 0o600); } catch { /* a file system without permissions */ }
    fs.renameSync(unfinished, copy);
  } catch (err) {
    console.error('[backup] Could not save a copy before restoring:', err);
    fs.rmSync(unfinished, { force: true });
    throw new BackupError("Your current data couldn't be saved first, so nothing was restored. Check that the disk isn't full.");
  }
  try {
    await replaceData(file);
  } catch (err) {
    fs.rmSync(copy, { force: true });
    throw err;
  }
}

/** Brings back the data from before the latest restore. Returns false when there is none. */
export async function undoRestore(): Promise<boolean> {
  const copy = latestCopy();
  if (!copy) return false;
  // Works from a duplicate, so that Windows lets the copy itself be deleted.
  const folder = makeFolder();
  try {
    const file = path.join(folder, 'undo.db');
    fs.copyFileSync(copy.file, file);
    await prepareBackup(file); // an app update may have come in between
    await replaceData(file);
  } finally {
    removeFolder(folder);
  }
  fs.rmSync(copy.file, { force: true });
  return true;
}
