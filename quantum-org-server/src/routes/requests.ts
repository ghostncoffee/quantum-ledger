import { Router } from 'express';
import { decideRequest, listRequests } from '../lib/requests';
import { routeError } from '../lib/routeError';
import { logger } from '../lib/logger';

// Mounted behind requireAdmin.
const router = Router();

// GET /api/requests — new members and Discord links waiting for an officer
router.get('/', async (_req, res) => {
  try {
    res.json(await listRequests());
  } catch (e: unknown) { routeError(res, e); }
});

// POST /api/requests/member/:id or /link/:discordId — { approve: boolean }
router.post('/:kind(member|link)/:id', async (req, res) => {
  if (typeof req.body.approve !== 'boolean') {
    res.status(400).json({ error: 'approve must be true or false' });
    return;
  }
  try {
    const decided = await decideRequest(req.params.kind, req.params.id, req.body.approve);
    if (!decided) { res.status(409).json({ error: 'Someone already dealt with this' }); return; }
    logger.info(`${req.params.kind} request for ${decided.username} ${req.body.approve ? 'approved' : 'rejected'}`);
    res.json(decided);
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
