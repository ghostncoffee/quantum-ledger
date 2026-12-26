import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { fetchClanMembers, fetchClanBlueprints, membership, leaveOrg, disconnectOrg, orgVersionNotice, currentSharing } from '../lib/clanSync';
import { fetchOrgPage, OrgPageError } from '../lib/orgPage';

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

// GET /clan/org — the org's ships and blueprints for the Org page. Asks the org server every time, so
// the page only calls it when it is opened or refreshed. 502 means that trying again later can help.
router.get('/org', async (_req, res) => {
  try {
    res.json(await fetchOrgPage());
  } catch (e: unknown) {
    if (e instanceof OrgPageError) { res.status(e.status).json({ error: e.message }); return; }
    routeError(res, e);
  }
});

// GET /clan/version-notice — whether the app or the org server needs an update, and what doesn't work until then. Null if neither
router.get('/version-notice', async (_req, res) => {
  try {
    res.json(await orgVersionNotice());
  } catch (e: unknown) { routeError(res, e); }
});

// GET /clan/sharing — what the org collects, as { activity, blueprints, ships }. Null while org sync is off
router.get('/sharing', async (_req, res) => {
  try {
    res.json(await currentSharing());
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
