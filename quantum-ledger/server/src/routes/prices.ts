import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { getSellPrices } from '../lib/sellPrices';

const router = Router();

// GET /prices/sell — the places to sell each commodity, best first, from what players reported to UEX
router.get('/sell', async (_req, res) => {
  try {
    res.json(await getSellPrices());
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
