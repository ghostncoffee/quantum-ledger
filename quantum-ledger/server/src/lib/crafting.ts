import { db } from '../db';
import { allBlueprints, blueprintKey, type CatalogueBlueprint, type Material } from './catalogue';
import { round, setStock, stockChanges, type StockChange } from './deleteRun';

interface StockRow { id: number; item: string; quantity: number; unit_cost: number | null }

/** The same material under another spelling. Ore is something else: "Iron (ore)" is not "Iron". */
const materialKey = (name: string) =>
  blueprintKey(name).replace('quantanium', 'quantainium').replace('aluminium', 'aluminum');

/** Everything in the game's inventory. An item can be there more than once, at different places. */
async function readStock(gameId: number): Promise<Map<string, StockRow[]>> {
  const stock = new Map<string, StockRow[]>();
  const rows = await db.all(
    'SELECT id, item, quantity, unit_cost FROM inventory WHERE game_id = ? AND quantity > 0 ORDER BY quantity DESC, id', [gameId]);
  for (const { id, item, quantity, unit_cost } of rows) {
    const key = materialKey(item);
    stock.set(key, [...(stock.get(key) ?? []), { id, item, quantity, unit_cost }]);
  }
  return stock;
}

const amount = (rows: StockRow[] = []) => round(rows.reduce((sum, r) => sum + r.quantity, 0));

function averageCost(rows: StockRow[] = []): number | null {
  const priced = rows.filter(r => (r.unit_cost ?? 0) > 0);
  return priced.length ? round(priced.reduce((sum, r) => sum + r.quantity * r.unit_cost!, 0) / amount(priced)) : null;
}

/** Takes up to `wanted` out of `rows`, largest stock first, and says how much came from which row. */
function take(rows: StockRow[] = [], wanted: number): { id: number; quantity: number }[] {
  const taken: { id: number; quantity: number }[] = [];
  for (const row of rows) {
    const quantity = round(Math.min(row.quantity, wanted));
    if (quantity <= 0) continue;
    row.quantity = round(row.quantity - quantity);
    wanted = round(wanted - quantity);
    taken.push({ id: row.id, quantity });
  }
  return taken;
}

/** The wiki's blueprints, or none while they can't be downloaded: materials can also be typed in. */
async function knownBlueprints(): Promise<CatalogueBlueprint[]> {
  let timer: NodeJS.Timeout | undefined;
  const tooSlow = new Promise<CatalogueBlueprint[]>(resolve => { timer = setTimeout(() => resolve([]), 5_000); });
  const blueprints = await Promise.race([allBlueprints().catch(() => []), tooSlow]);
  clearTimeout(timer);
  return blueprints;
}

export interface JobMaterials {
  /** Blueprints with this name need different materials, so none are filled in. */
  ambiguous: boolean;
  materials: (Material & { inStock: number; unitCost: number | null })[];
}

/** What it takes to craft `quantity` of an item. Empty for an item the wiki doesn't know. */
export async function materialsFor(gameId: number, item: string, quantity: number): Promise<JobMaterials> {
  const key = blueprintKey(item);
  const game = await db.get('SELECT name FROM games WHERE id = ?', [gameId]);
  if (!key || !/star citizen/i.test(game?.name ?? '')) return { ambiguous: false, materials: [] };

  const recipes = (await knownBlueprints()).filter(b => blueprintKey(b.output_name) === key && b.materials.length).map(b => b.materials);
  if (new Set(recipes.map(r => JSON.stringify(r))).size > 1) return { ambiguous: true, materials: [] };

  const stock = await readStock(gameId);
  return {
    ambiguous: false,
    materials: (recipes[0] ?? []).map(m => {
      const rows = stock.get(materialKey(m.name));
      return { ...m, quantity: round(m.quantity * quantity), inStock: amount(rows), unitCost: averageCost(rows) };
    }),
  };
}

export async function materialNames(): Promise<string[]> {
  return [...new Set((await knownBlueprints()).flatMap(b => b.materials.map(m => m.name)))].sort();
}

