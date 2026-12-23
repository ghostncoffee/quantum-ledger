import { randomUUID } from 'crypto';
import { Router, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { db } from '../db';
import { startBackgroundWork, stopBackgroundWork } from '../lib/backgroundWork';
import { queueHangarSync } from '../lib/clanSync';
import {
  BackupError, contents, lastRestore, makeFolder, prepareBackup, removeFolder, restoreBackup, undoRestore, writeBackup,
} from '../lib/dataBackup';
import { routeError } from '../lib/routeError';

const router = Router();

function fail(res: Response, e: unknown): void {
  if (e instanceof BackupError) res.status(400).json({ error: e.message });
  else routeError(res, e);
}

/** The file that was picked, until it is restored, dropped or replaced by another. */
let picked: { id: string; folder: string; file: string } | null = null;
let busy = false;
const stillBusy = () => new BackupError('A restore is already running. Wait for it to finish.');

function dropPicked(): void {
  if (picked) removeFolder(picked.folder);
  picked = null;
}

/** Nothing may write between the old data and the new, so everything that runs by itself stops first. */
async function whileStopped<T>(change: () => Promise<T>): Promise<T> {
  if (busy) throw stillBusy();
  busy = true;
  stopBackgroundWork();
  try {
    return await change();
  } finally {
    await startBackgroundWork();
    busy = false;
  }
}

/** The org has the ships from before, so it needs the current list. */
async function sendShips(): Promise<void> {
  await queueHangarSync((await db.get("SELECT id FROM games WHERE name = 'Star Citizen' LIMIT 1"))?.id);
}

// GET /backup — the last restore, which can be undone
router.get('/', (_req, res) => {
  try {
    res.json({ lastRestore: lastRestore() });
  } catch (e: unknown) { fail(res, e); }
});

// GET /backup/file — all data as one file
router.get('/file', async (_req, res) => {
  const folder = makeFolder();
  try {
    const file = path.join(folder, 'backup.db');
    await writeBackup(file);
    res.type('application/octet-stream').send(await fs.promises.readFile(file));
  } catch (e: unknown) { fail(res, e); } finally { removeFolder(folder); }
});

// POST /backup/picked — the bytes of a backup. Checks it and says what is in it, without changing anything.
router.post('/picked', async (req, res) => {
  const folder = makeFolder();
  try {
    const file = path.join(folder, 'picked.db');
    await pipeline(req, fs.createWriteStream(file));
    const backup = await prepareBackup(file);
    const current = await contents();
    if (busy) throw stillBusy();
    dropPicked();
    picked = { id: randomUUID(), folder, file };
    res.json({ id: picked.id, backup, current });
  } catch (e: unknown) {
    removeFolder(folder);
    fail(res, e);
  }
});

// DELETE /backup/picked — the user changed their mind
router.delete('/picked', (_req, res) => {
  if (!busy) dropPicked();
  res.json({ ok: true });
});

// POST /backup/restore — { id }. Replaces all data with the picked file.
router.post('/restore', async (req, res) => {
  const chosen = picked;
  if (!chosen || chosen.id !== req.body.id) return res.status(409).json({ error: 'Pick the backup again.' });
  try {
    await whileStopped(() => restoreBackup(chosen.file));
    dropPicked();
    res.json({ ok: true });
    void sendShips();
  } catch (e: unknown) { fail(res, e); }
});

// POST /backup/undo — brings back the data from before the last restore
router.post('/undo', async (_req, res) => {
  try {
    if (!await whileStopped(undoRestore)) return res.status(409).json({ error: 'There is no restore to undo.' });
    res.json({ ok: true });
    void sendShips();
  } catch (e: unknown) { fail(res, e); }
});

export default router;
