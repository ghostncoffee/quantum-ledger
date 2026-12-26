import { clearBackups, db } from '../db';
import { resendStatement } from './gameWipe';
import { logger } from './logger';

// Whoever runs the org decides what its server collects. Apps from 2.3 on read that in GET /api/settings
// and don't send the rest. Older apps still do, so what comes in for an area that is off isn't stored.
// Turning an area off deletes what was collected. Members keep their own data in their app.

export const AREAS = ['activity', 'blueprints', 'ships'] as const;
export type Area = typeof AREAS[number];
export type Sharing = Record<Area, boolean>;

export const SHARING_KEYS: Record<Area, string> = {
  activity: 'shareActivity', // runs and what they earned
  blueprints: 'shareBlueprints',
  ships: 'shareShips',
};

/** What each area keeps, also in the copies from before updates. */
const STORED: Record<Area, { table: string; where?: string }[]> = {
  activity: [
    { table: 'uploaded_sessions' }, { table: 'session_totals' }, { table: 'goal_contributions' },
    { table: 'activity_log', where: "activity_type <> 'blueprint'" },
    { table: 'discord_posts', where: "category = 'summary'" },
  ],
  blueprints: [
    { table: 'member_blueprints' },
    { table: 'activity_log', where: "activity_type = 'blueprint'" },
    { table: 'discord_posts', where: "category IN ('summary', 'blueprints')" },
  ],
  // Not the codes: they say that a member wants to be anonymous, which still counts once ships are collected again.
  ships: [{ table: 'member_ships' }, { table: 'anonymous_ships' }],
};

export async function getSharing(): Promise<Sharing> {
  const off = await db.all("SELECT key FROM server_settings WHERE key IN (SELECT value FROM json_each(?)) AND value = 'false'",
    [JSON.stringify(Object.values(SHARING_KEYS))]);
  const isOn = (area: Area) => !off.some(row => row.key === SHARING_KEYS[area]);
  return { activity: isOn('activity'), blueprints: isOn('blueprints'), ships: isOn('ships') };
}

// One at a time, so that nothing is stored just after its area was cleared.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const result = queue.then(change);
  queue = result.catch(() => {});
  return result;
}

/** Runs `store` if the org collects this area. Returns undefined without running it if not. */
export const ifCollected = <T>(area: Area, store: () => Promise<T>): Promise<T | undefined> =>
  inTurn(async () => ((await getSharing())[area] ? store() : undefined));

/** Turns areas on or off. Turning one off deletes everything it has, for good. */
export const setSharing = (changes: Partial<Sharing>): Promise<void> => inTurn(async () => {
  const before = await getSharing();
  const cleared = AREAS.filter(area => changes[area] === false).flatMap(area => STORED[area]);
  if (cleared.length) await clearBackups(cleared); // first, so that if this fails the admin sees it and can try again
  // Apps answer this by sending all their blueprints and ships again. Sessions from before aren't sent twice.
  const isBack = (area: Area) => changes[area] === true && !before[area];
  await db.batch([
    ...AREAS.filter(area => changes[area] !== undefined).map(area => ({
      sql: `INSERT INTO server_settings (key, value) VALUES (?, ?)
            ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
      args: [SHARING_KEYS[area], String(changes[area])],
    })),
    ...cleared.map(({ table, where }) => ({ sql: `DELETE FROM ${table}${where ? ` WHERE ${where}` : ''}`, args: [] })),
    ...(isBack('blueprints') || isBack('ships') ? [await resendStatement()] : []),
  ]);
  if (!cleared.length) return;
  logger.info(`Deleted what the org no longer collects: ${AREAS.filter(area => changes[area] === false).join(', ')}`);
  // SQLite leaves deleted rows readable in the file until it is rewritten.
  await db.run('VACUUM').catch(err => logger.warn('Deleted the data, but could not clean up the database file', err));
});
