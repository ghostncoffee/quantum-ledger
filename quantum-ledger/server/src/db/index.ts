import { createClient, type Client } from '@libsql/client';
import path from 'path';
import fs from 'fs';
import { backUpAndMigrate } from './backup';
import { findShip, isOldGuess } from '../lib/ships';

const DATA_DIR = path.join(process.env.DATA_DIR || path.join(__dirname, '../../data'));
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

export const DB_PATH = path.join(DATA_DIR, 'game-ledger.db');

export const client: Client = createClient({
  url: `file:${DB_PATH}`,
});

// Thin wrapper matching the better-sqlite3 API style but async
export const wrap = (client: Client) => ({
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
    return { lastInsertRowid: Number(r.lastInsertRowid ?? 0), rowsAffected: r.rowsAffected ?? 0 };
  },
  /** Runs the statements in one transaction: all of them, or none. */
  batch: async (stmts: { sql: string; args: unknown[] }[]): Promise<void> => {
    await client.batch(stmts as any, 'write');
  },
  exec: async (sql: string): Promise<void> => {
    // Execute multiple statements by splitting on semicolons.
    // ponytail: naive split — breaks on a ';' inside a string literal or trigger
    // body. Fine for our static DDL; use a real splitter if a migration needs one.
    const stmts = sql.split(';').map(s => s.trim()).filter(s => s.length > 0);
    for (const stmt of stmts) {
      await client.execute(stmt);
    }
  },
});

export const db = wrap(client);

const CREATE_TABLES = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'UEC',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS crew_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  game_handle TEXT,
  game_id INTEGER REFERENCES games(id),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  crew_min INTEGER NOT NULL DEFAULT 1,
  crew_max INTEGER NOT NULL DEFAULT 1,
  scu_capacity REAL NOT NULL DEFAULT 0,
  game_id INTEGER REFERENCES games(id),
  notes TEXT
);

CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL REFERENCES games(id),
  vehicle_id INTEGER REFERENCES vehicles(id),
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  title TEXT,
  location TEXT,
  started_at TEXT,
  ended_at TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS run_crew (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  crew_member_id INTEGER NOT NULL REFERENCES crew_members(id),
  role TEXT,
  payout_type TEXT NOT NULL DEFAULT 'percentage',
  payout_value REAL NOT NULL DEFAULT 0,
  payout_settled INTEGER NOT NULL DEFAULT 0,
  actual_payout REAL
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER REFERENCES runs(id) ON DELETE SET NULL,
  game_id INTEGER REFERENCES games(id),
  category TEXT NOT NULL,
  item_name TEXT,
  amount REAL NOT NULL,
  notes TEXT,
  date TEXT NOT NULL DEFAULT (date('now'))
);

CREATE TABLE IF NOT EXISTS mining_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  raw_material TEXT NOT NULL,
  quantity_raw REAL NOT NULL,
  location TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS mining_bags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Bag 1',
  capacity_scu REAL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mining_ore_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bag_id INTEGER NOT NULL REFERENCES mining_bags(id) ON DELETE CASCADE,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  material TEXT NOT NULL,
  scu REAL NOT NULL,
  quality INTEGER,
  is_inert INTEGER NOT NULL DEFAULT 0
);

-- Ores whose lines were deleted when they went to a refinery, for the buttons that offer recent ones.
CREATE TABLE IF NOT EXISTS refined_ores (
  game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  material TEXT NOT NULL,
  line_id INTEGER NOT NULL, -- the last line of this ore, which no longer exists
  PRIMARY KEY (game_id, material)
);

CREATE TABLE IF NOT EXISTS refinery_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  station TEXT,
  method TEXT,
  total_cost REAL DEFAULT 0,
  started_at TEXT,
  duration_minutes INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS refining_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER REFERENCES refinery_sessions(id) ON DELETE CASCADE,
  mining_entry_id INTEGER REFERENCES mining_entries(id) ON DELETE CASCADE,
  bag_id INTEGER REFERENCES mining_bags(id) ON DELETE CASCADE,
  refinery_name TEXT,
  refinery_method TEXT,
  input_quantity REAL NOT NULL,
  output_material TEXT NOT NULL,
  output_quantity REAL,
  efficiency REAL,
  cost_to_refine REAL DEFAULT 0,
  started_at TEXT,
  completed_at TEXT,
  duration_minutes INTEGER,
  status TEXT NOT NULL DEFAULT 'pending'
);

CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER REFERENCES runs(id),
  refining_job_id INTEGER REFERENCES refining_jobs(id),
  trading_entry_id INTEGER,
  contract_id INTEGER,
  commodity TEXT NOT NULL,
  quantity_sold REAL NOT NULL,
  price_per_unit REAL NOT NULL,
  total_revenue REAL NOT NULL,
  location TEXT,
  sold_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS trading_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  commodity TEXT NOT NULL,
  quantity_bought REAL NOT NULL,
  buy_price_per_unit REAL NOT NULL,
  total_cost REAL NOT NULL,
  buy_location TEXT,
  sell_location TEXT,
  status TEXT NOT NULL DEFAULT 'in_transit'
);

CREATE TABLE IF NOT EXISTS crafting_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  output_item TEXT NOT NULL,
  output_quantity REAL NOT NULL,
  estimated_value REAL,
  status TEXT NOT NULL DEFAULT 'in_progress',
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS crafting_inputs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  crafting_job_id INTEGER NOT NULL REFERENCES crafting_jobs(id) ON DELETE CASCADE,
  material TEXT NOT NULL,
  quantity_required REAL NOT NULL,
  quantity_used REAL,
  cost_per_unit REAL,
  total_cost REAL
);

CREATE TABLE IF NOT EXISTS contracts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  client_name TEXT,
  description TEXT,
  agreed_payout REAL NOT NULL,
  bonus_payout REAL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS missions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL REFERENCES games(id),
  guid TEXT NOT NULL,
  title TEXT,
  debug_name TEXT,
  generator TEXT,
  contract_definition_id TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  accepted_at TEXT NOT NULL,
  ended_at TEXT,
  last_event_at TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  UNIQUE (game_id, guid)
);

CREATE TABLE IF NOT EXISTS log_payouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL REFERENCES games(id),
  occurred_at TEXT NOT NULL,
  notice_id INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  mission_id INTEGER REFERENCES missions(id),
  ledger_entry_id INTEGER,
  dismissed INTEGER NOT NULL DEFAULT 0,
  UNIQUE (game_id, occurred_at, notice_id)
);

CREATE TABLE IF NOT EXISTS log_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL REFERENCES games(id),
  occurred_at TEXT NOT NULL,
  side TEXT NOT NULL,
  commodity_guid TEXT NOT NULL,
  commodity TEXT,
  shop TEXT NOT NULL,
  total REAL NOT NULL,
  scu REAL,
  box_quantity REAL,
  scu_per_box REAL,
  location TEXT,
  settled INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  UNIQUE (game_id, occurred_at, side, commodity_guid)
);

CREATE TABLE IF NOT EXISTS contract_crew (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  crew_member_id INTEGER NOT NULL REFERENCES crew_members(id),
  role TEXT,
  payout_type TEXT NOT NULL DEFAULT 'percentage',
  payout_value REAL NOT NULL DEFAULT 0,
  payout_settled INTEGER NOT NULL DEFAULT 0,
  actual_payout REAL
);

