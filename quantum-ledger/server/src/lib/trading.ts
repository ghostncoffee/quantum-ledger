import { db } from '../db';
import { round } from './deleteRun';
import { inventoryIn, inventoryOut } from './inventory';

/** How much counts as nothing left, because amounts are stored as fractions. */
const NOTHING = 1e-6;

export interface Purchase {
  runId: number;
  commodity: string;
  /** In SCU. */
  quantity: number;
  boxes: number | null;
  scuPerBox: number | null;
  total: number;
  buyLocation: string | null;
  sellLocation: string | null;
  /** Set when it was read from Game.log. */
  logTradeId?: number;
}

/** Records cargo bought on a run, and adds it to the inventory. */
export async function savePurchase(p: Purchase): Promise<number> {
  const result = await db.run(
    `INSERT INTO trading_entries
       (run_id, commodity, quantity_bought, box_quantity, scu_per_box, buy_price_per_unit, total_cost, buy_location, sell_location, log_trade_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    // The price is for one box when the boxes are known, and otherwise for one SCU.
    [p.runId, p.commodity, p.quantity, p.boxes, p.scuPerBox, round(p.total / (p.boxes || p.quantity)), p.total,
     p.buyLocation, p.sellLocation, p.logTradeId ?? null],
  );
  const run = await db.get('SELECT game_id FROM runs WHERE id = ?', [p.runId]);
  if (run) {
    await inventoryIn(run.game_id, p.commodity, p.quantity, p.runId, p.total / p.quantity, `Bought for trading: ${p.commodity}`, p.logTradeId);
  }
  return result.lastInsertRowid;
}

/** Sets whether cargo is in transit, partly sold or sold, from the sales recorded on it. */
export async function updateEntryStatus(entryId: number): Promise<void> {
  await db.run(
    `UPDATE trading_entries SET status = CASE
       WHEN sold.t >= quantity_bought - ${NOTHING} THEN 'sold' WHEN sold.t > 0 THEN 'partial' ELSE 'in_transit' END
     FROM (SELECT COALESCE(SUM(quantity_sold), 0) AS t FROM sales WHERE trading_entry_id = ?1) sold
     WHERE id = ?1`, [entryId]);
}

export interface CargoSale {
  runId: number;
  commodity: string;
  quantity: number;
  total: number;
  location: string | null;
  soldAt: string;
  logTradeId: number;
}

/**
 * Records a sale read from Game.log. It is taken from the run's cargo of the same commodity, oldest
 * first, so one sale can become several rows. What the run didn't buy is a sale without cargo.
 */
export async function saveCargoSale(s: CargoSale, isSame: (a: string, b: string) => boolean): Promise<void> {
  const cargo = (await db.all(
    `SELECT id, commodity, quantity_bought - COALESCE((SELECT SUM(quantity_sold) FROM sales WHERE trading_entry_id = te.id), 0) AS remaining
     FROM trading_entries te WHERE run_id = ? ORDER BY id`, [s.runId])).filter(c => isSame(c.commodity, s.commodity));

  const parts: { entryId: number | null; quantity: number }[] = [];
  let left = s.quantity;
  for (const c of cargo) {
    const quantity = Math.min(left, c.remaining);
    if (quantity <= NOTHING) continue;
    parts.push({ entryId: c.id, quantity });
    left -= quantity;
  }
  if (left > NOTHING) parts.push({ entryId: null, quantity: left });

  const price = s.total / s.quantity;
  await db.batch(parts.map(part => ({
    sql: `INSERT INTO sales (run_id, trading_entry_id, commodity, quantity_sold, price_per_unit, total_revenue, location, sold_at, log_trade_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [s.runId, part.entryId, s.commodity, part.quantity, price, s.total * (part.quantity / s.quantity), s.location, s.soldAt, s.logTradeId],
  })));
  for (const part of parts) if (part.entryId != null) await updateEntryStatus(part.entryId);

  const run = await db.get('SELECT game_id FROM runs WHERE id = ?', [s.runId]);
  // The inventory may have the name as the player typed it.
  if (run) await inventoryOut(run.game_id, cargo[0]?.commodity ?? s.commodity, s.quantity, s.runId, `Sold: ${s.commodity}`, s.logTradeId);
}
