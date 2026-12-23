import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { db } from '../db';
import { ONGOING_AT } from '../lib/missions';
import { importLogLines, logStatus } from '../lib/logMonitor';
import { addMissionIncome, linkMission, removeMissionIncome, settlePayout, unclearPayouts, withPayoutState } from '../lib/payouts';

const router = Router();

// GET /missions — missions read from the game log, newest first
router.get('/', async (req, res) => {
  try {
    const { gameId, status } = req.query;
    let q = 'SELECT m.*, r.title AS run_title FROM missions m LEFT JOIN runs r ON r.id = m.run_id WHERE m.hidden = 0';
    const args: unknown[] = [];
    if (gameId) { q += ' AND m.game_id = ?'; args.push(gameId); }
    if (status) { q += ' AND m.status = ?'; args.push(status); }
    q += ' ORDER BY m.accepted_at DESC, m.id DESC';
    res.json(await withPayoutState(await db.all(q, args)));
  } catch (e: unknown) { routeError(res, e); }
});

// GET /missions/run/:runId — the missions linked to a run, and completed ones from during it that have no run
router.get('/run/:runId', async (req, res) => {
  try {
    const runId = Number(req.params.runId);
    // A mission removed from the list still counts until its income is removed too, so the run shows it.
    const linked = (await withPayoutState(await db.all('SELECT * FROM missions WHERE run_id = ? ORDER BY ended_at, id', [runId])))
      .filter(m => !m.hidden || m.counted);
    const during = await db.all(
      `SELECT m.* FROM missions m
       WHERE m.hidden = 0 AND m.run_id IS NULL AND m.status = 'complete'
         AND EXISTS (SELECT 1 FROM runs WHERE id = ? AND game_id = m.game_id AND ${ONGOING_AT('m.ended_at')})
       ORDER BY m.ended_at, m.id`, [runId]);
    res.json({ linked, during: await withPayoutState(during) });
  } catch (e: unknown) { routeError(res, e); }
});

// PUT /missions/:id/run — { runId }. Links a mission to a run, or to none when runId is null.
router.put('/:id/run', async (req, res) => {
  const { runId } = req.body;
  if (runId !== null && !Number.isInteger(runId)) return res.status(400).json({ error: 'runId must be a run or null' });
  try {
    if (!await linkMission(Number(req.params.id), runId)) {
      return res.status(404).json({ error: 'That mission or run no longer exists.' });
    }
    res.json({ ok: true });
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
