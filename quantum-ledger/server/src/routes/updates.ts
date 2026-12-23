import { Router } from 'express';
import { db } from '../db';
import { routeError } from '../lib/routeError';
import { availableUpdate } from '../lib/updateCheck';
import { downloadUpdate, downloadUrl, installAndRestart, installProgress } from '../lib/updateInstall';

const router = Router();

// GET /updates — the newer version, if there is one, whether the user chose to skip it, and how installing it is going
router.get('/', async (_req, res) => {
  try {
    const release = await availableUpdate();
    const version = release?.version ?? null;
    const skipped = await db.get("SELECT value FROM settings WHERE key = 'skippedVersion'");
    const activeRun = await db.get("SELECT 1 FROM runs WHERE status = 'active' LIMIT 1");
    res.json({
      version,
      skipped: version !== null && skipped?.value === version,
      downloadUrl: release && downloadUrl(release),
      ...installProgress(release),
      activeRun: Boolean(activeRun),
    });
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

// POST /updates/install — starts downloading the newer version. Only ever called because the user asked for it.
router.post('/install', async (_req, res) => {
  try {
    const release = await availableUpdate();
    if (!release || !downloadUpdate(release)) return res.status(409).json({ error: 'This version can\'t be installed from here.' });
    res.status(202).json({ success: true });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /updates/restart — installs what was downloaded, and opens the app again
router.post('/restart', async (_req, res) => {
  try {
    if (!await installAndRestart()) return res.status(409).json({ error: 'The update isn\'t ready.' });
    res.json({ success: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
