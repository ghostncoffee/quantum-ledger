import { Router } from 'express';
import { db } from '../db';
import { getGameWipe } from '../lib/gameWipe';
import { orgName } from '../lib/orgName';
import { routeError } from '../lib/routeError';
import { requireAdmin } from '../middleware/auth';

const router = Router();

const ALLOWED_KEYS = ['clanName', 'personalTokensOnly'] as const;

router.get('/', async (_req, res) => {
  try {
    // Other keys hold internal state that members shouldn't see.
    const rows = await db.all(
      `SELECT key, value FROM server_settings WHERE key IN (${ALLOWED_KEYS.map(() => '?').join(',')})`,
      [...ALLOWED_KEYS],
    );
    const map: Record<string, string> = { personalTokensOnly: 'false' };
    for (const r of rows as any[]) map[r.key] = r.value;
    map.clanName = orgName(map.clanName);
    res.json({ ...map, wipe: await getGameWipe() }); // apps look here for a wipe
  } catch (e: unknown) { routeError(res, e); }
});

router.patch('/', requireAdmin, async (req, res) => {
  try {
    for (const key of ALLOWED_KEYS) {
      if (req.body[key] !== undefined) {
        await db.run(
          `INSERT INTO server_settings (key, value, updated_at)
           VALUES (?, ?, datetime('now'))
           ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          [key, String(req.body[key]).trim()],
        );
      }
    }
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