/** Adds each job's materials, with how much of them the inventory has. */
export async function withInputs(jobs: any[]): Promise<any[]> {
  const units = new Map((await knownBlueprints()).flatMap(b => b.materials.map(m => [materialKey(m.name), m.unit])));
  const result = [];
  for (const job of jobs) {
    const inputs = await db.all('SELECT * FROM crafting_inputs WHERE crafting_job_id = ? ORDER BY id', [job.id]);
    const open = job.status === 'in_progress' && inputs.length > 0;
    const stock = open ? await readStock(job.resolved_game_id) : new Map<string, StockRow[]>();
    result.push({
      ...job,
      inputs: inputs.map(input => {
        const key = materialKey(input.material);
        const in_stock = amount(stock.get(key));
        // A material that is listed twice can't use the same stock twice.
        take(stock.get(key), input.quantity_required);
        return { ...input, unit: units.get(key) ?? null, in_stock };
      }),
    });
  }
  return result;
}

const findJob = (id: number) => db.get(
  `SELECT cj.*, COALESCE(r.game_id, cj.game_id) AS game
   FROM crafting_jobs cj LEFT JOIN runs r ON cj.run_id = r.id WHERE cj.id = ?`, [id]);

/** Finishes a job. Returns false if it isn't in progress. */
export async function finishJob(id: number, { takeMaterials, addOutput }: { takeMaterials: boolean; addOutput: boolean }): Promise<boolean> {
  const job = await findJob(id);
  if (job?.status !== 'in_progress') return false;
  const inputs = await db.all('SELECT material, quantity_required, total_cost FROM crafting_inputs WHERE crafting_job_id = ? ORDER BY id', [id]);

  const statements: { sql: string; args: unknown[] }[] = [
    { sql: "UPDATE crafting_jobs SET status = 'complete', completed_at = ? WHERE id = ?", args: [new Date().toISOString(), id] },
  ];
  const record = `INSERT INTO inventory_transactions (inventory_id, run_id, crafting_job_id, type, quantity, unit_cost, reason) VALUES`;

  if (takeMaterials) {
    const stock = await readStock(job.game);
    for (const input of inputs) {
      for (const { id: row, quantity } of take(stock.get(materialKey(input.material)), input.quantity_required)) {
        statements.push(
          { sql: "UPDATE inventory SET quantity = ROUND(quantity - ?, 6), updated_at = datetime('now') WHERE id = ?", args: [quantity, row] },
          { sql: `${record} (?, ?, ?, 'out', ?, NULL, ?)`, args: [row, job.run_id, id, quantity, `Used to craft: ${job.output_item}`] },
        );
      }
    }
  }

  if (addOutput) {
    const cost = inputs.reduce((sum, i) => sum + (i.total_cost ?? 0), 0) / job.output_quantity;
    const unitCost = cost > 0 ? round(cost) : null;
    const reason = `Crafted: ${job.output_item}`;
    // Where it was crafted isn't known, so it doesn't join stock that is at some place.
    const row = await db.get(
      'SELECT id, quantity, unit_cost FROM inventory WHERE game_id = ? AND item = ? AND location IS NULL', [job.game, job.output_item]);
    if (row) {
      const average = unitCost == null ? row.unit_cost
        : round((row.quantity * (row.unit_cost ?? 0) + job.output_quantity * unitCost) / (row.quantity + job.output_quantity));
      statements.push(
        { sql: "UPDATE inventory SET quantity = ROUND(quantity + ?, 6), unit_cost = ?, updated_at = datetime('now') WHERE id = ?", args: [job.output_quantity, average, row.id] },
        { sql: `${record} (?, ?, ?, 'in', ?, ?, ?)`, args: [row.id, job.run_id, id, job.output_quantity, unitCost, reason] },
      );
    } else {
      statements.push(
        { sql: "INSERT INTO inventory (game_id, item, quantity, unit_cost, added_at) VALUES (?, ?, ?, ?, datetime('now'))", args: [job.game, job.output_item, job.output_quantity, unitCost] },
        { sql: `${record} (last_insert_rowid(), ?, ?, 'in', ?, ?, ?)`, args: [job.run_id, id, job.output_quantity, unitCost, reason] },
      );
    }
  }
  await db.batch(statements);
  return true;
}

/** Puts a finished job back in progress. Returns what that changed in the inventory, or null if it isn't finished. */
export async function undoJob(id: number): Promise<StockChange[] | null> {
  if ((await findJob(id))?.status !== 'complete') return null;
  const stock = await stockChanges('crafting_job_id', id);
  await db.batch([
    ...stock.flatMap(setStock),
    { sql: 'DELETE FROM inventory_transactions WHERE crafting_job_id = ?', args: [id] },
    { sql: "UPDATE crafting_jobs SET status = 'in_progress', completed_at = NULL WHERE id = ?", args: [id] },
  ]);
  return stock.filter(s => s.from !== s.to);
}
