import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { db } from '../db';
import { computerFormat, toCsv, type CsvFormat } from '../lib/csv';
import { localMinute } from '../lib/time';
import { allMoney, dailyTotals, runsReport, totals } from '../lib/totals';

const router = Router();

router.get('/', async (req, res) => {
  try {
    const { gameId, type, category, runId } = req.query;
    let q = `
      SELECT le.*, r.title as run_title, r.type as run_type, g.currency
      FROM ledger_entries le
      JOIN games g ON le.game_id = g.id
      LEFT JOIN runs r ON le.run_id = r.id
      WHERE 1=1
    `;
    const args: unknown[] = [];
    if (gameId) { q += ' AND le.game_id = ?'; args.push(gameId); }
    if (type) { q += ' AND le.type = ?'; args.push(type); }
    if (category) { q += ' AND le.category = ?'; args.push(category); }
    if (runId) { q += ' AND le.run_id = ?'; args.push(runId); }
    q += ' ORDER BY le.date DESC, le.created_at DESC';
    res.json(await db.all(q, args));
  } catch (e: unknown) { routeError(res, e); }
});

router.get('/summary', async (req, res) => {
  try {
    const { gameId } = req.query;
    const gId = gameId ? Number(gameId) : null;

    const games = await db.all(
      `SELECT id as game_id, name as game_name, currency FROM games ${gId ? 'WHERE id = ?' : ''}`,
      gId ? [gId] : []
    );

    const result = await Promise.all(games.map(async g => {
      const t = await totals(g.game_id);
      return {
        ...g,
        total_income: t.income,
        total_expenses: t.expense,
        total_investment: t.investment,
        total_crew_payouts: t.crew_payout,
        net: t.net,
      };
    }));

    res.json(result);
  } catch (e: unknown) { routeError(res, e); }
});

router.get('/breakdown', async (req, res) => {
  try {
    const { gameId } = req.query;
    const args: unknown[] = [];
    let filter = '';
    if (gameId) { filter = 'WHERE game_id = ?'; args.push(gameId); }
    const rows = await db.all(`
      SELECT type, category, SUM(amount) as total, COUNT(*) as count
      FROM ledger_entries ${filter}
      GROUP BY type, category
      ORDER BY total DESC
    `, args);
    res.json(rows);
  } catch (e: unknown) { routeError(res, e); }
});

router.get('/runs', async (req, res) => {
  try {
    res.json(await runsReport(req.query));
  } catch (e: unknown) { routeError(res, e); }
});

// GET /accounting/days — income and costs of each day, which add up to the summary
router.get('/days', async (req, res) => {
  try {
    res.json(await dailyTotals(Number(req.query.gameId)));
  } catch (e: unknown) { routeError(res, e); }
});

// ─── Export ──────────────────────────────────────────────────────────────────

/** Turns a stored value such as "crew_payout" into "Crew payout". */
const label = (value: string) => (value.charAt(0).toUpperCase() + value.slice(1)).replace(/_/g, ' ');

const EXPORTS = {
  runs: async (gameId: number) => [
    ['Run', 'Title', 'Type', 'Status', 'Ship', 'Location', 'Started', 'Ended', 'Duration (minutes)',
      'Revenue', 'Expenses', 'Crew payouts', 'Profit', 'Profit per hour', 'Currency', 'Notes'],
    ...(await runsReport({ gameId })).map(r => [
      r.id, r.title, label(r.type), label(r.status), r.vehicle_name, r.location, localMinute(r.started_at), localMinute(r.ended_at),
      r.duration_hours == null ? null : Math.round(r.duration_hours * 60),
      r.revenue, r.expenses, r.crew_payouts, r.profit, r.profitPerHour, r.currency, r.notes,
    ]),
  ],
  // Costs are negative, so the column adds up to the net profit.
  accounting: async (gameId: number) => {
    const game = await db.get('SELECT currency FROM games WHERE id = ?', [gameId]);
    return [
      ['Date', 'Type', 'Category', 'Description', 'Run', 'Run title', 'Amount', 'Currency'],
      ...(await allMoney(gameId)).map(m => [
        m.day, label(m.type), label(m.category), m.description, m.run_id, m.run_title,
        m.type === 'income' ? m.amount : -m.amount, game?.currency,
      ]),
    ];
  },
};

// GET /accounting/export — how spreadsheets on this computer read a CSV file
router.get('/export', async (_req, res) => {
  try {
    res.json(await computerFormat());
  } catch (e: unknown) { routeError(res, e); }
});

// GET /accounting/export/runs or /accounting — as CSV
router.get('/export/:what', async (req, res) => {
  const { gameId, separator, decimal } = req.query;
  const what = req.params.what;
  if (what !== 'runs' && what !== 'accounting') return res.status(404).json({ error: 'not found' });
  if ((separator !== ',' && separator !== ';') || (decimal !== ',' && decimal !== '.') || separator === decimal) {
    return res.status(400).json({ error: 'Choose how to write the file.' });
  }
  try {
    const format: CsvFormat = { separator, decimal };
    res.type('text/csv').send(toCsv(await EXPORTS[what](Number(gameId)), format));
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/', async (req, res) => {
  const { gameId, runId, type, category, amount, description, date, balanceChangeId } = req.body;
  if (!gameId || !type || !category || amount == null || !description) {
    return res.status(400).json({ error: 'gameId, type, category, amount, description required' });
  }
  try {
    if (balanceChangeId) {
      // Claim the change first, so the same money can't be recorded twice.
      const claimed = await db.run(
        "UPDATE balance_changes SET status = 'logged' WHERE id = ? AND status = 'pending'",
        [balanceChangeId],
      );
      if (claimed.rowsAffected === 0) {
        return res.status(409).json({ error: 'That balance change has already been recorded' });
      }
    }
    const result = await db.run(
      'INSERT INTO ledger_entries (game_id, run_id, type, category, amount, description, date) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [gameId, runId ?? null, type, category, amount, description, date ?? new Date().toISOString().split('T')[0]]
    );
    if (balanceChangeId) {
      await db.run('UPDATE balance_changes SET ledger_entry_id = ? WHERE id = ?', [result.lastInsertRowid, balanceChangeId]);
    }
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (e: unknown) { routeError(res, e); }
});

router.put('/:id', async (req, res) => {
  const { type, category, amount, description, date } = req.body;
  try {
    await db.run(`
      UPDATE ledger_entries SET
        type = COALESCE(?, type),
        category = COALESCE(?, category),
        amount = COALESCE(?, amount),
        description = COALESCE(?, description),
        date = COALESCE(?, date)
      WHERE id = ?
    `, [type ?? null, category ?? null, amount ?? null, description ?? null, date ?? null, req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

router.delete('/:id', async (req, res) => {
  try {
    await db.run('DELETE FROM ledger_entries WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
