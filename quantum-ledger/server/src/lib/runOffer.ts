import { db } from '../db';
import type { Activity, ActivityStart } from './activityTracker';
import { toKey } from './ships';
import { currentActivity } from './telemetryMonitor';
import { parseTime } from './time';

export interface RunOffer {
  type: Activity;
  /** When the player began, which is when the run would start. */
  startedAt: string;
  location: string | null;
  /** The ship as the game names it. */
  ship: string | null;
  /** The same ship in the player's own list, if it is there. */
  vehicleId: number | null;
}

/** The start of the mining or salvaging that has no run yet, or null if there is nothing to ask about. */
async function unloggedStart(): Promise<ActivityStart | null> {
  const session = currentActivity();
  if (!session || session.ignored) return null;
  const runs = await db.all(
    `SELECT r.status, COALESCE(r.ended_at, r.started_at, r.created_at) AS until
     FROM runs r JOIN games g ON r.game_id = g.id
     WHERE r.type IN (?, 'mixed') AND g.name = 'Star Citizen'`,
    [session.activity],
  );
  if (runs.some(r => r.status === 'active')) return null;
  // After a run has ended, only switching to the mode again is a new one.
  const covered = (start: ActivityStart) => runs.some(r => parseTime(r.until) >= start.at);
  return [session.first, session.latest].find(start => !covered(start)) ?? null;
}

export async function runOffer(): Promise<RunOffer | null> {
  const start = await unloggedStart();
  const session = currentActivity();
  if (!start || !session) return null;
  const key = session.ship && toKey(session.ship);
  const vehicles = key
    ? await db.all(
        `SELECT v.id, v.name FROM vehicles v LEFT JOIN games g ON v.game_id = g.id
         WHERE v.wipe_id IS NULL AND (g.name = 'Star Citizen' OR v.game_id IS NULL) ORDER BY v.id`)
    : [];
  return {
    type: session.activity,
    startedAt: new Date(start.at).toISOString(),
    location: session.location,
    ship: session.ship,
    vehicleId: vehicles.find(v => toKey(v.name) === key)?.id ?? null,
  };
}
