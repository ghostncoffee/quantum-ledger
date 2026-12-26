import { db } from '../db';
import { dropHeldOfRun } from './clanSync';
import { MISSION_INCOME } from './payouts';
import { RUN_COSTS, RUN_FEES, RUN_SALES } from './totals';

export interface StockChange {
  id: number;
  item: string;
  from: number;
  to: number;
  unitCost: number | null;
  /** What was taken out later and can now only be taken in part, because less was there. */
  shortened: { id: number; quantity: number }[];
}

export interface RunDeletion {
  sales: { count: number; total: number };
  /** What the Accounting totals go down by. */
  totals: { income: number; expenses: number; crewPayouts: number };
  stock: StockChange[];
  /** Linked missions from the game log. They and their income are kept, without a run. */
  missions: { count: number; total: number };
  /** Other entries on the Accounting page about this run, which are kept. */
  ledgerEntries: number;
}

export interface Transaction {
  id: number;
  run_id: number | null;
  crafting_job_id?: number | null;
  log_trade_id?: number | null;
  type: string;
  quantity: number;
  unit_cost: number | null;
}

const JOBS = `SELECT id FROM refining_jobs
  WHERE mining_entry_id IN (SELECT id FROM mining_entries WHERE run_id = ?)
     OR bag_id IN (SELECT id FROM mining_bags WHERE run_id = ?)`;

// Sales made on the Refining page have no run, only a refining job, which is deleted with the run.
const SALES = `FROM sales WHERE run_id = ? OR (run_id IS NULL AND refining_job_id IN (${JOBS}))`;

/** Only stock that a run or a crafting job brought in changes an item's average cost. */
const changesCost = (t: Transaction) => t.type === 'in' && (t.run_id != null || t.crafting_job_id != null) && (t.unit_cost ?? 0) > 0;

export const round = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * What an item's stock would be if a run or crafting job had never touched it. Its history is walked
 * back to the start, then forward again without the changes that `isUndone` picks, so stock is never taken below zero.
 */
export function stockWithout(
  current: { quantity: number; unitCost: number | null },
  history: Transaction[],
  isUndone: (t: Transaction) => boolean,
): Pick<StockChange, 'unitCost' | 'shortened'> & { quantity: number } {
  let quantity = current.quantity;
  let cost = current.unitCost ?? 0;
  for (const t of [...history].reverse()) {
    if (t.type !== 'in') { quantity += t.quantity; continue; }
    const before = quantity - t.quantity;
    if (changesCost(t)) cost = before > 0 ? (cost * quantity - t.quantity * t.unit_cost!) / before : 0;
    quantity = before;
  }
  quantity = Math.max(0, quantity);

  const shortened: StockChange['shortened'] = [];
  for (const t of history) {
    if (isUndone(t)) continue;
    if (t.type !== 'in') {
      if (t.quantity > quantity + 1e-6) shortened.push({ id: t.id, quantity: round(quantity) });
      quantity = Math.max(0, quantity - t.quantity);
      continue;
    }
    const after = quantity + t.quantity;
    if (changesCost(t)) cost = (cost * quantity + t.quantity * t.unit_cost!) / after;
    quantity = after;
  }

  // A cost of nothing or less means it was edited by hand since, so the walk back can't be trusted.
  const costChanged = history.some(t => isUndone(t) && changesCost(t));
  return {
    quantity: round(quantity),
    unitCost: costChanged && quantity > 0 && cost > 1e-6 ? round(cost) : current.unitCost,
    shortened,
  };
}

/** What undoing everything a run, crafting job or trade from the game log did to the stock would change. */
export async function stockChanges(column: 'run_id' | 'crafting_job_id' | 'log_trade_id', id: number): Promise<StockChange[]> {
  const items = await db.all(
    `SELECT id, item, quantity, unit_cost FROM inventory
     WHERE id IN (SELECT inventory_id FROM inventory_transactions WHERE ${column} = ?) ORDER BY item`,
    [id],
  );
  const changes: StockChange[] = [];
  for (const i of items) {
    const history = await db.all(
      'SELECT id, run_id, crafting_job_id, log_trade_id, type, quantity, unit_cost FROM inventory_transactions WHERE inventory_id = ? ORDER BY id',
      [i.id],
    );
    const to = stockWithout({ quantity: i.quantity, unitCost: i.unit_cost }, history as Transaction[], t => t[column] === id);
    changes.push({ id: i.id, item: i.item, from: i.quantity, to: to.quantity, unitCost: to.unitCost, shortened: to.shortened });
  }
  return changes;
}

