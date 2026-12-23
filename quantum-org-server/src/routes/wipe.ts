import { Router } from 'express';
import { z } from 'zod';
import { countGameWipe, lastGameWipe, undoGameWipe, wipeGameData } from '../lib/gameWipe';
import { logger } from '../lib/logger';
import { routeError } from '../lib/routeError';

// Mounted behind requireAdmin.
const router = Router();

/** When the wipe was. Leaving it out means now, and a time that is still to come counts as now too. */
const time = z.string().optional()
  .refine(v => v === undefined || !Number.isNaN(Date.parse(v)), 'Enter when the wipe was')
  .transform(v => new Date(Math.min(Date.now(), v === undefined ? Infinity : Date.parse(v))).toISOString());

const wipeSchema = z.object({ wipedAt: time, blueprints: z.boolean(), ships: z.boolean() })
  .refine(w => w.blueprints || w.ships, 'Pick what to clear');

// GET /api/wipe?wipedAt= — what a wipe would clear, and the last one if it can be undone
router.get('/', async (req, res) => {
  const wipedAt = time.safeParse(req.query.wipedAt);
  if (!wipedAt.success) { res.status(400).json({ error: wipedAt.error.issues[0].message }); return; }
  try {
    res.json({ counts: await countGameWipe(wipedAt.data), last: await lastGameWipe() });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /api/wipe — { wipedAt?, blueprints, ships }
router.post('/', async (req, res) => {
  const parsed = wipeSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0].message }); return; }
  try {
    const { wipedAt, ...choice } = parsed.data;
    const cleared = await wipeGameData(wipedAt, choice);
    logger.info(`Game wipe of ${wipedAt}: cleared ${cleared.blueprints} blueprint(s) and ${cleared.ships} ship(s)`);
    res.json(cleared);
  } catch (e: unknown) { routeError(res, e); }
});

// POST /api/wipe/undo — answers with what comes back: { blueprints, ships }
router.post('/undo', async (_req, res) => {
  try {
    const undone = await undoGameWipe();
    if (!undone) { res.status(409).json({ error: 'There is no wipe to undo' }); return; }
    logger.info('The last game wipe was undone');
    res.json(undone);
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
