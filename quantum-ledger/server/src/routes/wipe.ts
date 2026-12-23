import { Router } from 'express';
import { db } from '../db';
import { orgWipe, queueHangarSync, settleOrgWipe, syncBlueprintsBatch } from '../lib/clanSync';
import { importLogBackups } from '../lib/logMonitor';
import { routeError } from '../lib/routeError';
import { countWipe, lastWipe, undoWipe, wipe } from '../lib/wipe';

const router = Router();

/** Reads the time of a wipe. Leaving it out means now, and a time that is still to come counts as now too. */
function readTime(value: unknown): string | null {
  const now = new Date();
  if (value === undefined) return now.toISOString();
  const time = new Date(String(value));
  if (Number.isNaN(time.getTime())) return null;
  return (time > now ? now : time).toISOString();
}

// GET /wipe?gameId=&wipedAt= — what a wipe would clear, and the last one, which can be undone
router.get('/', async (req, res) => {
  const wipedAt = readTime(req.query.wipedAt);
  const gameId = Number(req.query.gameId);
  if (!gameId || !wipedAt) return res.status(400).json({ error: 'gameId and a valid wipedAt required' });
  try {
    const [counts, last] = await Promise.all([countWipe(gameId, wipedAt), lastWipe(gameId)]);
    res.json({ counts, last });
  } catch (e: unknown) { routeError(res, e); }
});

// GET /wipe/org?gameId= — the org server's wipe, while there is something from before it here, or null
router.get('/org', async (req, res) => {
  const gameId = Number(req.query.gameId);
  if (!gameId) return res.status(400).json({ error: 'gameId required' });
  try {
    const org = await orgWipe();
    if (!org) return res.json(null);
    const { blueprintsBefore, shipsBefore } = org;
    const [blueprints, ships] = await Promise.all([
      blueprintsBefore ? countWipe(gameId, blueprintsBefore).then(c => c.blueprints) : 0,
      shipsBefore ? countWipe(gameId, shipsBefore).then(c => c.ships) : 0,
    ]);
    if (!blueprints && !ships) return res.json(null);
    res.json({ wipedAt: [blueprintsBefore, shipsBefore].filter(Boolean).sort().pop(), blueprints, ships });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /wipe/org/settle — the player says nothing here needs clearing, so all their ships are shared again
router.post('/org/settle', async (req, res) => {
  try {
    await settleOrgWipe();
    res.json({ ok: true });
    void queueHangarSync(req.body.gameId);
  } catch (e: unknown) { routeError(res, e); }
});

// POST /wipe — { gameId, wipedAt?, blueprints, items, ships }
router.post('/', async (req, res) => {
  const { blueprints, items, ships } = req.body;
  const gameId = Number(req.body.gameId);
  const wipedAt = readTime(req.body.wipedAt);
  if (!gameId || !wipedAt || ![blueprints, items, ships].every(v => typeof v === 'boolean')) {
    return res.status(400).json({ error: 'Enter when the wipe was' });
  }
  if (!blueprints && !items && !ships) return res.status(400).json({ error: 'Pick what to clear' });
  try {
    if (!await db.get('SELECT 1 AS yes FROM games WHERE id = ?', [gameId])) return res.status(404).json({ error: 'not found' });
    const cleared = await wipe(gameId, wipedAt, { blueprints, items, ships });
    if (ships) {
      await settleOrgWipe();
      void queueHangarSync(gameId);
    }
    res.json(cleared);
  } catch (e: unknown) { routeError(res, e); }
});

// POST /wipe/:id/undo — { gameId }. Only the latest wipe can be undone.
router.post('/:id/undo', async (req, res) => {
  const gameId = Number(req.body.gameId);
  try {
    const restored = await undoWipe(gameId, Number(req.params.id));
    if (!restored) return res.status(409).json({ error: 'That wipe was already undone. Reopen the page to see the current state.' });
    res.json({ ok: true });
    void syncBlueprintsBatch(restored);
    importLogBackups();
    void queueHangarSync(gameId);
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
