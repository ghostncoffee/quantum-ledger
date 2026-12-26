import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db';
import { GOAL_ACTIVITIES, goalMaterials, loadGoals } from '../lib/goals';
import { getSharing } from '../lib/sharing';
import { routeError } from '../lib/routeError';
import { requireAdmin } from '../middleware/auth';

const router = Router();

const discordId = z.string().regex(/^\d{1,20}$/);
const goalSchema = z.object({
  activity: z.enum(GOAL_ACTIVITIES, { message: 'Pick mining, salvage or refining' }),
  material: z.string().trim().max(64, 'That material name is too long').nullable().default(null).transform(name => name || null),
  amount: z.number({ message: 'Enter how much SCU you want' }).min(1, 'Ask for at least 1 SCU').max(10_000_000, 'Ask for at most 10,000,000 SCU'),
  note: z.string().trim().max(200, 'Keep the note under 200 characters').default(''),
  endsAt: z.string().datetime('That end time is not a date').nullable().default(null)
    .refine(time => time === null || Date.parse(time) > Date.now(), 'That end time has already passed'),
});
const postSchema = z.object({ channelId: discordId, messageId: discordId }).nullable();

const loadGoal = async (id: string) => (await loadGoals('id = ?', [id]))[0] ?? null;

// GET /api/goals — every goal that no officer has closed, with how far it is and who added what
router.get('/', async (_req, res) => {
  try {
    // Nothing can count towards them without runs. They start again from zero once those are collected.
    res.json((await getSharing()).activity ? await loadGoals('closed_at IS NULL') : []);
  } catch (e: unknown) { routeError(res, e); }
});

// Everything below is for officers and the Discord bot.
router.use(requireAdmin);

// GET /api/goals/materials — names to suggest, for each activity
router.get('/materials', async (_req, res) => {
  try {
    res.json(await goalMaterials());
  } catch (e: unknown) { routeError(res, e); }
});

// GET /api/goals/posted — the goals the bot keeps a message up to date for. A closed one stays in here
// for a week, so that its message says so even if the bot was offline.
router.get('/posted', async (_req, res) => {
  try {
    const weekAgo = new Date(Date.now() - 7 * 24 * 3_600_000).toISOString();
    res.json(await loadGoals('message_id IS NOT NULL AND (closed_at IS NULL OR closed_at > ?)', [weekAgo]));
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/', async (req, res) => {
  const parsed = goalSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0].message }); return; }
  const { activity, material, amount, note, endsAt } = parsed.data;
  try {
    if (!(await getSharing()).activity) {
      res.status(409).json({ error: 'This org doesn\'t collect runs, so nothing would count towards a goal. An admin can change that in the dashboard, under Settings' });
      return;
    }
    const id = crypto.randomUUID();
    // Stored in one format, so that comparing them as text works.
    await db.run(
      'INSERT INTO goals (id, activity, material, amount, note, created_at, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, activity, material, amount, note, new Date().toISOString(), endsAt && new Date(endsAt).toISOString()],
    );
    res.status(201).json(await loadGoal(id));
  } catch (e: unknown) { routeError(res, e); }
});

// PUT /api/goals/:id/post — { channelId, messageId }, where the bot posted it, or null once that message is gone
router.put('/:id/post', async (req, res) => {
  const parsed = postSchema.safeParse(req.body.post);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid payload' }); return; }
  try {
    await db.run('UPDATE goals SET channel_id = ?, message_id = ? WHERE id = ?',
      [parsed.data?.channelId ?? null, parsed.data?.messageId ?? null, req.params.id]);
    const goal = await loadGoal(req.params.id);
    if (!goal) { res.status(404).json({ error: 'Goal not found' }); return; }
    res.json(goal);
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/:id/close', async (req, res) => {
  try {
    await db.run('UPDATE goals SET closed_at = ? WHERE id = ? AND closed_at IS NULL', [new Date().toISOString(), req.params.id]);
    const goal = await loadGoal(req.params.id);
    if (!goal) { res.status(404).json({ error: 'Goal not found' }); return; }
    res.json(goal);
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