CREATE TABLE IF NOT EXISTS hauling_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  cargo_type TEXT,
  scu_amount REAL,
  pickup_location TEXT,
  delivery_location TEXT,
  agreed_payout REAL NOT NULL,
  bonus_payout REAL DEFAULT 0,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS inventory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL REFERENCES games(id),
  item TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 0,
  unit_cost REAL,
  location TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS inventory_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inventory_id INTEGER NOT NULL REFERENCES inventory(id),
  run_id INTEGER REFERENCES runs(id),
  type TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit_cost REAL,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL REFERENCES games(id),
  run_id INTEGER REFERENCES runs(id),
  type TEXT NOT NULL,
  category TEXT NOT NULL,
  amount REAL NOT NULL,
  description TEXT NOT NULL,
  date TEXT NOT NULL DEFAULT (date('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS salvage_hauls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Haul 1',
  notes TEXT,
  committed INTEGER NOT NULL DEFAULT 0,
  committed_location TEXT,
  committed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS salvage_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  haul_id INTEGER NOT NULL REFERENCES salvage_hauls(id) ON DELETE CASCADE,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  material TEXT NOT NULL,
  quantity_scu REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS hauling_legs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES hauling_jobs(id) ON DELETE CASCADE,
  cargo_type TEXT,
  scu_amount REAL,
  pickup_location TEXT,
  dropoff_location TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS blueprints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL REFERENCES games(id),
  product_name TEXT NOT NULL,
  mission_guid TEXT,
  mission_debug_name TEXT,
  mission_trigger TEXT,
  discovered_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS removed_blueprints (
  game_id INTEGER NOT NULL REFERENCES games(id),
  product_name TEXT NOT NULL,
  removed_at TEXT NOT NULL,
  PRIMARY KEY (game_id, product_name)
);

CREATE TABLE IF NOT EXISTS read_logs (
  game_id INTEGER NOT NULL REFERENCES games(id),
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  PRIMARY KEY (game_id, name, size)
);

CREATE TABLE IF NOT EXISTS balance_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER REFERENCES runs(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  location TEXT,
  occurred_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  ledger_entry_id INTEGER
);

CREATE TABLE IF NOT EXISTS wipes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL REFERENCES games(id),
  wiped_at TEXT NOT NULL,
  blueprints INTEGER NOT NULL,
  items INTEGER NOT NULL,
  ships INTEGER NOT NULL,
  removed TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS unsent_uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  refused_by TEXT,
  run_id INTEGER,
  entry TEXT
);
`;

export const initDb = () => backUpAndMigrate(client, DB_PATH, () => migrate(db));

/** Brings a database up to this version of the app. Also used on a backup before it is restored. */
export async function migrate(db: ReturnType<typeof wrap>) {
  await db.exec(CREATE_TABLES);

  const vehicleCols = (await db.all('PRAGMA table_info(vehicles)')).map((c: any) => c.name);
  const hadOnlyCrewCount = vehicleCols.includes('crew_count') && !vehicleCols.includes('crew_min');

  // Schema migrations — safe to run multiple times (silently ignored if column already exists)
  const migrations = [
    'ALTER TABLE contracts ADD COLUMN cargo_type TEXT',
    'ALTER TABLE contracts ADD COLUMN scu_amount REAL',
    'ALTER TABLE contracts ADD COLUMN pickup_location TEXT',
    'ALTER TABLE contracts ADD COLUMN delivery_location TEXT',
    'ALTER TABLE crew_members ADD COLUMN is_player INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE contracts ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE contracts ADD COLUMN shared_player_count INTEGER',
    'ALTER TABLE mining_bags ADD COLUMN committed INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE mining_bags ADD COLUMN committed_location TEXT',
    'ALTER TABLE mining_bags ADD COLUMN committed_at TEXT',
    'ALTER TABLE refining_jobs ADD COLUMN duration_minutes INTEGER',
    'ALTER TABLE refining_jobs ADD COLUMN session_id INTEGER REFERENCES refinery_sessions(id) ON DELETE CASCADE',
    'ALTER TABLE refinery_sessions ADD COLUMN game_id INTEGER REFERENCES games(id)',
    'ALTER TABLE hauling_legs ADD COLUMN quantity REAL',
    'ALTER TABLE trading_entries ADD COLUMN box_quantity REAL',
    'ALTER TABLE trading_entries ADD COLUMN scu_per_box REAL',
    'ALTER TABLE vehicles ADD COLUMN crew_min INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE vehicles ADD COLUMN crew_max INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE vehicles ADD COLUMN scu_capacity REAL NOT NULL DEFAULT 0',
    'ALTER TABLE vehicles ADD COLUMN crew_count INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE vehicles ADD COLUMN nickname TEXT',
    'ALTER TABLE vehicles ADD COLUMN origin TEXT', // 'pledge', 'in_game', or NULL while unknown
    'ALTER TABLE vehicles ADD COLUMN added_at TEXT', // NULL for ships from before this was kept
    'ALTER TABLE vehicles ADD COLUMN wipe_id INTEGER', // set once a wipe took the ship. Runs still show its name
    'ALTER TABLE inventory ADD COLUMN added_at TEXT',
    'ALTER TABLE inventory_transactions ADD COLUMN crafting_job_id INTEGER', // stays set when the job is deleted
    'ALTER TABLE runs ADD COLUMN start_balance INTEGER',
    'ALTER TABLE runs ADD COLUMN end_balance INTEGER',
    'ALTER TABLE missions ADD COLUMN payout INTEGER',
    'ALTER TABLE missions ADD COLUMN payout_source TEXT', // 'log' or 'balance'
    'ALTER TABLE missions ADD COLUMN ledger_entry_id INTEGER', // stays set when the entry is deleted
    'ALTER TABLE missions ADD COLUMN balance_change_id INTEGER',
    'ALTER TABLE missions ADD COLUMN run_id INTEGER REFERENCES runs(id)',
    'ALTER TABLE trading_entries ADD COLUMN log_trade_id INTEGER', // set on what was read from the game log, see logTrades.ts
    'ALTER TABLE sales ADD COLUMN log_trade_id INTEGER',
    'ALTER TABLE inventory_transactions ADD COLUMN log_trade_id INTEGER',
    'ALTER TABLE mining_bags ADD COLUMN loads_refined INTEGER NOT NULL DEFAULT 0', // times a refinery emptied it, so that org goals count the next load too
    'ALTER TABLE run_crew ADD COLUMN joined_at TEXT', // NULL for someone who was there from the start
    'ALTER TABLE run_crew ADD COLUMN left_at TEXT', // NULL for someone who stayed until the end
    'ALTER TABLE run_crew ADD COLUMN full_share INTEGER NOT NULL DEFAULT 0', // 1: the time aboard doesn't count
    'ALTER TABLE unsent_uploads ADD COLUMN refused_by TEXT', // the versions of the app and the server that refused it, see orgVersion.ts
    'ALTER TABLE runs ADD COLUMN org_sync INTEGER NOT NULL DEFAULT 1', // 0: the org doesn't get what is logged on this run
    'ALTER TABLE unsent_uploads ADD COLUMN run_id INTEGER',
    'ALTER TABLE unsent_uploads ADD COLUMN entry TEXT', // which bag, haul or contract it is about, see dropHeld
  ];
  for (const sql of migrations) {
    try { await db.run(sql); } catch { /* column already exists */ }
  }

  // Only when the crew range was just added: on any later start this would overwrite it.
  if (hadOnlyCrewCount) {
    await db.run('UPDATE vehicles SET crew_min = crew_count, crew_max = crew_count WHERE crew_count IS NOT NULL');
  }

  // Up to 2.1.0, a hangar import made up the type, crew and cargo of most ships.
  if (!await db.get("SELECT 1 AS yes FROM settings WHERE key = 'cargoGuessesRemoved'")) {
    for (const ship of (await db.all('SELECT id, name, type, crew_min, crew_max, scu_capacity FROM vehicles')).filter(isOldGuess)) {
      await db.run('UPDATE vehicles SET type = ?, scu_capacity = 0, crew_min = 1, crew_max = 1 WHERE id = ?', [findShip(ship.name)?.type ?? ship.type, ship.id]);
    }
    await db.run("INSERT INTO settings (key, value) VALUES ('cargoGuessesRemoved', 'true')");
    await db.run("INSERT OR IGNORE INTO settings (key, value) SELECT 'clanHangarPending', id || ':cargo' FROM games WHERE name = 'Star Citizen'");
  }

  // Migrate refining_jobs: make mining_entry_id nullable and add bag_id column
  // (existing DBs have the old NOT NULL constraint — recreate table to lift it)
  const rjCols = await db.all('PRAGMA table_info(refining_jobs)');
  const hasBagId = (rjCols as any[]).some((c: any) => c.name === 'bag_id');
  if (!hasBagId) {
    await db.run(`CREATE TABLE IF NOT EXISTS refining_jobs_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mining_entry_id INTEGER REFERENCES mining_entries(id) ON DELETE CASCADE,
      bag_id INTEGER REFERENCES mining_bags(id) ON DELETE CASCADE,
      refinery_name TEXT,
      refinery_method TEXT,
      input_quantity REAL NOT NULL,
      output_material TEXT NOT NULL,
      output_quantity REAL,
      efficiency REAL,
      cost_to_refine REAL DEFAULT 0,
      started_at TEXT,
      completed_at TEXT,
      status TEXT NOT NULL DEFAULT 'pending'
    )`);
    await db.run(`INSERT INTO refining_jobs_new
      (id, mining_entry_id, refinery_name, refinery_method, input_quantity,
       output_material, output_quantity, efficiency, cost_to_refine,
       started_at, completed_at, status)
      SELECT id, mining_entry_id, refinery_name, refinery_method, input_quantity,
             output_material, output_quantity, efficiency, cost_to_refine,
             started_at, completed_at, status
      FROM refining_jobs`);
    await db.run('DROP TABLE refining_jobs');
    await db.run('ALTER TABLE refining_jobs_new RENAME TO refining_jobs');
  }

  // Migrate crafting_jobs: make run_id nullable, add game_id for standalone jobs
  const cjCols = await db.all('PRAGMA table_info(crafting_jobs)');
  const cjHasGameId = (cjCols as any[]).some((c: any) => c.name === 'game_id');
  if (!cjHasGameId) {
    await db.run(`CREATE TABLE IF NOT EXISTS crafting_jobs_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id INTEGER REFERENCES runs(id) ON DELETE CASCADE,
      game_id INTEGER REFERENCES games(id),
      output_item TEXT NOT NULL,
      output_quantity REAL NOT NULL,
      estimated_value REAL,
      status TEXT NOT NULL DEFAULT 'in_progress',
      completed_at TEXT
    )`);
    await db.run(`INSERT INTO crafting_jobs_new
      (id, run_id, output_item, output_quantity, estimated_value, status, completed_at)
      SELECT id, run_id, output_item, output_quantity, estimated_value, status, completed_at
      FROM crafting_jobs`);
    await db.run('DROP TABLE crafting_jobs');
    await db.run('ALTER TABLE crafting_jobs_new RENAME TO crafting_jobs');
  }

  // Migrate balance_changes: make run_id nullable, so changes outside a run can be kept
  const bcCols = await db.all('PRAGMA table_info(balance_changes)');
  if (!(bcCols as any[]).some((c: any) => c.name === 'ledger_entry_id')) {
    await db.run('DROP TABLE IF EXISTS balance_changes_new'); // left over if an earlier try was cut short
    await db.run(`CREATE TABLE balance_changes_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id INTEGER REFERENCES runs(id) ON DELETE CASCADE,
      amount INTEGER NOT NULL,
      balance_after INTEGER NOT NULL,
      location TEXT,
      occurred_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      ledger_entry_id INTEGER
    )`);
    await db.run(`INSERT INTO balance_changes_new (id, run_id, amount, balance_after, location, occurred_at, status)
      SELECT id, run_id, amount, balance_after, location, occurred_at, status FROM balance_changes`);
    await db.run('DROP TABLE balance_changes');
    await db.run('ALTER TABLE balance_changes_new RENAME TO balance_changes');
  }
  // When the balance moved, or NULL if it moved more than once before it settled
  try { await db.run('ALTER TABLE balance_changes ADD COLUMN changed_at TEXT'); } catch { /* column already exists */ }

  // Deduplicate existing blueprints before enforcing the unique index
  try {
    await db.run(`
      DELETE FROM blueprints
      WHERE id NOT IN (
        SELECT MIN(id)
        FROM blueprints
        GROUP BY game_id, product_name, mission_guid, mission_trigger
      )
    `);
    await db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_blueprints_unique ON blueprints(game_id, product_name, mission_guid, mission_trigger)');
  } catch (err) {
    console.warn('[db] Could not create unique blueprint index during init:', err);
  }

  // Seed default games if empty
  const count = await db.get('SELECT COUNT(*) as c FROM games');
  if ((count?.c ?? 0) === 0) {
    await db.run("INSERT INTO games (name, currency) VALUES ('Star Citizen', 'UEC')");
    await db.run("INSERT INTO games (name, currency) VALUES ('EVE Online', 'ISK')");
    await db.run("INSERT INTO games (name, currency) VALUES ('Elite Dangerous', 'Credits')");
  }
}
