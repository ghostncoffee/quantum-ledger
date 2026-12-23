import { db } from '../db';
import { MISSION_INCOME } from './payouts';
import { dayOf } from './time';

export interface Money {
  game_id: number;
  run_id: number | null;
  run_title: string | null;
  type: 'income' | 'expense' | 'investment' | 'crew_payout';
  category: string;
  description: string | null;
  /** Never signed: the type says whether it came in or went out. */
  amount: number;
  /** The player's own calendar day. */
  day: string;
}

// A sale made on the Refining page has no run of its own, but its refining job came from one.
const SALE_RUN = `COALESCE(s.run_id, (
  SELECT COALESCE(me.run_id, mb.run_id) FROM refining_jobs rj
  LEFT JOIN mining_entries me ON rj.mining_entry_id = me.id
  LEFT JOIN mining_bags mb ON rj.bag_id = mb.id
  WHERE rj.id = s.refining_job_id))`;

/** SQL for the sales of a run, as `s`. The cast is for ids from a URL, because SQLite never finds the text '1' equal to this 1. */
export const RUN_SALES = (runId: string) => `sales s WHERE ${SALE_RUN} = CAST(${runId} AS INTEGER)`;

/** SQL for what a run cost: its expenses, and the cargo that was bought to trade. */
export const RUN_COSTS = (runId: string) => `(
  COALESCE((SELECT SUM(amount) FROM expenses WHERE run_id = ${runId}), 0)
  + COALESCE((SELECT SUM(total_cost) FROM trading_entries WHERE run_id = ${runId}), 0))`;

const RUN_TIME = 'COALESCE(r.ended_at, r.started_at, r.created_at)';

// Every amount that counts in the totals, once. The Accounting summary, the profit chart and the
// CSV export all read this, so they can't disagree.
//
// Revenue and costs come from the operational tables, plus the ledger entries added by hand.
// Two kinds of ledger entry are automatic: a sale to a player from inventory, which has no run,
// so the sales below leave it out (it has no refining job either), and a mission payout from the game log, which only counts
// here, even when the mission is linked to a run.
const MONEY = `
  SELECT COALESCE(r.game_id, rs.game_id, (SELECT MIN(id) FROM games)) AS game_id, r.id AS run_id, 'income' AS type,
         'sale' AS category, s.commodity AS description, s.total_revenue AS amount, s.sold_at AS time
  FROM sales s
  LEFT JOIN runs r ON r.id = ${SALE_RUN}
  LEFT JOIN refining_jobs rj ON rj.id = s.refining_job_id
  LEFT JOIN refinery_sessions rs ON rs.id = rj.session_id
  WHERE r.id IS NOT NULL OR rj.id IS NOT NULL
  UNION ALL
  SELECT r.game_id, hj.run_id, 'income', 'hauling', hj.cargo_type,
         hj.agreed_payout + COALESCE(hj.bonus_payout, 0), COALESCE(hj.completed_at, ${RUN_TIME})
  FROM hauling_jobs hj JOIN runs r ON hj.run_id = r.id WHERE hj.status = 'delivered'
  UNION ALL
  SELECT r.game_id, c.run_id, 'income', 'contract', COALESCE(NULLIF(c.description, ''), NULLIF(c.client_name, ''), c.type),
         CASE WHEN c.is_shared = 1 AND c.shared_player_count > 0
              THEN (c.agreed_payout + COALESCE(c.bonus_payout, 0)) / c.shared_player_count
              ELSE c.agreed_payout + COALESCE(c.bonus_payout, 0) END,
         COALESCE(c.completed_at, ${RUN_TIME})
  FROM contracts c JOIN runs r ON c.run_id = r.id WHERE c.status = 'complete'
  UNION ALL
  SELECT COALESCE(r.game_id, e.game_id), e.run_id, 'expense', e.category, COALESCE(NULLIF(e.item_name, ''), e.notes),
         e.amount, e.date
  FROM expenses e LEFT JOIN runs r ON e.run_id = r.id
  UNION ALL
  -- When cargo was bought isn't saved, so it counts when the run started.
  SELECT r.game_id, te.run_id, 'expense', 'cargo', te.commodity, te.total_cost, COALESCE(r.started_at, r.created_at)
  FROM trading_entries te JOIN runs r ON te.run_id = r.id
  UNION ALL
  -- When a crew member was paid isn't saved, so it counts when the run ended.
  SELECT r.game_id, rc.run_id, 'crew_payout', 'crew', cm.name, COALESCE(rc.actual_payout, 0), ${RUN_TIME}
  FROM run_crew rc JOIN runs r ON rc.run_id = r.id LEFT JOIN crew_members cm ON rc.crew_member_id = cm.id
  WHERE rc.payout_settled = 1
  UNION ALL
  SELECT game_id, run_id, type, category, description, amount, date
  FROM ledger_entries WHERE type IN ('income', 'expense', 'investment', 'crew_payout')`;

