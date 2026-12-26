import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { db } from '../db';
import { countHeld, flushUploads } from '../lib/clanSync';
import { crewPayout, staysOverlap, timeAboard } from '../lib/crewShare';
import { CONTRACT_INCOME, LIST_COSTS, LIST_JOINS, LIST_SALES, profitToShare, RUN_COSTS, RUN_FEES, RUN_SALES } from '../lib/totals';
import { parseTime } from '../lib/time';
import { deleteRun, previewRunDeletion } from '../lib/deleteRun';
import { balanceAtActivityStart, balanceSince, currentBalance } from '../lib/telemetryMonitor';

const router = Router();

/** The in-game balance for a Star Citizen run that starts now, or when the player began mining or salvaging. */
async function startBalance(gameId: number, startedAt?: string): Promise<number | null> {
  const game = await db.get('SELECT name FROM games WHERE id = ?', [gameId]);
  if (game?.name !== 'Star Citizen') return null;
  if (!startedAt) return currentBalance();
  const at = Date.parse(startedAt);
  // Other backdated runs get none.
  return balanceAtActivityStart(at) ?? (Math.abs(Date.now() - at) > 60_000 ? null : currentBalance());
}

router.get('/', async (req, res) => {
  try {
    const { gameId, type, status } = req.query;
    let q = `
      SELECT
        r.*,
        g.name as game_name,
        g.currency,
        v.name as vehicle_name,
        v.type as vehicle_type,
        ${LIST_SALES}
          + ${CONTRACT_INCOME('r.id')}
          as total_revenue,
        ${LIST_COSTS} as total_expenses,
        (SELECT COUNT(DISTINCT crew_member_id) FROM run_crew WHERE run_id = r.id) as crew_count,
        CASE
          WHEN r.started_at IS NOT NULL AND r.ended_at IS NOT NULL
          THEN ROUND((julianday(r.ended_at) - julianday(r.started_at)) * 24, 2)
          ELSE NULL
        END as duration_hours
      FROM runs r
      LEFT JOIN games g ON r.game_id = g.id
      LEFT JOIN vehicles v ON r.vehicle_id = v.id
      ${LIST_JOINS}
      WHERE 1=1
    `;
    const args: unknown[] = [];
    if (gameId) { q += ' AND r.game_id = ?'; args.push(gameId); }
    if (type) { q += ' AND r.type = ?'; args.push(type); }
    if (status) { q += ' AND r.status = ?'; args.push(status); }
    q += ' ORDER BY r.created_at DESC';
    res.json(await db.all(q, args));
  } catch (e: unknown) { routeError(res, e); }
});

