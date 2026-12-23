import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { fetchClanMembers, fetchClanBlueprints } from '../lib/clanSync';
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

export default router;
