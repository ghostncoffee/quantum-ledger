import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { fetchClanMembers, fetchClanBlueprints, membership, leaveOrg, disconnectOrg } from '../lib/clanSync';

const router = Router();

// GET /clan/members — proxies the clan server member list so the client never
// touches the auth token directly.  Returns [] when clan sync is unconfigured.
router.get('/members', async (_req, res) => {
  try {
    const members = await fetchClanMembers();
    res.json(members ?? []);
  } catch (e: unknown) { routeError(res, e); }
});

// GET /clan/blueprints — proxies the clan server's blueprint index (who has what)
router.get('/blueprints', async (_req, res) => {
  try {
    const blueprints = await fetchClanBlueprints();
    res.json(blueprints ?? []);
  } catch (e: unknown) { routeError(res, e); }
});

// GET /clan/membership — whether this member can leave the org from here, and if not, why
router.get('/membership', async (_req, res) => {
  try {
    res.json(await membership() ?? { canLeave: false, error: "The app isn't connected to an org." });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /clan/leave — deletes this member's data on the org server, then disconnects
router.post('/leave', async (_req, res) => {
  try {
    const result = await leaveOrg();
    if (!result.ok) { res.status(409).json({ error: result.error }); return; }
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /clan/disconnect — only disconnects. What the org server has stays there
router.post('/disconnect', async (_req, res) => {
  try {
    await disconnectOrg();
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
