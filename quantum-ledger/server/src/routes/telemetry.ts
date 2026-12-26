import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { db } from '../db';
import { TRADE_IN_PROGRESS } from '../lib/logTrades';
import { runOffer } from '../lib/runOffer';
import { ignoreActivity, telemetryStatus } from '../lib/telemetryMonitor';

const router = Router();

router.get('/status', (_req, res) => {
  res.json(telemetryStatus());
});

// The mining or salvage run to ask about, or null
router.get('/run-offer', async (_req, res) => {
  try {
    res.json(await runOffer());
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/run-offer/ignore', (req, res) => {
  const { type } = req.body;
  if (type !== 'mining' && type !== 'salvage') return res.status(400).json({ error: 'type must be mining or salvage' });
  ignoreActivity(type);
  res.json({ ok: true });
});

// Balance changes nobody has dealt with yet. Those from outside a run have no run_id.
router.get('/changes', async (_req, res) => {
  try {
    res.json(await db.all(`
      SELECT bc.*, r.title AS run_title, COALESCE(g.currency, 'UEC') AS currency
      FROM balance_changes bc
      LEFT JOIN runs r ON bc.run_id = r.id
      LEFT JOIN games g ON r.game_id = g.id
      WHERE bc.status = 'pending' AND NOT ${TRADE_IN_PROGRESS}
      ORDER BY bc.id DESC
    `));
  } catch (e: unknown) { routeError(res, e); }
});

// Log money that went out as an expense on the run
router.post('/changes/:id/expense', async (req, res) => {
  const { category, itemName } = req.body;
  if (!category) return res.status(400).json({ error: 'category required' });
  try {
    // Claim the change first, so a double click can't create two expenses.
    const claimed = await db.run(
      "UPDATE balance_changes SET status = 'logged' WHERE id = ? AND status = 'pending' AND amount < 0 AND run_id IS NOT NULL",
      [req.params.id],
    );
    if (claimed.rowsAffected === 0) return res.status(409).json({ error: 'That balance change has already been recorded or dismissed' });
    const change = await db.get('SELECT * FROM balance_changes WHERE id = ?', [req.params.id]);
    const run = await db.get('SELECT game_id FROM runs WHERE id = ?', [change.run_id]);
    const result = await db.run(
      'INSERT INTO expenses (run_id, game_id, category, item_name, amount, notes, date) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [change.run_id, run.game_id, category, itemName || null, -change.amount,
       change.location ? `At ${change.location}` : null, change.occurred_at.split('T')[0]],
    );
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/changes/:id/dismiss', async (req, res) => {
  try {
    await db.run("UPDATE balance_changes SET status = 'dismissed' WHERE id = ? AND status = 'pending'", [req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

// Clears the prompts. Changes from outside a run have no prompt, so they stay available.
router.post('/changes/dismiss-all', async (_req, res) => {
  try {
    await db.run("UPDATE balance_changes SET status = 'dismissed' WHERE status = 'pending' AND run_id IS NOT NULL");
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