export interface Totals { income: number; expense: number; investment: number; crew_payout: number; net: number }

export async function totals(gameId: number): Promise<Totals> {
  const t: Totals = { income: 0, expense: 0, investment: 0, crew_payout: 0, net: 0 };
  for (const row of await db.all(`SELECT type, SUM(amount) AS total FROM (${MONEY}) WHERE game_id = ? GROUP BY type`, [gameId])) {
    t[row.type as Money['type']] = row.total ?? 0;
  }
  t.net = t.income - t.expense - t.investment - t.crew_payout;
  return t;
}

/** Everything that counts in the totals, newest first. */
export async function allMoney(gameId: number): Promise<Money[]> {
  const rows = await db.all(
    `SELECT m.*, r.title AS run_title FROM (${MONEY}) m LEFT JOIN runs r ON r.id = m.run_id WHERE m.game_id = ?`, [gameId]);
  return rows
    .map(({ time, ...m }): Money => ({ ...m, day: dayOf(time) }))
    .sort((a, b) => b.day.localeCompare(a.day));
}

export interface DayTotals { day: string; income: number; costs: number }

/** What came in and went out on each day that had either, oldest first. */
export async function dailyTotals(gameId: number): Promise<DayTotals[]> {
  const days = new Map<string, DayTotals>();
  for (const m of await allMoney(gameId)) {
    const d = days.get(m.day) ?? { day: m.day, income: 0, costs: 0 };
    d[m.type === 'income' ? 'income' : 'costs'] += m.amount;
    days.set(m.day, d);
  }
  return [...days.values()].reverse();
}

/** Each run with what it earned and cost. */
export async function runsReport(filter: { gameId?: unknown; type?: unknown } = {}): Promise<any[]> {
  let q = `
    SELECT
      r.id, r.title, r.type, r.status, r.location, r.notes, r.started_at, r.ended_at,
      g.name as game_name, g.currency,
      v.name as vehicle_name,
      COALESCE((SELECT SUM(s.total_revenue) FROM ${RUN_SALES('r.id')}), 0)
        + COALESCE((SELECT SUM(hj.agreed_payout + COALESCE(hj.bonus_payout, 0))
                    FROM hauling_jobs hj WHERE hj.run_id = r.id AND hj.status = 'delivered'), 0)
        + COALESCE((SELECT SUM(
            CASE WHEN is_shared = 1 AND shared_player_count > 0
              THEN (agreed_payout + COALESCE(bonus_payout, 0)) / shared_player_count
              ELSE (agreed_payout + COALESCE(bonus_payout, 0))
            END)
            FROM contracts WHERE run_id = r.id AND status = 'complete'), 0)
        + ${MISSION_INCOME('r.id')}
        as revenue,
      ${RUN_COSTS('r.id')} as expenses,
      COALESCE((SELECT SUM(actual_payout) FROM run_crew WHERE run_id = r.id AND payout_settled = 1), 0)
        + COALESCE((SELECT SUM(amount) FROM ledger_entries WHERE run_id = r.id AND type = 'crew_payout'), 0)
        as crew_payouts,
      CASE WHEN r.started_at IS NOT NULL AND r.ended_at IS NOT NULL
        THEN ROUND((julianday(r.ended_at) - julianday(r.started_at)) * 24, 2)
        ELSE NULL
      END as duration_hours
    FROM runs r
    JOIN games g ON r.game_id = g.id
    LEFT JOIN vehicles v ON r.vehicle_id = v.id
    WHERE 1=1
  `;
  const args: unknown[] = [];
  if (filter.gameId) { q += ' AND r.game_id = ?'; args.push(filter.gameId); }
  if (filter.type) { q += ' AND r.type = ?'; args.push(filter.type); }
  q += ' ORDER BY r.created_at DESC';

  return (await db.all(q, args)).map(r => {
    const profit = r.revenue - r.expenses - r.crew_payouts;
    return { ...r, profit, profitPerHour: r.duration_hours ? Math.round(profit / r.duration_hours) : null };
  });
}
