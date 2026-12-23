import { db } from '../db';

export interface WipeChoice {
  blueprints: boolean;
  items: boolean;
  ships: boolean;
}

export interface WipeCounts {
  blueprints: number;
  items: number;
  ships: number;
}

interface Removed {
  blueprints: any[];
  inventory: any[];
  inventory_transactions: any[];
  ships: number;
}

/** The log monitor skips blueprints from before this time, or it would bring them back. */
export const LAST_WIPE_KEY = 'lastWipeAt';

// Times are stored both as ISO and as SQLite's own format. julianday() reads either as UTC.
const before = (column: string) => `julianday(${column}) < julianday(?)`;
// Without a date, it is from before dates were kept.
const BLUEPRINTS = `FROM blueprints WHERE game_id = ? AND ${before('discovered_at')}`;
const ITEMS = `FROM inventory WHERE game_id = ? AND (added_at IS NULL OR ${before('added_at')})`;
const OLD_SHIP = `(added_at IS NULL OR ${before('added_at')})`;
const OLD_IN_GAME = `origin = 'in_game' AND ${OLD_SHIP}`;
/** Ships that the org's wipe may have taken. One marked Not set could have been bought in game. */
export const MAYBE_WIPED = `origin IS NOT 'pledge' AND ${OLD_SHIP}`;
const SHIPS = `FROM vehicles WHERE game_id = ? AND wipe_id IS NULL AND ${OLD_IN_GAME}`;

/** For queries on bags and hauls that sit at a station: leaves out what a wipe took. Runs still show them. */
export const NOT_WIPED = (time: string, gameId: string) => `NOT EXISTS (
  SELECT 1 FROM wipes w WHERE w.items = 1 AND w.game_id = ${gameId} AND julianday(${time}) < julianday(w.wiped_at))`;

const count = async (from: string, args: unknown[]) => Number((await db.get(`SELECT COUNT(*) AS n ${from}`, args)).n);

/** How much a wipe at this time would clear. */
export async function countWipe(gameId: number, wipedAt: string): Promise<WipeCounts & { shipsNotSet: number }> {
  const [blueprints, items, ships, shipsNotSet] = await Promise.all([
    count(BLUEPRINTS, [gameId, wipedAt]),
    count(ITEMS, [gameId, wipedAt]),
    count(SHIPS, [gameId, wipedAt]),
    count('FROM vehicles WHERE game_id = ? AND wipe_id IS NULL AND origin IS NULL', [gameId]),
  ]);
  return { blueprints, items, ships, shipsNotSet };
}

/** Blueprints read from the log are kept out from the latest wipe that is still in place. */
const updateLastWipe = [
  { sql: 'DELETE FROM settings WHERE key = ?', args: [LAST_WIPE_KEY] },
  {
    sql: `INSERT INTO settings (key, value)
          SELECT ?, MAX(wiped_at) FROM wipes WHERE blueprints = 1 HAVING MAX(wiped_at) IS NOT NULL`,
    args: [LAST_WIPE_KEY],
  },
];

/** Clears what was there before `wipedAt`, and keeps it aside so that undoWipe can bring it back. */
export async function wipe(gameId: number, wipedAt: string, choice: WipeChoice): Promise<WipeCounts> {
  const args = [gameId, wipedAt];
  const blueprints = choice.blueprints ? await db.all(`SELECT * ${BLUEPRINTS}`, args) : [];
  const inventory = choice.items ? await db.all(`SELECT * ${ITEMS}`, args) : [];
  const ships = choice.ships ? (await db.all(`SELECT id ${SHIPS}`, args)).map(s => s.id) : [];
  const ids = (rows: any[]) => JSON.stringify(rows.map(r => r.id));
  const inList = 'IN (SELECT value FROM json_each(?))';
  const transactions = await db.all(
    `SELECT * FROM inventory_transactions WHERE inventory_id ${inList}`, [ids(inventory)]);

  const removed: Removed = { blueprints, inventory, inventory_transactions: transactions, ships: ships.length };
  await db.batch([
    {
      sql: 'INSERT INTO wipes (game_id, wiped_at, blueprints, items, ships, removed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      args: [gameId, wipedAt, Number(choice.blueprints), Number(choice.items), Number(choice.ships),
        JSON.stringify(removed), new Date().toISOString()],
    },
    // Hidden rather than deleted, because runs refer to the ship they were flown with.
    { sql: `UPDATE vehicles SET wipe_id = (SELECT MAX(id) FROM wipes) WHERE id ${inList}`, args: [JSON.stringify(ships)] },
    { sql: `DELETE FROM blueprints WHERE id ${inList}`, args: [ids(blueprints)] },
    { sql: `DELETE FROM inventory_transactions WHERE inventory_id ${inList}`, args: [ids(inventory)] },
    { sql: `DELETE FROM inventory WHERE id ${inList}`, args: [ids(inventory)] },
    ...updateLastWipe,
  ]);
  return { blueprints: blueprints.length, items: inventory.length, ships: ships.length };
}

/** The latest wipe, which is the one that can be undone. What it wasn't meant to clear is null. */
export async function lastWipe(gameId: number) {
  const row = await db.get('SELECT * FROM wipes WHERE game_id = ? ORDER BY id DESC LIMIT 1', [gameId]);
  if (!row) return null;
  const removed: Removed = JSON.parse(row.removed);
  return {
    id: row.id as number,
    wipedAt: row.wiped_at as string,
    createdAt: row.created_at as string,
    blueprints: row.blueprints ? removed.blueprints.length : null,
    items: row.items ? removed.inventory.length : null,
    ships: row.ships ? removed.ships : null,
  };
}

/** Brings back what the latest wipe cleared. Returns the blueprints, or null if this isn't the latest one. */
export async function undoWipe(gameId: number, id: number): Promise<any[] | null> {
  const row = await db.get('SELECT * FROM wipes WHERE game_id = ? ORDER BY id DESC LIMIT 1', [gameId]);
  if (row?.id !== id) return null;
  const removed: Removed = JSON.parse(row.removed);

  // Clearing the stock also made it possible to delete the runs its history refers to.
  const runs = new Set((await db.all('SELECT id FROM runs')).map(r => r.id));
  const transactions = removed.inventory_transactions.map(t => ({ ...t, run_id: runs.has(t.run_id) ? t.run_id : null }));

  // Ids are never reused, so every row can have its own back.
  const insert = (table: string, rows: any[]) => rows.map(r => ({
    sql: `INSERT OR IGNORE INTO ${table} (${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map(() => '?').join(', ')})`,
    args: Object.values(r),
  }));
  await db.batch([
    ...insert('blueprints', removed.blueprints),
    ...insert('inventory', removed.inventory),
    ...insert('inventory_transactions', transactions),
    { sql: 'UPDATE vehicles SET wipe_id = NULL WHERE wipe_id = ?', args: [id] },
    { sql: 'DELETE FROM wipes WHERE id = ?', args: [id] },
    // Old logs that were read while the wipe was in place had their blueprints left out.
    { sql: 'DELETE FROM read_logs WHERE game_id = ?', args: [gameId] },
    ...updateLastWipe,
  ]);
  return removed.blueprints;
}
