import { Router } from 'express';
import { orgBlueprints } from '../lib/orgLists';
import { routeError } from '../lib/routeError';

const router = Router();

// GET /api/blueprints — all clan-known blueprints, each with its category and which members have it
router.get('/', async (_req, res) => {
  try {
    res.json(await orgBlueprints());
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
