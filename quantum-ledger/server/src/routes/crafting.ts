import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { db } from '../db';
import { finishJob, materialNames, materialsFor, undoJob, withInputs } from '../lib/crafting';

const router = Router();

// ─── Standalone: all crafting jobs (no run required) ─────────────────────────
router.get('/jobs', async (req, res) => {
  try {
    const { gameId } = req.query;
    const gId = gameId ? Number(gameId) : null;

    const jobs = await db.all(`
      SELECT cj.*,
        (SELECT COALESCE(SUM(ci.total_cost), 0) FROM crafting_inputs ci WHERE ci.crafting_job_id = cj.id) as total_input_cost,
        r.title as run_title,
        COALESCE(r.game_id, cj.game_id) as resolved_game_id,
        g.name as game_name, g.currency
      FROM crafting_jobs cj
      LEFT JOIN runs r ON cj.run_id = r.id
      LEFT JOIN games g ON COALESCE(r.game_id, cj.game_id) = g.id
      ${gId ? 'WHERE COALESCE(r.game_id, cj.game_id) = ?' : ''}
      ORDER BY cj.id DESC
    `, gId ? [gId] : []);

    res.json(await withInputs(jobs));
  } catch (e: unknown) { routeError(res, e); }
});

// ─── Run-scoped: jobs for a specific run ─────────────────────────────────────
router.get('/run/:runId', async (req, res) => {
  try {
    const jobs = await db.all(`
      SELECT cj.*, r.game_id as resolved_game_id,
        (SELECT COALESCE(SUM(ci.total_cost), 0) FROM crafting_inputs ci WHERE ci.crafting_job_id = cj.id) as total_input_cost
      FROM crafting_jobs cj JOIN runs r ON cj.run_id = r.id WHERE cj.run_id = ?
    `, [req.params.runId]);

    res.json(await withInputs(jobs));
  } catch (e: unknown) { routeError(res, e); }
});

// What the wiki says it takes to craft this, next to what is in the inventory
router.get('/materials', async (req, res) => {
  try {
    res.json(await materialsFor(Number(req.query.gameId), String(req.query.item ?? ''), Number(req.query.quantity) || 1));
  } catch (e: unknown) { routeError(res, e); }
});

router.get('/material-names', async (_req, res) => {
  try {
    res.json(await materialNames());
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/jobs', async (req, res) => {
  const { runId, gameId, outputItem, outputQuantity, estimatedValue, fillMaterials } = req.body;
  if (!outputItem || outputQuantity == null || (!runId && !gameId)) {
    return res.status(400).json({ error: 'outputItem, outputQuantity, and either runId or gameId required' });
  }
  try {
    const result = await db.run(
      'INSERT INTO crafting_jobs (run_id, game_id, output_item, output_quantity, estimated_value) VALUES (?, ?, ?, ?, ?)',
      [runId ?? null, gameId ?? null, outputItem, outputQuantity, estimatedValue ?? null]
    );
    if (fillMaterials) {
      const { game_id } = await db.get(
        'SELECT COALESCE(r.game_id, cj.game_id) AS game_id FROM crafting_jobs cj LEFT JOIN runs r ON cj.run_id = r.id WHERE cj.id = ?',
        [result.lastInsertRowid]);
      const { materials } = await materialsFor(game_id, outputItem, outputQuantity);
      await db.batch(materials.map(m => ({
        sql: 'INSERT INTO crafting_inputs (crafting_job_id, material, quantity_required, cost_per_unit, total_cost) VALUES (?, ?, ?, ?, ?)',
        args: [result.lastInsertRowid, m.name, m.quantity, m.unitCost, m.unitCost == null ? null : m.quantity * m.unitCost],
      })));
    }
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (e: unknown) { routeError(res, e); }
});

// Marks a job as finished, and changes the inventory where the user agreed to it
router.post('/jobs/:id/finish', async (req, res) => {
  try {
    const done = await finishJob(Number(req.params.id), { takeMaterials: req.body.takeMaterials === true, addOutput: req.body.addOutput === true });
    if (!done) return res.status(409).json({ error: 'This job is already finished or was deleted. Reopen the page and try again.' });
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

// Puts a finished job back in progress, and undoes what finishing it did to the inventory
router.post('/jobs/:id/undo', async (req, res) => {
  try {
    const stock = await undoJob(Number(req.params.id));
    if (!stock) return res.status(409).json({ error: "This job isn't finished or was deleted. Reopen the page and try again." });
    res.json({ stock });
  } catch (e: unknown) { routeError(res, e); }
});

router.put('/jobs/:id', async (req, res) => {
  const { outputItem, outputQuantity, estimatedValue, status, completedAt } = req.body;
  try {
    await db.run(`
      UPDATE crafting_jobs SET
        output_item = COALESCE(?, output_item),
        output_quantity = COALESCE(?, output_quantity),
        estimated_value = COALESCE(?, estimated_value),
        status = COALESCE(?, status),
        completed_at = COALESCE(?, completed_at)
      WHERE id = ?
    `, [outputItem ?? null, outputQuantity ?? null, estimatedValue ?? null, status ?? null, completedAt ?? null, req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

router.delete('/jobs/:id', async (req, res) => {
  try {
    await db.run('DELETE FROM crafting_jobs WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/jobs/:jobId/inputs', async (req, res) => {
  const { material, quantityRequired, costPerUnit } = req.body;
  if (!material || quantityRequired == null) {
    return res.status(400).json({ error: 'material and quantityRequired required' });
  }
  try {
    const totalCost = costPerUnit != null ? quantityRequired * costPerUnit : null;
    const result = await db.run(
      'INSERT INTO crafting_inputs (crafting_job_id, material, quantity_required, cost_per_unit, total_cost) VALUES (?, ?, ?, ?, ?)',
      [req.params.jobId, material, quantityRequired, costPerUnit ?? null, totalCost]
    );
    res.status(201).json({ id: result.lastInsertRowid });
  } catch (e: unknown) { routeError(res, e); }
});

router.put('/inputs/:id', async (req, res) => {
  const { material, quantityRequired, quantityUsed, costPerUnit } = req.body;
  const totalCost = (quantityRequired != null && costPerUnit != null) ? quantityRequired * costPerUnit : null;
  try {
    await db.run(`
      UPDATE crafting_inputs SET
        material = COALESCE(?, material),
        quantity_required = COALESCE(?, quantity_required),
        quantity_used = COALESCE(?, quantity_used),
        cost_per_unit = COALESCE(?, cost_per_unit),
        total_cost = COALESCE(?, total_cost)
      WHERE id = ?
    `, [material ?? null, quantityRequired ?? null, quantityUsed ?? null, costPerUnit ?? null, totalCost, req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

router.delete('/inputs/:id', async (req, res) => {
  try {
    await db.run('DELETE FROM crafting_inputs WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
