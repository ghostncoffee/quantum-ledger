import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { db } from '../db';
import { importLogLines, logStatus } from '../lib/logMonitor';
import { addMissionIncome, removeMissionIncome, settlePayout, unclearPayouts, withPayoutState } from '../lib/payouts';

const router = Router();

// GET /missions — missions read from the game log, newest first
router.get('/', async (req, res) => {
  try {
    const { gameId, status } = req.query;
    let q = 'SELECT * FROM missions WHERE hidden = 0';
    const args: unknown[] = [];
    if (gameId) { q += ' AND game_id = ?'; args.push(gameId); }
    if (status) { q += ' AND status = ?'; args.push(status); }
    q += ' ORDER BY accepted_at DESC, id DESC';
    res.json(await withPayoutState(await db.all(q, args)));
  } catch (e: unknown) { routeError(res, e); }
});

// GET /missions/log-status — which Game.log is being read, and from which version of the game
router.get('/log-status', (_req, res) => {
  res.json(logStatus());
});

// POST /missions/import-log — save the missions and blueprints in one log file's lines
router.post('/import-log', async (req, res) => {
  const { gameId, lines } = req.body;
  if (!gameId || !Array.isArray(lines) || !lines.every(l => typeof l === 'string')) {
    return res.status(400).json({ error: 'gameId and lines required' });
  }
  try {
    res.json(await importLogLines(Number(gameId), lines));
  } catch (e: unknown) { routeError(res, e); }
});

// GET /missions/unclear-payouts?gameId= — payouts in the log that don't belong to one clear mission
router.get('/unclear-payouts', async (req, res) => {
  try {
    res.json(await unclearPayouts(Number(req.query.gameId)));
  } catch (e: unknown) { routeError(res, e); }
});

// POST /missions/unclear-payouts/:id — { asIncome }. Adds it to income, or leaves it out for good.
router.post('/unclear-payouts/:id', async (req, res) => {
  try {
    if (!await settlePayout(Number(req.params.id), req.body.asIncome === true)) {
      return res.status(409).json({ error: 'That payout has already been dealt with' });
    }
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

// POST and DELETE /missions/:id/income — count a mission's payout in Accounting, or stop counting it
router.post('/:id/income', async (req, res) => {
  try {
    if (!await addMissionIncome(Number(req.params.id))) {
      return res.status(409).json({ error: 'That payout is already in your income' });
    }
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

router.delete('/:id/income', async (req, res) => {
  try {
    await removeMissionIncome(Number(req.params.id));
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

// DELETE /missions/:id — hide it. The row stays so the next log read doesn't bring it back.
router.delete('/:id', async (req, res) => {
  try {
    await db.run('UPDATE missions SET hidden = 1 WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
