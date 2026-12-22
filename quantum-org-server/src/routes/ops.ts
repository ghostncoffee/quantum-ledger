import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db';
import { routeError } from '../lib/routeError';
import { requireAdmin } from '../middleware/auth';

const router = Router();

const discordId = z.string().regex(/^\d{1,20}$/);
const opSchema = z.object({
  title: z.string().trim().min(1).max(100),
  description: z.string().trim().max(1000).default(''),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  roles: z.array(z.object({
    name: z.string().trim().min(1).max(40),
    slots: z.number().int().min(1).max(99).nullable(),
  })).min(1).max(8).refine(r => new Set(r.map(x => x.name.toLowerCase())).size === r.length, 'Two roles have the same name'),
}).refine(op => op.endsAt > op.startsAt, 'It has to end after it starts');
const postSchema = z.object({ channelId: discordId, messageId: discordId, eventId: discordId.nullable() });
const signupSchema = z.object({ name: z.string().trim().min(1).max(100), roleIndex: z.number().int().min(0) });

async function loadOps(where: string, args: unknown[]) {
  const ops = await db.all(`SELECT * FROM ops WHERE ${where} ORDER BY starts_at`, args);
  return Promise.all(ops.map(async op => ({
    id: op.id as string,
    title: op.title as string,
    description: op.description as string,
    startsAt: op.starts_at as string,
    endsAt: op.ends_at as string,
    cancelled: Boolean(op.cancelled),
    roles: JSON.parse(op.roles) as { name: string; slots: number | null }[],
    channelId: op.channel_id as string | null,
    messageId: op.message_id as string | null,
    eventId: op.event_id as string | null,
    // Linked members go by their member name.
    signups: await db.all(`
      SELECT s.discord_id AS discordId, COALESCE(m.username, s.name) AS name, s.role, s.ship
        FROM op_signups s LEFT JOIN members m ON m.discord_id = s.discord_id AND m.status = 'approved'
       WHERE s.op_id = ? ORDER BY s.signed_up_at, s.rowid`, [op.id]),
  })));
}

const loadOp = async (id: string) => (await loadOps('id = ?', [id]))[0] ?? null;
const isOpen = (op: { cancelled: boolean; endsAt: string }) => !op.cancelled && op.endsAt > new Date().toISOString();

// GET /api/ops — operations that aren't over yet
router.get('/', async (_req, res) => {
  try {
    res.json(await loadOps('cancelled = 0 AND ends_at > ?', [new Date().toISOString()]));
  } catch (e: unknown) { routeError(res, e); }
});

// Everything below is what the Discord bot uses.
router.use(requireAdmin);

router.post('/', async (req, res) => {
  const parsed = opSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0].message }); return; }
  const { title, description, startsAt, endsAt, roles } = parsed.data;
  try {
    const id = crypto.randomUUID();
    // Stored in one format, so that comparing them as text works.
    const [start, end] = [startsAt, endsAt].map(t => new Date(t).toISOString());
    await db.run(
      'INSERT INTO ops (id, title, description, starts_at, ends_at, roles) VALUES (?, ?, ?, ?, ?, ?)',
      [id, title, description, start, end, JSON.stringify(roles)],
    );
    res.status(201).json(await loadOp(id));
  } catch (e: unknown) { routeError(res, e); }
});

// PATCH /api/ops/:id — where the bot posted it
router.patch('/:id', async (req, res) => {
  const parsed = postSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Invalid payload' }); return; }
  const { channelId, messageId, eventId } = parsed.data;
  try {
    await db.run('UPDATE ops SET channel_id = ?, message_id = ?, event_id = ? WHERE id = ?', [channelId, messageId, eventId, req.params.id]);
    res.json(await loadOp(req.params.id));
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/:id/cancel', async (req, res) => {
  try {
    await db.run('UPDATE ops SET cancelled = 1 WHERE id = ?', [req.params.id]);
    const op = await loadOp(req.params.id);
    if (!op) { res.status(404).json({ error: 'Operation not found' }); return; }
    res.json(op);
  } catch (e: unknown) { routeError(res, e); }
});

// PUT /api/ops/:id/signups/:discordId — { name, roleIndex }, also to switch role
router.put('/:id/signups/:discordId', async (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success || !discordId.safeParse(req.params.discordId).success) {
    res.status(400).json({ error: 'Invalid payload' });
    return;
  }
  const { name, roleIndex } = parsed.data;
  try {
    const op = await loadOp(req.params.id);
    if (!op || !isOpen(op)) { res.status(410).json({ error: 'This operation is over or was cancelled' }); return; }
    const wanted = op.roles[roleIndex];
    if (!wanted) { res.status(400).json({ error: 'No such role' }); return; }
    const role = wanted.name;

    // Counts and signs up in one statement, so two people can't both get the last place.
    const { rowsAffected } = await db.run(
      `INSERT INTO op_signups (op_id, discord_id, name, role)
       SELECT ?, ?, ?, ? WHERE ? > (SELECT COUNT(*) FROM op_signups WHERE op_id = ? AND role = ? AND discord_id <> ?)
       ON CONFLICT (op_id, discord_id) DO UPDATE SET name = excluded.name, role = excluded.role`,
      [op.id, req.params.discordId, name, role, wanted.slots ?? 1_000_000, op.id, role, req.params.discordId],
    );
    if (!rowsAffected) { res.status(409).json({ error: `${role} is full` }); return; }
    res.json(await loadOp(op.id));
  } catch (e: unknown) { routeError(res, e); }
});

router.delete('/:id/signups/:discordId', async (req, res) => {
  try {
    await db.run('DELETE FROM op_signups WHERE op_id = ? AND discord_id = ?', [req.params.id, req.params.discordId]);
    const op = await loadOp(req.params.id);
    if (!op) { res.status(404).json({ error: 'Operation not found' }); return; }
    res.json(op);
  } catch (e: unknown) { routeError(res, e); }
});

// PUT /api/ops/:id/signups/:discordId/ship — { ship }, one of the member's own ships or null
router.put('/:id/signups/:discordId/ship', async (req, res) => {
  const ship = req.body.ship ?? null;
  try {
    const op = await loadOp(req.params.id);
    if (!op || !isOpen(op)) { res.status(410).json({ error: 'This operation is over or was cancelled' }); return; }
    if (ship !== null) {
      const owned = await db.get(
        `SELECT 1 AS yes FROM member_ships sh JOIN members m ON m.id = sh.member_id
          WHERE m.discord_id = ? AND m.status = 'approved' AND sh.name = ?`,
        [req.params.discordId, ship],
      );
      if (!owned) { res.status(400).json({ error: 'That ship is not in your hangar' }); return; }
    }
    const { rowsAffected } = await db.run(
      'UPDATE op_signups SET ship = ? WHERE op_id = ? AND discord_id = ?', [ship, req.params.id, req.params.discordId]);
    if (!rowsAffected) { res.status(409).json({ error: 'Sign up for a role first' }); return; }
    res.json(await loadOp(req.params.id));
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
