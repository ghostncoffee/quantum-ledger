import { Router } from 'express';
import { routeError } from '../lib/routeError';
import { db } from '../db';
import { getShipMatrix } from '../lib/shipMatrix';
import { queueHangarSync } from '../lib/clanSync';
import { findShip } from '../lib/ships';

const router = Router();

/** Anything but a known origin is stored as unknown. */
const toOrigin = (value: unknown) => (value === 'pledge' || value === 'in_game' ? value : null);

router.get('/', async (req, res) => {
  try {
    const { gameId, type } = req.query;
    let q = 'SELECT v.*, g.name as game_name FROM vehicles v LEFT JOIN games g ON v.game_id = g.id WHERE v.wipe_id IS NULL';
    const args: unknown[] = [];
    if (gameId) { q += ' AND v.game_id = ?'; args.push(gameId); }
    if (type) { q += ' AND v.type = ?'; args.push(type); }
    q += ' ORDER BY v.name';
    const vehicles = await db.all(q, args);
    // 0 means that nobody entered an amount. Stays null for ships that aren't known.
    res.json(vehicles.map(v => ({ ...v, scu_capacity: v.scu_capacity || (findShip(v.name)?.scu ?? null) })));
  } catch (e: unknown) { routeError(res, e); }
});

// GET /vehicles/ship-matrix — proxies & caches the Star Citizen Wiki ship matrix
// so the client can enrich tracked vehicles with Foci/Cargo/Crew without CORS issues.
router.get('/ship-matrix', async (_req, res) => {
  try {
    res.json(await getShipMatrix());
  } catch (e: unknown) { routeError(res, e); }
});

// POST /vehicles/hangar — replace a game's vehicles with a hangar export and sync to clan server.
// Vehicles marked in-game are kept, because the export never contains them.
router.post('/hangar', async (req, res) => {
  const { gameId, ships } = req.body;
  if (!gameId || !Array.isArray(ships)) {
    return res.status(400).json({ error: 'gameId and ships[] required' });
  }
  try {
    await db.run("DELETE FROM vehicles WHERE game_id = ? AND origin IS NOT 'in_game'", [gameId]);

    let count = 0;
    for (const ship of ships) {
      const { name, notes, nickname, origin } = ship;
      if (!name) continue;
      await db.run(
        "INSERT INTO vehicles (name, type, game_id, notes, nickname, origin, added_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))",
        [name, findShip(name)?.type ?? 'other', gameId, notes ?? null, nickname ?? null, toOrigin(origin)]
      );
      count++;
    }

    void queueHangarSync(gameId);

    res.status(201).json({ ok: true, count });
  } catch (e: unknown) { routeError(res, e); }
});

router.post('/', async (req, res) => {
  const { name, type, crew_min, crew_max, scu_capacity, gameId, notes, nickname, origin } = req.body;
  if (!name || !type) return res.status(400).json({ error: 'name and type required' });
  try {
    const result = await db.run(
      "INSERT INTO vehicles (name, type, crew_min, crew_max, scu_capacity, game_id, notes, nickname, origin, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))",
      [name, type, crew_min ?? 1, crew_max ?? 1, scu_capacity ?? 0, gameId ?? null, notes ?? null, nickname ?? null, toOrigin(origin)]
    );
    res.status(201).json({ id: result.lastInsertRowid });
    void queueHangarSync(gameId);
  } catch (e: unknown) { routeError(res, e); }
});

router.put('/:id', async (req, res) => {
  const { name, type, crew_min, crew_max, scu_capacity, gameId, notes, nickname, origin } = req.body;
  try {
    await db.run(
      'UPDATE vehicles SET name = COALESCE(?, name), type = COALESCE(?, type), crew_min = COALESCE(?, crew_min), crew_max = COALESCE(?, crew_max), scu_capacity = COALESCE(?, scu_capacity), game_id = COALESCE(?, game_id), notes = COALESCE(?, notes), nickname = CASE WHEN ? THEN ? ELSE nickname END, origin = CASE WHEN ? THEN ? ELSE origin END WHERE id = ?',
      [name ?? null, type ?? null, crew_min ?? null, crew_max ?? null, scu_capacity ?? null, gameId ?? null, notes ?? null, nickname === undefined ? 0 : 1, nickname ?? null, origin === undefined ? 0 : 1, toOrigin(origin), req.params.id]
    );
    res.json({ ok: true });
    const row = await db.get('SELECT game_id FROM vehicles WHERE id = ?', [req.params.id]) as any;
    void queueHangarSync(row?.game_id);
  } catch (e: unknown) { routeError(res, e); }
});

// DELETE /vehicles — bulk-clear, optionally scoped to a game (used to wipe the
// hangar before a fresh import so re-imports replace rather than merge).
router.delete('/', async (req, res) => {
  try {
    const { gameId } = req.query;
    if (gameId) {
      await db.run('DELETE FROM vehicles WHERE game_id = ?', [gameId]);
    } else {
      await db.run('DELETE FROM vehicles');
    }
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

router.delete('/:id', async (req, res) => {
  try {
    const row = await db.get('SELECT game_id FROM vehicles WHERE id = ?', [req.params.id]) as any;
    await db.run('DELETE FROM vehicles WHERE id = ?', [req.params.id]);
    res.json({ ok: true });
    void queueHangarSync(row?.game_id);
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
