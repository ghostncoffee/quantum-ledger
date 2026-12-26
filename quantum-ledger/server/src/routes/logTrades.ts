import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { addTrade, hideTrade, looseTrades, removeTrade, runTrades, TradeError } from '../lib/logTrades';

const router = Router();

// GET /log-trades?gameId= — trades read from the game log that aren't on a run
router.get('/', async (req, res) => {
  try {
    res.json(await looseTrades(Number(req.query.gameId)));
  } catch (e: unknown) { routeError(res, e); }
});

// GET /log-trades/run/:runId — the trades on a run, and the ones from during it that aren't on any
router.get('/run/:runId', async (req, res) => {
  try {
    res.json(await runTrades(Number(req.params.runId)));
  } catch (e: unknown) { routeError(res, e); }
});

// POST /log-trades/:id/run — { runId, commodity?, scu? }. The last two are for what the log doesn't say.
router.post('/:id/run', async (req, res) => {
  const { runId, commodity, scu } = req.body;
  if (!Number.isInteger(runId)) return res.status(400).json({ error: 'runId required' });
  try {
    await addTrade(Number(req.params.id), runId, { commodity: commodity == null ? undefined : String(commodity), scu: Number(scu) });
    res.json({ ok: true });
  } catch (e: unknown) {
    if (e instanceof TradeError) return res.status(409).json({ error: e.message });
    routeError(res, e);
  }
});

router.delete('/:id/run', async (req, res) => {
  try {
    await removeTrade(Number(req.params.id));
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

// DELETE /log-trades/:id — hide it
router.delete('/:id', async (req, res) => {
  try {
    await hideTrade(Number(req.params.id));
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
