import { db } from '../db';
import { inventoryOut } from './inventory';

/** How much counts as nothing left, because amounts are stored as fractions. */
const NOTHING = 1e-6;

/** Sets whether cargo is in transit, partly sold or sold, from the sales recorded on it. */
export async function updateEntryStatus(entryId: number): Promise<void> {
  await db.run(
    `UPDATE trading_entries SET status = CASE
       WHEN sold.t >= quantity_bought - ${NOTHING} THEN 'sold' WHEN sold.t > 0 THEN 'partial' ELSE 'in_transit' END
     FROM (SELECT COALESCE(SUM(quantity_sold), 0) AS t FROM sales WHERE trading_entry_id = ?1) sold
     WHERE id = ?1`, [entryId]);
}

/** Deletes a sale of traded cargo, and puts what it took out of the inventory back. */
export async function deleteCargoSale(saleId: number): Promise<void> {
  const sale = await db.get('SELECT * FROM sales WHERE id = ?', [saleId]);
  if (!sale) return;
  // A sale takes no more than the inventory had, so its own change says how much to put back.
  // When an older version deleted the cargo but not this sale, it corrected the inventory then.
  const hasCargo = await db.get('SELECT id FROM trading_entries WHERE id = ?', [sale.trading_entry_id]);
  const taken = hasCargo && await db.get(
    `SELECT t.id, t.inventory_id, t.quantity FROM inventory_transactions t
     JOIN inventory i ON i.id = t.inventory_id
     WHERE t.run_id = ? AND t.type = 'out' AND t.reason = ? AND i.item = ? AND t.quantity <= ?
     ORDER BY t.quantity DESC, t.id DESC LIMIT 1`,
    [sale.run_id, `Sold: ${sale.commodity}`, sale.commodity, sale.quantity_sold + NOTHING]);
  await db.batch([
    ...(taken ? [
      { sql: "UPDATE inventory SET quantity = quantity + ?, updated_at = datetime('now') WHERE id = ?", args: [taken.quantity, taken.inventory_id] },
      { sql: 'DELETE FROM inventory_transactions WHERE id = ?', args: [taken.id] },
    ] : []),
    { sql: 'DELETE FROM sales WHERE id = ?', args: [saleId] },
  ]);
  if (hasCargo) await updateEntryStatus(hasCargo.id);
}

/** Deletes cargo that was bought, with its sales: their revenue would otherwise stay on the run. */
export async function deletePurchase(entryId: number): Promise<void> {
  for (const sale of await db.all('SELECT id FROM sales WHERE trading_entry_id = ?', [entryId])) await deleteCargoSale(sale.id);
  const te = await db.get(
    `SELECT te.commodity, te.quantity_bought, te.run_id, r.game_id
     FROM trading_entries te JOIN runs r ON te.run_id = r.id WHERE te.id = ?`, [entryId]);
  if (te) await inventoryOut(te.game_id, te.commodity, te.quantity_bought, te.run_id, `Deleted trading entry: ${te.commodity}`);
  await db.run('DELETE FROM trading_entries WHERE id = ?', [entryId]);
}
