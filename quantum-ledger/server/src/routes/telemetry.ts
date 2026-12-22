import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { db } from '../db';
import { telemetryStatus } from '../lib/telemetryMonitor';

const router = Router();

router.get('/status', (_req, res) => {
  res.json(telemetryStatus());
});

// Balance changes nobody has dealt with yet
router.get('/changes', async (_req, res) => {
  try {
    res.json(await db.all(`
      SELECT bc.*, r.title AS run_title, r.type AS run_type, g.currency
      FROM balance_changes bc
      JOIN runs r ON bc.run_id = r.id
      JOIN games g ON r.game_id = g.id
      WHERE bc.status = 'pending'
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
      "UPDATE balance_changes SET status = 'logged' WHERE id = ? AND status = 'pending' AND amount < 0",
      [req.params.id],
    );
    if (claimed.rowsAffected === 0) return res.status(409).json({ error: 'Already handled' });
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

router.post('/changes/dismiss-all', async (_req, res) => {
  try {
    await db.run("UPDATE balance_changes SET status = 'dismissed' WHERE status = 'pending'");
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
