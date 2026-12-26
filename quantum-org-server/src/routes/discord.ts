import { Router } from 'express';
import { z } from 'zod';
import { botProcess, getBotConfig, saveBotConfig, type BotConfig } from '../lib/botProcess';
import {
  collectPosts, forgetBotState, getBotState, getPostSettings, markPosted, nextSummaryTime, saveBotState, savePostSettings,
} from '../lib/discordPosts';
import { db } from '../db';
import { isFleetAnonymous, looksLikeFleetCode } from '../lib/anonymousFleet';
import { getLeaderboard } from '../lib/leaderboard';
import { requestLink } from '../lib/requests';
import { getSharing } from '../lib/sharing';
import { routeError } from '../lib/routeError';

// Mounted behind requireAdmin.
const router = Router();

const channelId = z.string().regex(/^\d{1,20}$/);

const postSetting = z.object({ enabled: z.boolean(), channelId: channelId.nullable() })
  .refine(s => !s.enabled || s.channelId, 'Pick a channel before switching this on');
const settingsSchema = z.object({
  summary: postSetting.optional(),
  blueprints: postSetting.optional(),
  approvals: postSetting.optional(),
}).strict();

const pollSchema = z.object({
  channels: z.array(z.object({ id: channelId, name: z.string().max(250), canPost: z.boolean() })).max(2000),
  guilds: z.array(z.object({
    id: channelId,
    name: z.string().max(250),
    roles: z.array(z.object({ id: channelId, name: z.string().max(250) })).max(1000),
  })).max(200),
  inviteUrl: z.string().startsWith('https://discord.com/'),
  problem: z.string().max(500).nullable(),
});

const isTimeZone = (timeZone: string) => {
  try { return Boolean(new Intl.DateTimeFormat('en-US', { timeZone })); } catch { return false; }
};
const botSchema = z.object({
  enabled: z.boolean(),
  token: z.string().trim().regex(/^[\w-]+\.[\w-]+\.[\w-]+$/, "That doesn't look like a bot token. Copy it from the Bot page in Discord's developer portal.").nullable(),
  guildId: channelId.nullable(),
  officerRoleId: channelId.nullable(),
  timeZone: z.string().refine(isTimeZone, 'Unknown time zone'),
}).partial().strict();

const BOT_SILENT_MS = 5 * 60_000; // it reports every minute

/** What the dashboard needs to know about the bot. Never includes its token. */
async function describeBot(bot: BotConfig) {
  const report = await getBotState();
  const isRecent = report !== null && Date.now() - Date.parse(report.seenAt) < BOT_SILENT_MS;
  let state: string = botProcess.state;
  if (state === 'running') state = isRecent && report.seenAt >= botProcess.startedAt ? 'online' : 'starting';
  if (state === 'stopped' && isRecent && report.seenAt > botProcess.stoppedAt) state = 'separate'; // one running elsewhere
  const { token, ...settings } = bot;
  return {
    ...settings,
    hasToken: token !== null,
    state,
    problem: report?.problem ?? null,
    inviteUrl: report?.inviteUrl ?? null,
    guilds: report?.guilds ?? [],
  };
}
const postedSchema = z.object({ ids: z.array(z.number().int()).min(1).max(100) });

// GET /api/discord — the automatic post settings, and the channels the bot can see
router.get('/', async (_req, res) => {
  try {
    const [posts, report, bot] = await Promise.all([getPostSettings(), getBotState(), describeBot(await getBotConfig())]);
    res.json({
      posts,
      bot,
      channels: report?.channels ?? [],
      nextSummaryAt: nextSummaryTime().toISOString(),
    });
  } catch (e: unknown) { routeError(res, e); }
});

// PATCH /api/discord — { summary?, blueprints?, approvals? }, each { enabled, channelId }
router.patch('/', async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    res.json({ posts: await savePostSettings(parsed.data) });
  } catch (e: unknown) { routeError(res, e); }
});

// PATCH /api/discord/bot — { enabled?, token?, guildId?, officerRoleId?, timeZone? }, then restarts the bot
router.patch('/bot', async (req, res) => {
  const parsed = botSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    if (parsed.data.token !== undefined) await forgetBotState(); // it may be a different bot
    const bot = await saveBotConfig(parsed.data);
    await botProcess.apply(bot);
    res.json(await describeBot(bot));
  } catch (e: unknown) { routeError(res, e); }
});

// POST /api/discord/poll — the bot reports where it is and collects what it should post
router.post('/poll', async (req, res) => {
  const parsed = pollSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    return;
  }
  try {
    await saveBotState(parsed.data);
    res.json({ posts: await collectPosts() });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /api/discord/posted — the bot confirms what it posted, so it isn't sent again
router.post('/posted', async (req, res) => {
  const parsed = postedSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    return;
  }
  try {
    await markPosted(parsed.data.ids);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

const linkSchema = z.object({
  discordId: channelId,
  discordName: z.string().trim().min(1).max(100),
  username: z.string().trim().min(1).max(64).refine(name => !looksLikeFleetCode(name)),
});

// POST /api/discord/links — a Discord user says which member they are. An officer decides.
router.post('/links', async (req, res) => {
  const parsed = linkSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid payload' }); return; }
  try {
    res.json(await requestLink(parsed.data.discordId, parsed.data.discordName, parsed.data.username));
  } catch (e: unknown) { routeError(res, e); }
});

// GET /api/discord/members/:discordId — the member a Discord user is linked to, with their last 7 days
router.get('/members/:discordId', async (req, res) => {
  try {
    const member = await db.get(
      "SELECT id, username FROM members WHERE discord_id = ? AND status = 'approved'", [req.params.discordId]);
    if (!member) { res.status(404).json({ error: 'Not linked to a member' }); return; }
    const [ships, blueprints, ...boards] = await Promise.all([
      db.all('SELECT name, COUNT(*) AS count FROM member_ships WHERE member_id = ? GROUP BY name ORDER BY name', [member.id]),
      db.get('SELECT COUNT(*) AS count FROM member_blueprints WHERE member_id = ?', [member.id]),
      ...['sessions', 'payout', 'mining', 'salvage', 'refining'].map(m => getLeaderboard(m, 'week', 100_000)),
    ]);
    res.json({
      ...member,
      ships,
      fleetIsAnonymous: await isFleetAnonymous(),
      blueprintCount: blueprints.count,
      sharing: await getSharing(),
      week: boards.flatMap(({ metric, unit, entries }) =>
        entries.filter(e => e.username === member.username && e.value > 0).map(e => ({ metric, unit, rank: e.rank, value: e.value }))),
    });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
