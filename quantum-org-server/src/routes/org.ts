import { Router } from 'express';
import { db } from '../db';
import { hasToken } from '../lib/memberTokens';
import { orgName } from '../lib/orgName';
import { orgBlueprints, orgShips } from '../lib/orgLists';
import { getSharing } from '../lib/sharing';
import { routeError } from '../lib/routeError';

const router = Router();

// GET /api/org?username= — everything the desktop app's Org page shows, in one answer, for approved
// members only. The username only matters with the shared token, which doesn't say who is asking.
// Express adds an ETag, so an app that already has this answer gets an empty 304.
router.get('/', async (req, res) => {
  try {
    if (!res.locals.isAdmin && !res.locals.member) { // a personal token only works while its owner is approved
      const username = String(req.query.username ?? '').trim();
      const member = await db.get("SELECT id FROM members WHERE username = ? AND status = 'approved'", [username]);
      if (!member) {
        res.status(403).json({ error: 'Only approved members can see this. Ask an officer to approve you first.' });
        return;
      }
      if (await hasToken(member.id)) {
        res.status(403).json({ error: `${username} has a personal token, so the shared one doesn't work for them. Ask an officer for the personal one.` });
        return;
      }
    }
    const [name, fleet, blueprints, sharing] = await Promise.all([
      db.get("SELECT value FROM server_settings WHERE key = 'clanName'"),
      orgShips(),
      orgBlueprints(),
      getSharing(),
    ]);
    res.json({ orgName: orgName(name?.value), fleetIsAnonymous: fleet.anonymous, ships: fleet.ships, blueprints, sharing });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
