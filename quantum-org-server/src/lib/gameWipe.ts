import crypto from 'crypto';
import { db } from '../db';

// After a wipe in the game, an admin clears blueprints and ships here. Two things keep the old
// ones from coming back: uploads of blueprints from before the wipe are left out, and apps see
// the wipe in GET /api/settings and send their ships again, without the ones the wipe took.
// The server can't pick those itself, because apps don't send which ships were bought in game.

/** What apps get to see. A new id tells them to send their blueprints and ships again. */
export interface GameWipe {
  id: string;
  blueprintsBefore: string | null;
  shipsBefore: string | null;
}

interface SavedWipe extends GameWipe {
  at: string;
  previous: Pick<GameWipe, 'blueprintsBefore' | 'shipsBefore'> | null; // null once undone
}

const KEY = 'gameWipe';

async function read(): Promise<SavedWipe | null> {
  const row = await db.get('SELECT value FROM server_settings WHERE key = ?', [KEY]);
  return row ? JSON.parse(row.value) : null;
}

const save = (wipe: SavedWipe) => ({
  sql: `INSERT INTO server_settings (key, value) VALUES (?, ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
  args: [KEY, JSON.stringify(wipe)],
});

export async function getGameWipe(): Promise<GameWipe | null> {
  const wipe = await read();
  return wipe && { id: wipe.id, blueprintsBefore: wipe.blueprintsBefore, shipsBefore: wipe.shipsBefore };
}

/** The wipe that can be undone, or null. */
export async function lastGameWipe() {
  const wipe = await read();
  if (!wipe?.previous) return null;
  const { at, blueprintsBefore, shipsBefore } = wipe;
  return { at, blueprintsBefore, shipsBefore };
}

/** A time without a zone comes from SQLite and is UTC. */
export const toIso = (time: string) => (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(time) ? `${time.replace(' ', 'T')}Z` : time);

/** Whether a blueprint is from before the wipe. Without a date, it is taken to be. */
export function isWiped(discoveredAt: string | null | undefined, wipe: GameWipe | null): boolean {
  if (!wipe?.blueprintsBefore) return false;
  const time = Date.parse(toIso(discoveredAt ?? ''));
  return Number.isNaN(time) || time < Date.parse(wipe.blueprintsBefore);
}

const OLD_BLUEPRINTS = 'FROM member_blueprints WHERE julianday(discovered_at) IS NULL OR julianday(discovered_at) < julianday(?)';

/** How much a wipe at this time would clear, over all members. */
export async function countGameWipe(wipedAt: string) {
  const blueprints = await db.get(`SELECT COUNT(*) AS count ${OLD_BLUEPRINTS}`, [wipedAt]);
  const ships = await db.get('SELECT (SELECT COUNT(*) FROM member_ships) + (SELECT COUNT(*) FROM anonymous_ships) AS count');
  return { blueprints: blueprints.count as number, ships: ships.count as number };
}

const later = (a: string | null, b: string) => (a && a > b ? a : b);

export async function wipeGameData(wipedAt: string, choice: { blueprints: boolean; ships: boolean }) {
  const before = await read();
  const previous = { blueprintsBefore: before?.blueprintsBefore ?? null, shipsBefore: before?.shipsBefore ?? null };
  const cleared = await countGameWipe(wipedAt);
  await db.batch([
    save({
      id: crypto.randomUUID(),
      at: new Date().toISOString(),
      blueprintsBefore: choice.blueprints ? later(previous.blueprintsBefore, wipedAt) : previous.blueprintsBefore,
      shipsBefore: choice.ships ? later(previous.shipsBefore, wipedAt) : previous.shipsBefore,
      previous,
    }),
    ...(choice.blueprints ? [{ sql: `DELETE ${OLD_BLUEPRINTS}`, args: [wipedAt] }] : []),
    ...(choice.ships ? ['member_ships', 'anonymous_ships'].map(table => ({ sql: `DELETE FROM ${table}`, args: [] })) : []),
  ]);
  return { blueprints: choice.blueprints ? cleared.blueprints : 0, ships: choice.ships ? cleared.ships : 0 };
}

/** Accepts everything again, and has the apps send it. Returns false if there is nothing to undo. */
export async function undoGameWipe(): Promise<boolean> {
  const wipe = await read();
  if (!wipe?.previous) return false;
  await db.batch([save({ ...wipe, ...wipe.previous, id: crypto.randomUUID(), previous: null })]);
  return true;
}
