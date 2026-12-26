import { db } from '../db';
import { getClanStats } from './clanStats';
import { getLeaderboard } from './leaderboard';
import { collectReminders } from './ops';
import { getSharing } from './sharing';

// The server decides what to post and where. The Discord bot collects it from
// here once a minute, so posts wait in the database while the bot is offline.
export const CATEGORIES = ['summary', 'blueprints', 'approvals'] as const;
export type Category = typeof CATEGORIES[number];
export type PostSettings = Record<Category, { enabled: boolean; channelId: string | null }>;

export interface BotChannel { id: string; name: string; canPost: boolean }
export interface BotReport {
  channels: BotChannel[];
  guilds: { id: string; name: string; roles: { id: string; name: string }[] }[];
  inviteUrl: string;
  problem: string | null;
}
interface BotState extends BotReport { seenAt: string }

const WEEK_MS = 7 * 24 * 3_600_000;
const MAX_WAIT = '-7 days';
const MAX_ITEMS = 50;

async function readSetting<T>(key: string): Promise<T | null> {
  const row = await db.get('SELECT value FROM server_settings WHERE key = ?', [key]);
  return row ? JSON.parse(row.value) : null;
}

async function writeSetting(key: string, value: unknown): Promise<void> {
  await db.run(
    `INSERT INTO server_settings (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    [key, JSON.stringify(value)],
  );
}

export async function getPostSettings(): Promise<PostSettings> {
  const saved = await readSetting<Partial<PostSettings>>('discordPosts');
  const off = { enabled: false, channelId: null };
  return { summary: off, blueprints: off, approvals: off, ...saved };
}

export async function savePostSettings(changes: Partial<PostSettings>): Promise<PostSettings> {
  const before = await getPostSettings();
  const after = { ...before, ...changes };
  // The first summary comes at the next scheduled time, not straight away.
  if (after.summary.enabled && !before.summary.enabled) {
    await writeSetting('discordSummaryFor', lastSummaryTime().toISOString());
  }
  await writeSetting('discordPosts', after);
  for (const category of CATEGORIES) {
    if (!after[category].enabled) await db.run('DELETE FROM discord_posts WHERE category = ?', [category]);
  }
  return after;
}

export const getBotState = () => readSetting<BotState>('discordBot');
export const saveBotState = (report: BotReport) =>
  writeSetting('discordBot', { seenAt: new Date().toISOString(), ...report } satisfies BotState);
export const forgetBotState = () => db.run("DELETE FROM server_settings WHERE key = 'discordBot'");

/** The latest Monday 09:00 UTC that isn't in the future. */
export function lastSummaryTime(now = new Date()): Date {
  const time = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 9));
  time.setUTCDate(time.getUTCDate() - (time.getUTCDay() + 6) % 7);
  return time > now ? new Date(time.getTime() - WEEK_MS) : time;
}

export const nextSummaryTime = (now = new Date()) => new Date(lastSummaryTime(now).getTime() + WEEK_MS);

/** Does nothing while the category is off, so switching it on doesn't post a backlog. */
export async function queuePost(category: Category, payload: object): Promise<void> {
  if (!(await getPostSettings())[category].enabled) return;
  await db.run('INSERT INTO discord_posts (category, payload) VALUES (?, ?)', [category, JSON.stringify(payload)]);
}

async function weeklySummary() {
  const [stats, blueprints, ...boards] = await Promise.all([
    getClanStats('week'),
    db.get(`SELECT COUNT(*) AS count FROM member_blueprints b JOIN members m ON m.id = b.member_id
             WHERE m.status = 'approved' AND datetime(b.discovered_at) >= datetime('now', '-7 days')`),
    ...['sessions', 'payout', 'mining', 'salvage', 'refining'].map(metric => getLeaderboard(metric, 'week', 1)),
  ]);
  return {
    ...stats,
    sharing: await getSharing(),
    blueprintCount: blueprints.count,
    leaders: boards
      .filter(b => b.entries[0]?.value > 0)
      .map(b => ({ metric: b.metric, unit: b.unit, username: b.entries[0].username, value: b.entries[0].value })),
  };
}

/** Everything waiting to be posted, grouped so that each category becomes one message. Operation reminders are one each. */
export async function collectPosts() {
  const settings = await getPostSettings();

  const due = lastSummaryTime().toISOString();
  if (settings.summary.enabled && (await readSetting<string>('discordSummaryFor') ?? '') < due) {
    const { activity, blueprints } = await getSharing();
    if (activity || blueprints) await queuePost('summary', await weeklySummary());
    await writeSetting('discordSummaryFor', due);
  }

  await db.run("DELETE FROM discord_posts WHERE created_at < datetime('now', ?)", [MAX_WAIT]);
  // Someone who was approved or rejected in the meantime is no longer waiting.
  await db.run(`DELETE FROM discord_posts WHERE category = 'approvals' AND json_extract(payload, '$.id')
                NOT IN (SELECT id FROM members WHERE status = 'pending' UNION SELECT discord_id FROM link_requests)`);

  const posts: object[] = await collectReminders();
  for (const category of CATEGORIES) {
    const { enabled, channelId } = settings[category];
    if (!enabled || !channelId) continue;
    const rows = await db.all(
      'SELECT id, payload FROM discord_posts WHERE category = ? ORDER BY id LIMIT ?',
      [category, category === 'summary' ? 1 : MAX_ITEMS],
    );
    if (rows.length) {
      posts.push({ category, channelId, ids: rows.map(r => r.id), items: rows.map(r => JSON.parse(r.payload)) });
    }
  }
  return posts;
}

export async function markPosted(ids: number[]): Promise<void> {
  await db.run(`DELETE FROM discord_posts WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
}
