import { Router } from 'express';
import path from 'path';
import { startBackgroundWork, stopBackgroundWork } from '../lib/backgroundWork';
import { contents } from '../lib/dataBackup';
import { cancelDeletion, requestDeletion } from '../lib/deleteData';
import { routeError } from '../lib/routeError';
import { canRestart, restartWithoutUpdate } from '../lib/updateInstall';

const router = Router();

/** Everything the app keeps is in here: `data`, `updates`, and what the window stores. */
const appFolder = () => path.resolve(process.env.DATA_DIR!, '..');

// GET /local-data — what deleting everything would delete. Only the packaged desktop app can do it.
router.get('/', async (_req, res) => {
  try {
    res.json(canRestart() ? { canDelete: true, folder: appFolder(), contents: await contents() } : { canDelete: false });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /local-data/delete — { reopen }. Closes the app and deletes everything it keeps on this computer.
router.post('/delete', async (req, res) => {
  if (typeof req.body.reopen !== 'boolean') return res.status(400).json({ error: 'reopen is required' });
  if (!canRestart()) return res.status(409).json({ error: 'Only the installed or portable app can do this.' });
  stopBackgroundWork();
  try {
    requestDeletion(appFolder(), req.body.reopen);
    await restartWithoutUpdate();
    res.status(202).json({ success: true });
  } catch (e: unknown) {
    // Otherwise a later start would delete everything after all.
    cancelDeletion(appFolder());
    await startBackgroundWork();
    routeError(res, e);
  }
});

export default router;
