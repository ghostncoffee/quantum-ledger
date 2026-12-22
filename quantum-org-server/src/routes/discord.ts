import { Router } from 'express';
import { z } from 'zod';
import {
  collectPosts, getBotState, getPostSettings, markPosted, nextSummaryTime, saveBotState, savePostSettings,
} from '../lib/discordPosts';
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
});
const postedSchema = z.object({ ids: z.array(z.number().int()).min(1).max(100) });

// GET /api/discord — the automatic post settings, and the channels the bot can see
router.get('/', async (_req, res) => {
  try {
    const [posts, bot] = await Promise.all([getPostSettings(), getBotState()]);
    res.json({
      posts,
      botSeenAt: bot?.seenAt ?? null,
      channels: bot?.channels ?? [],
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

// POST /api/discord/poll — the bot reports its channels and collects what it should post
router.post('/poll', async (req, res) => {
  const parsed = pollSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    return;
  }
  try {
    await saveBotState(parsed.data.channels);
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

export default router;
