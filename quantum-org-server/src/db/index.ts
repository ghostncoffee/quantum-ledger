import { createClient, type Client } from '@libsql/client';
import fs from 'fs';
import path from 'path';
import { config } from '../config/env';
import { backUpAndMigrate, backupPaths } from './backup';
import { correctCargo } from '../lib/cargo';

if (!fs.existsSync(config.dataDir)) fs.mkdirSync(config.dataDir, { recursive: true });

const DB_PATH = path.join(config.dataDir, 'clan-data-server.db');

const client: Client = createClient({
  url: `file:${DB_PATH}`,
});

// Thin async wrapper around the libsql client, matching the offline tool's db style.
export const db = {
  all: async (sql: string, args: unknown[] = []): Promise<any[]> => {
    const r = await client.execute({ sql, args: args as any });
    return r.rows as any[];
  },
  get: async (sql: string, args: unknown[] = []): Promise<any | null> => {
    const r = await client.execute({ sql, args: args as any });
    return (r.rows[0] as any) ?? null;
  },
  run: async (sql: string, args: unknown[] = []): Promise<{ lastInsertRowid: number; rowsAffected: number }> => {
    const r = await client.execute({ sql, args: args as any });
    return { lastInsertRowid: Number(r.lastInsertRowid ?? 0), rowsAffected: r.rowsAffected };
  },
  /** Runs the statements in one transaction: all of them, or none. */
  batch: async (stmts: { sql: string; args: unknown[] }[]): Promise<number[]> => {
    const results = await client.batch(stmts as any, 'write');
    return results.map(r => r.rowsAffected);
  },
  exec: async (sql: string): Promise<void> => {
    // ponytail: naive split — breaks if a statement contains a ';' inside a string
    // literal or trigger body. Fine for our static DDL; switch to client.executeMultiple
    // (or a real splitter) if a migration ever needs an embedded semicolon.
    const stmts = sql.split(';').map(s => s.trim()).filter(s => s.length > 0);
    for (const stmt of stmts) {
      await client.execute(stmt);
    }
  },
};

