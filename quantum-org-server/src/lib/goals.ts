import { db } from '../db';
import { MAX_AMOUNT, SCU_LINES, type ScuActivity } from './leaderboard';
import { toIso } from './gameWipe';

// An officer asks for an amount of something, and what members log counts towards it. Only what they
// enter in their app and sync is used, never game telemetry: RSI's terms don't allow pooling that.

export interface Goal {
  id: string;
  title: string;
  activity: ScuActivity;
  material: string | null; // null counts everything
  amount: number;
  note: string;
  createdAt: string;
  endsAt: string | null;
  progress: number;
  isReached: boolean;
  isOver: boolean;
  isClosed: boolean;
  members: { username: string; amount: number }[];
  channelId: string | null;
  messageId: string | null;
}

export const GOAL_ACTIVITIES = Object.keys(SCU_LINES) as [ScuActivity, ...ScuActivity[]];

const VERBS: Record<ScuActivity, string> = { mining: 'Mine', salvage: 'Salvage', refining: 'Refine' };
const ANYTHING: Record<ScuActivity, string> = { mining: 'any ore', salvage: 'any material', refining: 'any material' };

/** What officers can pick from, before anyone logged anything. */
const KNOWN_MATERIALS: Record<ScuActivity, string[]> = {
  mining: [
    'Agricium', 'Aluminum', 'Beryl', 'Bexalite', 'Borase', 'Corundum', 'Diamond', 'Gold', 'Hephaestanite', 'Ice', 'Iron',
    'Laranite', 'Quantainium', 'Quartz', 'Taranite', 'Titanium', 'Torite', 'Tungsten',
  ],
  salvage: ['Construction Materials', 'RMC'],
  refining: [],
};
KNOWN_MATERIALS.refining = [...KNOWN_MATERIALS.mining, 'Construction Materials'];

/** Members type names themselves, so "Gold", "gold (Ore)" and "Raw Gold" are the same. */
export const materialKey = (name: string): string => {
  const key = name.toLowerCase().replace(/\((raw|ore)\)/g, ' ').trim().replace(/^raw\s+/, '').replace(/\s+/g, ' ');
  return key === 'recycled material composite' ? 'rmc' : key;
};

const round = (scu: number) => Math.round(scu * 100) / 100; // sums pick up float noise

export async function loadGoals(where: string, args: unknown[] = []): Promise<Goal[]> {
  const rows = await db.all(`SELECT * FROM goals WHERE ${where} ORDER BY created_at DESC`, args);
  const now = new Date().toISOString();
  return Promise.all(rows.map(async row => {
    const activity = row.activity as ScuActivity;
    const members = (await db.all(`
      SELECT m.username, SUM(c.amount) AS amount FROM goal_contributions c JOIN members m ON m.id = c.member_id
       WHERE c.goal_id = ? AND m.status = 'approved' GROUP BY m.id ORDER BY amount DESC, m.username`, [row.id]))
      .map(m => ({ username: m.username as string, amount: round(m.amount) }));
    const progress = round(members.reduce((sum, m) => sum + m.amount, 0));
    return {
      id: row.id,
      title: `${VERBS[activity]} ${row.amount.toLocaleString('en-US')} SCU of ${row.material ?? ANYTHING[activity]}`,
      activity,
      material: row.material,
      amount: row.amount,
      note: row.note,
      createdAt: row.created_at,
      endsAt: row.ends_at,
      progress,
      isReached: progress >= row.amount,
      isOver: row.ends_at !== null && row.ends_at <= now,
      isClosed: row.closed_at !== null,
      members,
      channelId: row.channel_id,
      messageId: row.message_id,
    };
  }));
}

/** How much of the goal's material a session has. An app can send anything, so what isn't an amount counts as nothing. */
function countScu(activity: ScuActivity, material: string | null, data: Record<string, unknown>): number {
  const { list, field } = SCU_LINES[activity];
  const lines = Array.isArray(data[list]) ? data[list] as any[] : [];
  return lines.reduce((sum: number, line) => {
    if (material !== null && materialKey(String(line?.material ?? '')) !== materialKey(material)) return sum;
    const scu = Number(line?.[field]);
    return scu > 0 ? sum + Math.min(scu, MAX_AMOUNT) : sum;
  }, 0);
}

/**
 * Counts a session towards the goals that were running when it was logged. A member who takes back a bag
 * or haul, corrects it and checks it in again sends it again with the same `entry_id`, which then replaces
 * the first. Apps before 2.3 don't send one, so there each time counts. Safe to repeat for a retried upload.
 */
export async function goalStatements(memberId: string, activity: string, occurredAt: string, data: Record<string, unknown>, hash: string) {
  if (!Object.hasOwn(SCU_LINES, activity)) return [];
  const time = new Date(toIso(occurredAt)).toISOString();
  const goals = await db.all(
    'SELECT id, material FROM goals WHERE activity = ? AND closed_at IS NULL AND created_at <= ? AND (ends_at IS NULL OR ends_at > ?)',
    [activity, time, time]);
  const entry = typeof data.entry_id === 'string' && data.entry_id ? data.entry_id.slice(0, 200) : hash;
  return goals.flatMap(goal => {
    const scu = countScu(activity as ScuActivity, goal.material, data);
    return [
      { sql: 'DELETE FROM goal_contributions WHERE goal_id = ? AND member_id = ? AND entry = ?', args: [goal.id, memberId, entry] },
      ...(scu > 0 ? [{
        // The goal may have been cleaned up a moment ago.
        sql: 'INSERT INTO goal_contributions (goal_id, member_id, entry, amount) SELECT id, ?, ?, ? FROM goals WHERE id = ?',
        args: [memberId, entry, scu, goal.id],
      }] : []),
    ];
  });
}

/** Material names to suggest for each activity: the ones we know, and what approved members logged. */
export async function goalMaterials(): Promise<Record<ScuActivity, string[]>> {
  const result = {} as Record<ScuActivity, string[]>;
  for (const activity of GOAL_ACTIVITIES) {
    const logged = await db.all(`
      SELECT DISTINCT json_extract(s.session_data, line.fullkey || '.material') AS name
        FROM uploaded_sessions s JOIN members m ON m.id = s.member_id, json_each(s.session_data, '$.${SCU_LINES[activity].list}') line
       WHERE s.session_type = ? AND m.status = 'approved' LIMIT 500`, [activity]);
    const names = new Map(KNOWN_MATERIALS[activity].map(name => [materialKey(name), name]));
    for (const { name } of logged) {
      if (typeof name === 'string' && name.trim() && name.length <= 64 && !names.has(materialKey(name))) names.set(materialKey(name), name.trim());
    }
    result[activity] = [...names.values()].sort((a, b) => a.localeCompare(b));
  }
  return result;
}
