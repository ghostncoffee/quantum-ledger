import { Router } from 'express';
import { allowName, countDeletedNames } from '../lib/deleteMember';
import { logger } from '../lib/logger';
import { routeError } from '../lib/routeError';

// Mounted behind requireAdmin.
const router = Router();

// GET /api/deleted-members — how many names are blocked. The names themselves aren't kept.
router.get('/', async (_req, res) => {
  try {
    res.json({ count: await countDeletedNames() });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /api/deleted-members/allow — { username }, who can then upload and ask for approval again
router.post('/allow', async (req, res) => {
  const { username } = req.body;
  if (typeof username !== 'string' || !username.trim()) {
    res.status(400).json({ error: 'Enter a name' });
    return;
  }
  try {
    if (!await allowName(username)) {
      res.status(404).json({ error: 'No deleted member had that name. Check the spelling.' });
      return;
    }
    logger.info(`${username.trim()} can join again after being deleted`);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