router.get('/:id', async (req, res) => {
  try {
    const run = await db.get(`
      SELECT r.*, g.name as game_name, g.currency, v.name as vehicle_name
      FROM runs r
      LEFT JOIN games g ON r.game_id = g.id
      LEFT JOIN vehicles v ON r.vehicle_id = v.id
      WHERE r.id = ?
    `, [req.params.id]);
    if (!run) return res.status(404).json({ error: 'not found' });

    const crewRows = await db.all(`
      SELECT rc.*, cm.name as member_name, cm.game_handle
      FROM run_crew rc
      JOIN crew_members cm ON rc.crew_member_id = cm.id
      WHERE rc.run_id = ?
    `, [req.params.id]);

    const expenses = await db.all('SELECT * FROM expenses WHERE run_id = ? ORDER BY date', [req.params.id]);
    const sales = await db.all(`SELECT s.* FROM ${RUN_SALES('?')} ORDER BY s.sold_at`, [req.params.id]);
    const haulingJobs = await db.all('SELECT * FROM hauling_jobs WHERE run_id = ? ORDER BY id', [req.params.id]);
    const contracts = await db.all('SELECT * FROM contracts WHERE run_id = ? ORDER BY id', [req.params.id]);

    const salesRevenue = (sales as any[]).reduce((s: number, r: any) => s + r.total_revenue, 0);
    const { contractIncome } = await db.get(`SELECT ${CONTRACT_INCOME('?1')} AS contractIncome`, [req.params.id]);
    const revenue = salesRevenue + contractIncome;
    const { costs } = await db.get(`SELECT ${RUN_COSTS('?1')} AS costs`, [req.params.id]);
    const fees = await db.all(`SELECT f.fee, f.time FROM ${RUN_FEES('?')}`, [req.params.id]);
    const refineryFees = fees.reduce((s: number, f: any) => s + f.fee, 0);
    const { cargoCost } = await db.get(
      'SELECT COALESCE(SUM(total_cost), 0) AS cargoCost FROM trading_entries WHERE run_id = ?', [req.params.id]);
    const profit = revenue - costs;
    const sharedProfit = profitToShare(profit, contractIncome);
    const crew = crewRows.map(c => ({
      ...c,
      time_aboard: timeAboard(c, run),
      calculated_payout: crewPayout(c, run, sharedProfit),
    }));

    // What the player's balance should have moved by, for comparison with the game's own figure.
    // Ore is often refined and sold on the Refining page after the run, when its end balance is already known.
    const afterRun = (time: string | null) => time != null && run.ended_at && parseTime(time) > parseTime(run.ended_at);
    const later = (sales as any[])
      .filter(s => s.run_id == null && afterRun(s.sold_at))
      .reduce((sum: number, s: any) => sum + s.total_revenue, 0)
      - fees.filter(f => afterRun(f.time)).reduce((sum: number, f: any) => sum + f.fee, 0);
    // Changes from this run that were recorded on the Accounting page instead.
    // Payouts of linked missions are in `profit` already.
    const ledger = await db.get(
      `SELECT COALESCE(SUM(CASE WHEN le.type = 'income' THEN le.amount ELSE -le.amount END), 0) as t
       FROM balance_changes bc JOIN ledger_entries le ON bc.ledger_entry_id = le.id
       WHERE bc.run_id = ?
         AND NOT EXISTS (SELECT 1 FROM missions m WHERE m.ledger_entry_id = le.id AND m.run_id = bc.run_id)`,
      [req.params.id],
    );
    const loggedChange = profit - later + (ledger?.t ?? 0);
    const latestBalance = run.status === 'active' ? balanceSince(run.started_at) : run.end_balance;

    let durationHours: number | null = null;
    if (run.started_at && run.ended_at) {
      const ms = new Date(run.ended_at).getTime() - new Date(run.started_at).getTime();
      durationHours = Math.round((ms / 3600000) * 100) / 100;
    }

    res.json({ ...run, crew, expenses, sales, haulingJobs, contracts, revenue, costs, cargoCost, refineryFees, profit, contractIncome, sharedProfit, durationHours, loggedChange, latestBalance, heldUploads: await countHeld(run.id) });
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/', async (req, res) => {
  const { gameId, vehicleId, type, title, location, startedAt, notes, orgSync = true, crew = [] } = req.body;
  if (!gameId || !type) return res.status(400).json({ error: 'gameId and type required' });
  try {
    // Checked before the run is saved, so a refused run isn't left behind without its crew.
    for (const member of crew) {
      if (!member.crewMemberId) {
        return res.status(400).json({ error: 'Choose who is in the crew, or remove the empty crew row.' });
      }
      if (!await db.get('SELECT id FROM crew_members WHERE id = ?', [member.crewMemberId])) {
        return res.status(400).json({ error: 'Someone in the crew has been deleted. Choose somebody else.' });
      }
    }
    const result = await db.run(
      'INSERT INTO runs (game_id, vehicle_id, type, title, location, started_at, notes, start_balance, org_sync) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [gameId, vehicleId ?? null, type, title ?? null, location ?? null, startedAt ?? new Date().toISOString(), notes ?? null, await startBalance(gameId, startedAt), orgSync ? 1 : 0]
    );
    const runId = result.lastInsertRowid;

    for (const member of crew) {
      await db.run(
        'INSERT INTO run_crew (run_id, crew_member_id, role, payout_type, payout_value) VALUES (?, ?, ?, ?, ?)',
        [runId, member.crewMemberId, member.role ?? null, member.payoutType ?? 'percentage', member.payoutValue ?? 0]
      );
    }

    res.status(201).json({ id: runId });
  } catch (e: unknown) { routeError(res, e); }
});

router.put('/:id', async (req, res) => {
  const { vehicleId, status, title, location, startedAt, endedAt, notes, orgSync } = req.body;
  try {
    await db.run(`
      UPDATE runs SET
        vehicle_id = COALESCE(?, vehicle_id),
        status = COALESCE(?, status),
        title = COALESCE(?, title),
        location = COALESCE(?, location),
        started_at = COALESCE(?, started_at),
        ended_at = COALESCE(?, ended_at),
        notes = COALESCE(?, notes),
        org_sync = COALESCE(?, org_sync),
        end_balance = CASE WHEN ? = 'active' THEN NULL ELSE end_balance END
      WHERE id = ?
    `, [vehicleId ?? null, status ?? null, title ?? null, location ?? null, startedAt ?? null, endedAt ?? null, notes ?? null, orgSync == null ? null : Number(Boolean(orgSync)), status ?? null, req.params.id]);
    if (orgSync) void flushUploads(); // what was held back until now
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/:id/complete', async (req, res) => {
  try {
    const now = new Date().toISOString();
    const run = await db.get('SELECT started_at, start_balance FROM runs WHERE id = ?', [req.params.id]);
    // Without a start balance there is nothing to compare an end balance with.
    const endBalance = run?.start_balance != null ? balanceSince(run.started_at) : null;
    await db.run(
      `UPDATE runs SET status = 'completed', ended_at = COALESCE(ended_at, ?), end_balance = COALESCE(end_balance, ?)
       WHERE id = ?`,
      [now, endBalance, req.params.id],
    );
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

/** What deleting the run would change, shown before it is deleted. */
router.get('/:id/deletion', async (req, res) => {
  try {
    const preview = await previewRunDeletion(Number(req.params.id));
    if (!preview) return res.status(404).json({ error: 'This run has already been deleted.' });
    res.json(preview);
  } catch (e: unknown) { routeError(res, e); }
});

router.delete('/:id', async (req, res) => {
  try {
    await deleteRun(Number(req.params.id));
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

/** Why someone can't be on a run at these times, or null when they can. */
async function stayProblem(
  runId: string, crewMemberId: number, stay: { joined_at: string | null; left_at: string | null }, rowId?: string,
): Promise<string | null> {
  const [from, to] = [stay.joined_at, stay.left_at].map(t => (t == null ? null : parseTime(String(t))));
  if (Number.isNaN(from) || Number.isNaN(to)) return 'Enter a valid date and time.';
  if (from != null && to != null && to < from) return 'The time they left must be after the time they joined.';
  const others = await db.all(
    `SELECT rc.joined_at, rc.left_at, cm.name FROM run_crew rc JOIN crew_members cm ON cm.id = rc.crew_member_id
     WHERE rc.run_id = ? AND rc.crew_member_id = ? AND rc.id <> ?`, [runId, crewMemberId, rowId ?? 0]);
  const clash = others.find(o => staysOverlap(o, stay));
  if (!clash) return null;
  return clash.left_at
    ? `${clash.name} was on this run before. Change the times of that entry, or add them from now.`
    : `${clash.name} is already in the crew of this run.`;
}

router.get('/:id/crew', async (req, res) => {
  try {
    const rows = await db.all(`
      SELECT rc.*, cm.name as member_name, cm.game_handle
      FROM run_crew rc
      JOIN crew_members cm ON rc.crew_member_id = cm.id
      WHERE rc.run_id = ?
    `, [req.params.id]);
    res.json(rows);
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/:id/crew', async (req, res) => {
  const { crewMemberId, role, payoutType = 'percentage', payoutValue = 0, joinedAt = null } = req.body;
  if (!crewMemberId) return res.status(400).json({ error: 'crewMemberId required' });
  try {
    const problem = await stayProblem(req.params.id, crewMemberId, { joined_at: joinedAt, left_at: null });
    if (problem) return res.status(400).json({ error: problem });
    const result = await db.run(
      'INSERT INTO run_crew (run_id, crew_member_id, role, payout_type, payout_value, joined_at) VALUES (?, ?, ?, ?, ?, ?)',
      [req.params.id, crewMemberId, role ?? null, payoutType, payoutValue, joinedAt]
    );
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (e: unknown) { routeError(res, e); }
});

router.put('/:id/crew/:crewId', async (req, res) => {
  const { role, payoutType, payoutValue, payoutSettled, actualPayout, joinedAt, leftAt, fullShare } = req.body;
  try {
    const row = await db.get('SELECT * FROM run_crew WHERE id = ? AND run_id = ?', [req.params.crewId, req.params.id]);
    if (!row) return res.status(404).json({ error: 'They are no longer in the crew of this run.' });
    // Null clears a time, and one that isn't sent stays.
    const stay = {
      joined_at: joinedAt === undefined ? row.joined_at : joinedAt,
      left_at: leftAt === undefined ? row.left_at : leftAt,
    };
    if (joinedAt !== undefined || leftAt !== undefined) {
      const problem = await stayProblem(req.params.id, row.crew_member_id, stay, req.params.crewId);
      if (problem) return res.status(400).json({ error: problem });
    }
    await db.run(`
      UPDATE run_crew SET
        role = COALESCE(?, role),
        payout_type = COALESCE(?, payout_type),
        payout_value = COALESCE(?, payout_value),
        payout_settled = COALESCE(?, payout_settled),
        actual_payout = COALESCE(?, actual_payout),
        joined_at = ?,
        left_at = ?,
        full_share = COALESCE(?, full_share)
      WHERE id = ? AND run_id = ?
    `, [role ?? null, payoutType ?? null, payoutValue ?? null, payoutSettled ?? null, actualPayout ?? null,
        stay.joined_at, stay.left_at, fullShare == null ? null : Number(Boolean(fullShare)), req.params.crewId, req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

router.delete('/:id/crew/:crewId', async (req, res) => {
  try {
    await db.run('DELETE FROM run_crew WHERE id = ? AND run_id = ?', [req.params.crewId, req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
