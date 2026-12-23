import express from 'express';
import { db } from '../db';
import { getDefaultBlueprints } from '../lib/defaultBlueprints';
import { getBlueprintMatrix } from '../lib/blueprintMatrix';

const router = express.Router();

// GET /blueprints/defaults — proxies & caches the SC Wiki list of always-available blueprints
router.get('/defaults', async (_req, res) => {
  try {
    res.json(await getDefaultBlueprints());
  } catch (e) {
    console.error('[blueprints GET /defaults]', e);
    res.status(500).json({ error: 'Failed to fetch default blueprints' });
  }
});

// GET /blueprints/matrix — proxies & caches the SC Wiki blueprint catalogue (item types, craft times)
router.get('/matrix', async (_req, res) => {
  try {
    res.json(await getBlueprintMatrix());
  } catch (e) {
    console.error('[blueprints GET /matrix]', e);
    res.status(500).json({ error: 'Failed to fetch blueprint matrix' });
  }
});

// GET /blueprints — list all discovered blueprints
router.get('/', async (req, res) => {
  try {
    const { gameId, search } = req.query;
    let sql = 'SELECT b.*, g.name as game_name FROM blueprints b JOIN games g ON b.game_id = g.id WHERE 1=1';
    const params: unknown[] = [];

    if (gameId) {
      sql += ' AND b.game_id = ?';
      params.push(gameId);
    }

    if (search) {
      sql += ' AND b.product_name LIKE ?';
      params.push(`%${search}%`);
    }

    sql += ' ORDER BY b.discovered_at DESC';
    const blueprints = await db.all(sql, params);
    res.json(blueprints);
  } catch (err) {
    console.error('[blueprints GET]', err);
    res.status(500).json({ error: 'Failed to fetch blueprints' });
  }
});

// GET /blueprints/summary — summary statistics
router.get('/summary', async (req, res) => {
  try {
    const { gameId } = req.query;

    let whereSql = '';
    const params: unknown[] = [];

    if (gameId) {
      whereSql = ' WHERE game_id = ?';
      params.push(gameId);
    }

    const total = await db.get(`SELECT COUNT(*) as count FROM blueprints${whereSql}`, params);
    const byGame = await db.all(
      `SELECT g.id, g.name, COUNT(b.id) as count FROM blueprints b JOIN games g ON b.game_id = g.id${whereSql} GROUP BY g.id ORDER BY g.name`,
      params
    );

    const recent = await db.all(
      `SELECT b.*, g.name as game_name FROM blueprints b JOIN games g ON b.game_id = g.id${whereSql} ORDER BY b.discovered_at DESC LIMIT 5`,
      params
    );

    res.json({
      total: total?.count ?? 0,
      byGame: (byGame as any[]).map(row => ({ gameId: row.id, gameName: row.name, count: row.count })),
      recent: recent,
    });
  } catch (err) {
    console.error('[blueprints GET /summary]', err);
    res.status(500).json({ error: 'Failed to fetch summary' });
  }
});

// DELETE /blueprints/:id — delete a blueprint entry, and keep the game logs from bringing it back
router.delete('/:id', async (req, res) => {
  try {
    await db.batch([
      {
        sql: `INSERT OR REPLACE INTO removed_blueprints (game_id, product_name, removed_at)
              SELECT game_id, product_name, ? FROM blueprints WHERE id = ?`,
        args: [new Date().toISOString(), req.params.id],
      },
      { sql: 'DELETE FROM blueprints WHERE id = ?', args: [req.params.id] },
    ]);
    res.json({ success: true });
  } catch (err) {
    console.error('[blueprints DELETE]', err);
    res.status(500).json({ error: 'Failed to delete blueprint' });
  }
});

export default router;
