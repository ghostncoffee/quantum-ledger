import { createClient } from '@libsql/client';
import crypto from 'crypto';
import fs from 'fs';
import { config } from '../config/env';
import { backupFile, db } from '../db';
import { logger } from './logger';

// The fleet is anonymous while the org's switch is on, or while any member's app uses a code. A
// member who wants this has their app send ships under a random code instead of their name. All
// other apps send ships as always, and the server takes the owner off before storing them.
//
// To replace someone's earlier list it still has to recognise it, so those ships are kept under a
// keyed hash of the member's id. The key is in the data folder's .env, so the database alone
// doesn't say whose ships they are. Whoever runs the server could work it out.
//
// Both tables are sorted by that hash or code instead of by when a row was added, because that
// order could be matched with the server's log.

/** What an app sends as its username instead of the member's name. */
export const isFleetCode = (username: string) => /^anonymous#\d{12}#$/.test(username);
/** Nobody can be a member under a name like that. */
export const looksLikeFleetCode = (username: string) => /^anonymous#/i.test(username);

/** Apps repeat their code every day. One that stays away this long is dropped, with its ships. */
const CODE_KEPT_DAYS = 30;

export interface UploadedShip {
  name: string;
  nickname?: string | null;
  type: string;
  scu_capacity?: number | null;
}

export const ownerHash = (memberId: string) => crypto.createHmac('sha256', config.fleetKey).update(memberId).digest('hex');

/** How many members use a code. */
export const countAnonymousMembers = async (): Promise<number> =>
  (await db.get('SELECT COUNT(*) AS count FROM anonymous_codes')).count;

export async function isFleetAnonymous(): Promise<boolean> {
  const row = await db.get(`SELECT EXISTS (SELECT 1 FROM server_settings WHERE key = 'anonymousFleet' AND value = 'true')
    OR EXISTS (SELECT 1 FROM anonymous_codes) AS yes`);
  return Boolean(row.yes);
}

// One change at a time, so that no owner is stored just after they were all removed.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const result = queue.then(change);
  queue = result.catch(() => {});
  return result;
}

const insertAnonymous = (owner: string, ships: UploadedShip[]) => ships.map((ship, position) => ({
  sql: 'INSERT INTO anonymous_ships (owner, position, name, type, scu_capacity) VALUES (?, ?, ?, ?, ?)',
  args: [owner, position, ship.name, ship.type, ship.scu_capacity ?? null], // a nickname can give its owner away
}));

/** Replaces the ships of a member. */
export const saveMemberShips = (memberId: string, ships: UploadedShip[]) => inTurn(async () => {
  const owner = ownerHash(memberId);
  await db.batch([
    { sql: 'DELETE FROM member_ships WHERE member_id = ?', args: [memberId] },
    { sql: 'DELETE FROM anonymous_ships WHERE owner = ?', args: [owner] },
    ...(await isFleetAnonymous() ? insertAnonymous(owner, ships) : ships.map(ship => ({
      sql: 'INSERT INTO member_ships (member_id, name, nickname, type, scu_capacity) VALUES (?, ?, ?, ?, ?)',
      args: [memberId, ship.name, ship.nickname ?? null, ship.type, ship.scu_capacity ?? null],
    }))),
  ]);
});

/** Replaces the ships sent under a code, or with null, forgets the code. */
export const saveCodeShips = (code: string, ships: UploadedShip[] | null) => inTurn(async () => {
  await db.batch([
    { sql: 'DELETE FROM anonymous_ships WHERE owner = ?', args: [code] },
    ships
      // Only the day, because the exact time would match the same app's other uploads.
      ? { sql: "INSERT INTO anonymous_codes (code, seen_on) VALUES (?, date('now')) ON CONFLICT (code) DO UPDATE SET seen_on = excluded.seen_on", args: [code] }
      : { sql: 'DELETE FROM anonymous_codes WHERE code = ?', args: [code] },
    ...insertAnonymous(code, ships ?? []),
  ]);
  await applyAnonymity();
});

/** Call after changing the org's switch. */
export const updateFleet = () => inTurn(applyAnonymity);

/** Forgets codes that no app has used for a while, for example because it was uninstalled. */
export const dropOldCodes = () => inTurn(async () => {
  const [, dropped] = await db.batch([
    { sql: `DELETE FROM anonymous_ships WHERE owner IN (SELECT code FROM anonymous_codes WHERE seen_on < date('now', '-${CODE_KEPT_DAYS} days'))`, args: [] },
    { sql: `DELETE FROM anonymous_codes WHERE seen_on < date('now', '-${CODE_KEPT_DAYS} days')`, args: [] },
  ]);
  if (dropped) await applyAnonymity();
});

/** Takes the owners off all ships if the fleet is anonymous, and puts them back if it isn't. */
async function applyAnonymity(): Promise<void> {
  if (await isFleetAnonymous()) {
    await cleanBackup(); // first, so that if this fails it is tried again
    const owners = await db.all('SELECT DISTINCT member_id FROM member_ships');
    if (!owners.length) return;
    await db.batch([
      ...owners.map(({ member_id }) => ({
        sql: 'INSERT INTO anonymous_ships (owner, position, name, type, scu_capacity) SELECT ?, row_number() OVER (ORDER BY id), name, type, scu_capacity FROM member_ships WHERE member_id = ?',
        args: [ownerHash(member_id), member_id],
      })),
      { sql: 'DELETE FROM member_ships', args: [] },
    ]);
    // Not logged, because the lines around it would show whose app caused this.
    // Copies of moved rows can still be readable in the file until it is rewritten.
    await db.run('VACUUM').catch(err => logger.warn('Removed the ship owners, but could not clean up the database file', err));
  } else if (await db.get('SELECT 1 AS yes FROM anonymous_ships LIMIT 1')) {
    const members = await db.all('SELECT id FROM members');
    await db.batch([
      ...members.map(({ id }) => ({
        sql: 'INSERT INTO member_ships (member_id, name, type, scu_capacity) SELECT ?, name, type, scu_capacity FROM anonymous_ships WHERE owner = ?',
        args: [id, ownerHash(id)],
      })),
      { sql: 'DELETE FROM anonymous_ships', args: [] },
    ]);
  }
}

/** The fleet's ships without owners. Leaves out members who aren't approved. */
export async function anonymousFleetShips(): Promise<{ name: string; type: string; scu_capacity: number; count: number }[]> {
  const approved = await db.all("SELECT id FROM members WHERE status = 'approved'");
  return db.all(
    `SELECT name, type, COALESCE(MAX(scu_capacity), 0) AS scu_capacity, COUNT(*) AS count
       FROM anonymous_ships
      WHERE owner IN (SELECT code FROM anonymous_codes) OR owner IN (SELECT value FROM json_each(?))
      GROUP BY name ORDER BY count DESC, name`,
    [JSON.stringify(approved.map(m => ownerHash(m.id)))],
  );
}

/** The copy from before an update names ship owners too. The rest of it stays, to go back to. */
async function cleanBackup(): Promise<void> {
  const file = backupFile();
  if (!fs.existsSync(file)) return;
  const copy = createClient({ url: `file:${file}` });
  try {
    const hasShips = (await copy.execute("SELECT 1 FROM sqlite_master WHERE name = 'member_ships'")).rows.length > 0;
    if (hasShips && (await copy.execute('DELETE FROM member_ships')).rowsAffected) await copy.execute('VACUUM');
  } finally { copy.close(); }
}
