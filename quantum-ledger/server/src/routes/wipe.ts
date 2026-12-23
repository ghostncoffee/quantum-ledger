import { Router } from 'express';
import { db } from '../db';
import { orgWipe, queueHangarSync, settleOrgWipe, syncBlueprintsBatch, unsharedShips } from '../lib/clanSync';
import { importLogBackups, playedVersions } from '../lib/logMonitor';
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

// GET /wipe/versions — the game versions the player's logs know, to pick the one that brought the wipe
router.get('/versions', async (_req, res) => {
  try {
    res.json(await playedVersions());
  } catch (e: unknown) { routeError(res, e); }
});

/**
 * What there is here from before the org server's wipe, or null. If blueprints and ships were wiped
 * at different times, it is only what goes with the latest, so that one date fits all of it.
 */
async function leftFromOrgWipe(gameId: number) {
  const org = await orgWipe();
  if (!org) return null;
  const { blueprintsBefore, shipsBefore } = org;
  const blueprints = blueprintsBefore ? (await countWipe(gameId, blueprintsBefore)).blueprints : 0;
  const ships = shipsBefore ? (await countWipe(gameId, shipsBefore)).ships : 0;
  const wipedAt = [blueprints ? blueprintsBefore : null, ships ? shipsBefore : null].filter(t => t !== null).sort().pop();
  if (!wipedAt) return null;
  return {
    wipedAt,
    blueprints: blueprintsBefore === wipedAt ? blueprints : 0,
    ships: shipsBefore === wipedAt ? ships : 0,
    /** Whether the org cleared all it has. Items are then likely gone too, which the server doesn't store. */
    everything: blueprintsBefore === shipsBefore,
  };
}

// GET /wipe/org?gameId= — the org server's wipe, while there is something from before it here, or null
router.get('/org', async (req, res) => {
  const gameId = Number(req.query.gameId);
  if (!gameId) return res.status(400).json({ error: 'gameId required' });
  try {
    res.json(await leftFromOrgWipe(gameId));
  } catch (e: unknown) { routeError(res, e); }
});

// GET /wipe/org/unshared?gameId= — how many ships need an origin before the org sees them again
router.get('/org/unshared', async (req, res) => {
  const gameId = Number(req.query.gameId);
  if (!gameId) return res.status(400).json({ error: 'gameId required' });
  try {
    res.json({ ships: await unsharedShips(gameId) });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /wipe/org/settle — { gameId }. The player keeps what GET /wipe/org lists. The org still doesn't get it
router.post('/org/settle', async (req, res) => {
  const gameId = Number(req.body.gameId);
  try {
    const left = await leftFromOrgWipe(gameId);
    if (left) await settleOrgWipe({ blueprints: left.blueprints > 0, ships: left.ships > 0 });
    res.json({ ok: true });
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
    await settleOrgWipe({ blueprints, ships });
    if (ships) void queueHangarSync(gameId);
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