const CREATE_TABLES = `
CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  first_seen TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT NOT NULL DEFAULT (datetime('now')),
  metadata TEXT
);

CREATE TABLE IF NOT EXISTS uploaded_sessions (
  id TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES members(id),
  session_type TEXT NOT NULL,
  session_data TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  dedupe_hash TEXT NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  processed INTEGER NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_dedupe ON uploaded_sessions(member_id, dedupe_hash);
CREATE INDEX IF NOT EXISTS idx_sessions_member_type ON uploaded_sessions(member_id, session_type);
CREATE INDEX IF NOT EXISTS idx_sessions_type ON uploaded_sessions(session_type);
CREATE INDEX IF NOT EXISTS idx_sessions_occurred ON uploaded_sessions(occurred_at);

CREATE TABLE IF NOT EXISTS activity_log (
  id TEXT PRIMARY KEY,
  member_id TEXT REFERENCES members(id),
  activity_type TEXT NOT NULL,
  description TEXT NOT NULL,
  amount REAL,
  occurred_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_activity_occurred ON activity_log(occurred_at);
CREATE INDEX IF NOT EXISTS idx_activity_member ON activity_log(member_id, occurred_at);

CREATE TABLE IF NOT EXISTS member_ships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  nickname TEXT,
  type TEXT NOT NULL,
  scu_capacity REAL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ships_member ON member_ships(member_id);

CREATE TABLE IF NOT EXISTS anonymous_codes (
  code TEXT PRIMARY KEY,
  seen_on TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS anonymous_ships (
  owner TEXT NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  scu_capacity REAL,
  PRIMARY KEY (owner, position)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS member_blueprints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  product_name TEXT NOT NULL,
  mission_trigger TEXT,
  discovered_at TEXT,
  synced_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(member_id, product_name)
);

CREATE INDEX IF NOT EXISTS idx_blueprints_member ON member_blueprints(member_id);
CREATE INDEX IF NOT EXISTS idx_blueprints_name ON member_blueprints(product_name);

CREATE TABLE IF NOT EXISTS session_totals (
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  session_type TEXT NOT NULL,
  session_count INTEGER NOT NULL,
  amount REAL NOT NULL,
  PRIMARY KEY (member_id, session_type)
);

CREATE TABLE IF NOT EXISTS discord_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS member_tokens (
  member_id TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS deleted_names (
  name_hash TEXT PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS link_requests (
  discord_id TEXT PRIMARY KEY,
  discord_name TEXT NOT NULL,
  username TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ops (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  roles TEXT NOT NULL,
  channel_id TEXT,
  message_id TEXT,
  event_id TEXT,
  cancelled INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS op_signups (
  op_id TEXT NOT NULL REFERENCES ops(id) ON DELETE CASCADE,
  discord_id TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  ship TEXT,
  signed_up_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (op_id, discord_id)
);

CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  activity TEXT NOT NULL,
  material TEXT,
  amount REAL NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ends_at TEXT,
  closed_at TEXT,
  channel_id TEXT,
  message_id TEXT
);

CREATE TABLE IF NOT EXISTS goal_contributions (
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  entry TEXT NOT NULL,
  amount REAL NOT NULL,
  PRIMARY KEY (goal_id, member_id, entry)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS server_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

/** Returns whether this server is new, so it has no data from an earlier start. */
export async function initDb(): Promise<boolean> {
  // Without this, deleted rows stay readable in the file until something overwrites them.
  await client.execute('PRAGMA secure_delete = ON');
  const isNew = await backUpAndMigrate(client, DB_PATH, migrate);
  await cleanOnce();
  return isNew;
}

/** Clears what earlier versions deleted but left readable in the file, such as old ship lists. */
async function cleanOnce(): Promise<void> {
  if (await db.get("SELECT 1 AS yes FROM server_settings WHERE key = 'databaseCleaned'")) return;
  try {
    await db.run('VACUUM');
    await db.run("INSERT INTO server_settings (key, value) VALUES ('databaseCleaned', 'true')");
  } catch (err) {
    console.error('[db] Could not clean up the database file. Trying again at the next start:', err);
  }
}

export const backupFiles = () => backupPaths(DB_PATH);

/** Deletes rows from the copies from before updates too. The rest of each copy stays, to go back to. */
export async function clearBackups(rows: { table: string; where?: string }[]): Promise<void> {
  for (const file of backupFiles()) {
    const copy = createClient({ url: `file:${file}` });
    try {
      let deleted = 0;
      for (const { table, where } of rows) {
        const exists = (await copy.execute({ sql: "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", args: [table] })).rows.length > 0;
        if (exists) deleted += (await copy.execute(`DELETE FROM ${table}${where ? ` WHERE ${where}` : ''}`)).rowsAffected;
      }
      if (deleted) await copy.execute('VACUUM');
    } finally { copy.close(); }
  }
}

/** Copies from before updates still name members whose data is deleted later. */
export const deleteBackups = () => backupFiles().forEach(file => fs.rmSync(file, { force: true }));

async function migrate(): Promise<void> {
  await db.exec(CREATE_TABLES);
  await db.run('DROP TABLE IF EXISTS clan_stats'); // earlier versions filled it, but nothing read it
  // It holds the Discord bot's token, so only the server's own user may read it.
  // Does nothing on Windows, or where the folder's file system has no permissions.
  try { fs.chmodSync(DB_PATH, 0o600); } catch { /* keeps working without */ }
  // Idempotent migration: add status column to members (default 'approved' so
  // existing rows stay visible after a server upgrade).
  await db.run("ALTER TABLE members ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'")
    .catch(() => { /* column already exists — safe to ignore */ });
  await db.run('ALTER TABLE members ADD COLUMN discord_id TEXT')
    .catch(() => { /* column already exists — safe to ignore */ });
  await db.run('ALTER TABLE ops ADD COLUMN reminded INTEGER NOT NULL DEFAULT 0')
    .catch(() => { /* column already exists — safe to ignore */ });
  await db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_members_discord ON members(discord_id)');
  await correctCargoOnce();
}

/** Apps before 2.1.1 sent made-up cargo amounts. */
async function correctCargoOnce(): Promise<void> {
  if (await db.get("SELECT 1 AS yes FROM server_settings WHERE key = 'cargoCorrected'")) return;
  const members = await db.all('SELECT id, name, type, scu_capacity FROM member_ships');
  const anonymous = await db.all('SELECT owner, position, name, type, scu_capacity FROM anonymous_ships');
  await db.batch([
    ...members.map(correctCargo).map(s => ({ sql: 'UPDATE member_ships SET type = ?, scu_capacity = ? WHERE id = ?', args: [s.type, s.scu_capacity, s.id] })),
    ...anonymous.map(correctCargo).map(s => ({ sql: 'UPDATE anonymous_ships SET type = ?, scu_capacity = ? WHERE owner = ? AND position = ?', args: [s.type, s.scu_capacity, s.owner, s.position] })),
    { sql: "INSERT INTO server_settings (key, value) VALUES ('cargoCorrected', 'true')", args: [] },
  ]);
}
