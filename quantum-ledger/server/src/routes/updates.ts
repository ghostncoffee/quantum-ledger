import { Router } from 'express';
import { db } from '../db';
import { routeError } from '../lib/routeError';
import { availableUpdate } from '../lib/updateCheck';

const router = Router();

// GET /updates — the newer version, if there is one, and whether the user chose to skip it
router.get('/', async (_req, res) => {
  try {
    const version = await availableUpdate();
    const skipped = await db.get("SELECT value FROM settings WHERE key = 'skippedVersion'");
    res.json({ version, skipped: version !== null && skipped?.value === version });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /updates/skip — hides the notice until a version after this one is out
router.post('/skip', async (req, res) => {
  try {
    const version = String(req.body?.version ?? '');
    if (!/^\d+\.\d+\.\d+$/.test(version)) return res.status(400).json({ error: 'version is required' });
    await db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('skippedVersion', ?)", [version]);
    res.json({ success: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
