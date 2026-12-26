import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { db } from '../db';
import { crewPayout } from '../lib/crewShare';
import { CONTRACT_INCOME, LIST_COSTS, LIST_JOINS, LIST_SALES, profitToShare } from '../lib/totals';

const router = Router();

router.get('/', async (req, res) => {
  try {
    const { gameId } = req.query;
    const rows = gameId
      ? await db.all('SELECT * FROM crew_members WHERE game_id = ? ORDER BY name', [gameId])
      : await db.all('SELECT cm.*, g.name as game_name FROM crew_members cm LEFT JOIN games g ON cm.game_id = g.id ORDER BY cm.name');
    res.json(rows);
  } catch (e: unknown) { routeError(res, e); }
});

router.get('/:id', async (req, res) => {
  try {
    const row = await db.get('SELECT * FROM crew_members WHERE id = ?', [req.params.id]);
    if (!row) return res.status(404).json({ error: 'not found' });
    res.json(row);
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/', async (req, res) => {
  const { name, gameHandle, gameId, notes } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });
  try {
    const result = await db.run(
      'INSERT INTO crew_members (name, game_handle, game_id, notes) VALUES (?, ?, ?, ?)',
      [name, gameHandle ?? null, gameId ?? null, notes ?? null]
    );
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (e: unknown) { routeError(res, e); }
});

router.put('/:id', async (req, res) => {
  const { name, gameHandle, gameId, notes } = req.body;
  try {
    await db.run(
      'UPDATE crew_members SET name = COALESCE(?, name), game_handle = COALESCE(?, game_handle), game_id = COALESCE(?, game_id), notes = COALESCE(?, notes) WHERE id = ?',
      [name ?? null, gameHandle ?? null, gameId ?? null, notes ?? null, req.params.id]
    );
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

router.delete('/:id', async (req, res) => {
  try {
    await db.run('DELETE FROM crew_members WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

// Full history for a crew member: run entries + contract entries + summary
router.get('/:id/history', async (req, res) => {
  try {
    const runCrewRows = await db.all(`
      SELECT
        rc.id, rc.run_id, rc.role, rc.payout_type, rc.payout_value,
        rc.payout_settled, rc.actual_payout, rc.joined_at, rc.left_at, rc.full_share,
        r.title as run_title, r.type as run_type, r.status as run_status,
        r.created_at as run_created_at, r.started_at, r.ended_at,
        g.name as game_name, g.currency,
        ${CONTRACT_INCOME('r.id')} as contract_income,
        ${LIST_SALES} + ${CONTRACT_INCOME('r.id')} - ${LIST_COSTS} as run_profit
      FROM run_crew rc
      JOIN runs r ON rc.run_id = r.id
      JOIN games g ON r.game_id = g.id
      ${LIST_JOINS}
      WHERE rc.crew_member_id = ?
      ORDER BY r.created_at DESC
    `, [req.params.id]);

    const contractCrew = await db.all(`
      SELECT
        cc.id, cc.contract_id, cc.role, cc.payout_settled, cc.actual_payout,
        c.type as contract_type, c.client_name, c.status as contract_status,
        c.run_id,
        r.title as run_title, r.type as run_type, r.started_at,
        g.name as game_name, g.currency
      FROM contract_crew cc
      JOIN contracts c ON cc.contract_id = c.id
      JOIN runs r ON c.run_id = r.id
      JOIN games g ON r.game_id = g.id
      WHERE cc.crew_member_id = ?
      ORDER BY cc.id DESC
    `, [req.params.id]);

    const runCrew = (runCrewRows as any[]).map((rc: any) => ({
      ...rc,
      calculated_payout: crewPayout(rc, rc, profitToShare(rc.run_profit, rc.contract_income)),
    }));

    // The game pays everyone on a contract, so those are never outstanding. What was settled by hand in
    // an earlier version was still paid.
    const totalSettled = [
      ...runCrew.filter((r: any) => r.payout_settled).map((r: any) => r.actual_payout || 0),
      ...contractCrew.filter((c: any) => c.payout_settled).map((c: any) => c.actual_payout || 0),
    ].reduce((s: number, v: number) => s + v, 0);

    const totalOutstanding = runCrew.filter((r: any) => !r.payout_settled).map((r: any) => r.calculated_payout)
      .reduce((s: number, v: number) => s + v, 0);

    res.json({
      runCrew,
      contractCrew,
      summary: {
        totalSettled,
        totalOutstanding,
        runsCount: runCrew.length,
        contractsCount: contractCrew.length,
      },
    });
  } catch (e: unknown) { routeError(res, e); }
});

// Set a crew member as the player character (clears any previously set player)
router.post('/:id/player', async (req, res) => {
  try {
    await db.run('UPDATE crew_members SET is_player = 0');
    await db.run('UPDATE crew_members SET is_player = 1 WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

// Unset player flag
router.delete('/:id/player', async (req, res) => {
  try {
    await db.run('UPDATE crew_members SET is_player = 0 WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