/** The history has to match what is left, or undoing something else later would bring back too much. */
export const setStock = (s: StockChange) => [
  {
    sql: "UPDATE inventory SET quantity = ?, unit_cost = ?, updated_at = datetime('now') WHERE id = ?",
    args: [s.to, s.unitCost, s.id],
  },
  ...s.shortened.map(t => ({ sql: 'UPDATE inventory_transactions SET quantity = ? WHERE id = ?', args: [t.quantity, t.id] })),
];

/** What deleting a run would do to sales, totals and stock, or null if there is no such run. */
export async function previewRunDeletion(runId: number): Promise<RunDeletion | null> {
  if (!await db.get('SELECT id FROM runs WHERE id = ?', [runId])) return null;
  const sum = async (sql: string, args: unknown[] = [runId]) => Number((await db.get(sql, args)).total);

  const sales = await db.get(
    `SELECT COUNT(*) AS count, COALESCE(SUM(total_revenue), 0) AS total ${SALES}`, [runId, runId, runId]);
  // The same income as the Accounting summary counts
  const income =
    await sum(`SELECT COALESCE(SUM(s.total_revenue), 0) AS total FROM ${RUN_SALES('?')}`)
    + await sum(`SELECT COALESCE(SUM(agreed_payout + COALESCE(bonus_payout, 0)), 0) AS total
                 FROM hauling_jobs WHERE run_id = ? AND status = 'delivered'`)
    + await sum(`SELECT COALESCE(SUM((agreed_payout + COALESCE(bonus_payout, 0))
                   / CASE WHEN is_shared = 1 AND shared_player_count > 0 THEN shared_player_count ELSE 1 END), 0) AS total
                 FROM contracts WHERE run_id = ? AND status = 'complete'`);
  return {
    sales: { count: Number(sales.count), total: Number(sales.total) },
    totals: {
      income,
      expenses: await sum(`SELECT ${RUN_COSTS('?1')} AS total`),
      crewPayouts: await sum(
        'SELECT COALESCE(SUM(actual_payout), 0) AS total FROM run_crew WHERE run_id = ? AND payout_settled = 1'),
    },
    stock: (await stockChanges('run_id', runId)).filter(s => s.from !== s.to),
    missions: {
      count: await sum(`SELECT COUNT(*) AS total FROM missions m JOIN ledger_entries le ON le.id = m.ledger_entry_id
                        WHERE m.run_id = ? AND le.type = 'income'`),
      total: await sum(`SELECT ${MISSION_INCOME('?')} AS total`),
    },
    ledgerEntries: await sum(
      `SELECT COUNT(*) AS total FROM ledger_entries
       WHERE (run_id = ? OR id IN (SELECT ledger_entry_id FROM balance_changes WHERE run_id = ?))
         AND id NOT IN (SELECT ledger_entry_id FROM missions WHERE ledger_entry_id IS NOT NULL)`, [runId, runId]),
  };
}

/** Deletes a run with everything recorded on it, and undoes what it did to the stock. */
export async function deleteRun(runId: number): Promise<void> {
  const stock = await stockChanges('run_id', runId);
  await db.batch([
    { sql: `DELETE ${SALES}`, args: [runId, runId, runId] },
    // A sale on another run keeps its income there.
    { sql: `UPDATE sales SET refining_job_id = NULL WHERE refining_job_id IN (${JOBS})`, args: [runId, runId] },
    ...stock.flatMap(setStock),
    { sql: 'DELETE FROM inventory_transactions WHERE run_id = ?', args: [runId] },
    // Without this they would lose their run but still count in the totals.
    { sql: 'DELETE FROM expenses WHERE run_id = ?', args: [runId] },
    { sql: 'UPDATE missions SET run_id = NULL WHERE run_id = ?', args: [runId] },
    { sql: 'UPDATE ledger_entries SET run_id = NULL WHERE run_id = ?', args: [runId] },
    // A session shared with other runs loses this run's part of its fee, so the others don't pay for it.
    {
      sql: `UPDATE refinery_sessions SET total_cost = total_cost - p.part
            FROM (SELECT f.session_id, SUM(f.session_part) AS part FROM ${RUN_FEES('?')} GROUP BY f.session_id) p
            WHERE p.session_id = refinery_sessions.id`,
      args: [runId],
    },
    // Refinery sessions that would be left with no jobs. The rest keep their other jobs.
    {
      sql: `DELETE FROM refinery_sessions
            WHERE id IN (SELECT session_id FROM refining_jobs WHERE id IN (${JOBS}))
              AND NOT EXISTS (SELECT 1 FROM refining_jobs rj
                              WHERE rj.session_id = refinery_sessions.id AND rj.id NOT IN (${JOBS}))`,
      args: [runId, runId, runId, runId],
    },
    dropHeldOfRun(runId),
    { sql: 'DELETE FROM runs WHERE id = ?', args: [runId] },
  ]);
}
