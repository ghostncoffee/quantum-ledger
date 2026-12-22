import { Router } from 'express';
import { getLeaderboard, METRICS } from '../lib/leaderboard';
import { parsePeriod } from '../lib/period';
import { routeError } from '../lib/routeError';

const router = Router();

// GET /api/leaderboard/:metric?period=week&limit=10
router.get('/:metric', async (req, res) => {
  const metric = req.params.metric;
  if (!METRICS.includes(metric)) {
    res.status(400).json({ error: `Unknown metric "${metric}". Valid: ${METRICS.join(', ')}` });
    return;
  }
  const limit = Math.min(Number(req.query.limit ?? 10), 50);

  try {
    res.json(await getLeaderboard(metric, parsePeriod(req.query.period), limit));
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
