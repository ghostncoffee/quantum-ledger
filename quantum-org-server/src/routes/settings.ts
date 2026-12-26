import { Router } from 'express';
import { db } from '../db';
import { countAnonymousMembers, isFleetAnonymous, updateFleet } from '../lib/anonymousFleet';
import { getGameWipe } from '../lib/gameWipe';
import { orgName } from '../lib/orgName';
import { routeError } from '../lib/routeError';
import { AREAS, getSharing, setSharing, SHARING_KEYS, type Sharing } from '../lib/sharing';
import { requireAdmin } from '../middleware/auth';

const router = Router();

const ALLOWED_KEYS = ['clanName', 'personalTokensOnly', 'anonymousFleet'] as const;

router.get('/', async (_req, res) => {
  try {
    // Other keys hold internal state that members shouldn't see.
    const rows = await db.all(
      `SELECT key, value FROM server_settings WHERE key IN (${ALLOWED_KEYS.map(() => '?').join(',')})`,
      [...ALLOWED_KEYS],
    );
    const map: Record<string, string> = { personalTokensOnly: 'false', anonymousFleet: 'false' };
    for (const r of rows as any[]) map[r.key] = r.value;
    map.clanName = orgName(map.clanName);
    const sharing = await getSharing();
    for (const area of AREAS) map[SHARING_KEYS[area]] = String(sharing[area]); // apps look here for what they may send
    res.json({
      ...map,
      wipe: await getGameWipe(), // apps look here for a wipe
      fleetIsAnonymous: await isFleetAnonymous(),
      ...(res.locals.isAdmin && { anonymousFleetMembers: await countAnonymousMembers() }),
    });
  } catch (e: unknown) { routeError(res, e); }
});

router.patch('/', requireAdmin, async (req, res) => {
  const sharing: Partial<Sharing> = {};
  for (const area of AREAS) {
    const value = req.body[SHARING_KEYS[area]];
    if (value === undefined) continue;
    // Turning one off deletes data, so nothing else may be taken for that.
    if (typeof value !== 'boolean') { res.status(400).json({ error: `${SHARING_KEYS[area]} must be true or false` }); return; }
    sharing[area] = value;
  }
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
    if (Object.keys(sharing).length) await setSharing(sharing);
    await updateFleet();
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
