import { Router } from 'express';
import { deleteMember } from '../lib/deleteMember';
import { logger } from '../lib/logger';
import { routeError } from '../lib/routeError';

// For a member's own app. Everything here is about the owner of the personal token, never about a
// name in the request: with the shared token anyone could send someone else's.
const router = Router();

// GET /api/membership — whose token this is. `username` is null for the shared and the admin token.
router.get('/', (_req, res) => {
  res.json({ username: res.locals.member?.username ?? null });
});

// DELETE /api/membership — leaves the org: deletes everything stored about the token's owner, for good.
// Their app first takes back any ships it sent under a code, because only the app knows that those are theirs.
router.delete('/', async (_req, res) => {
  const { member } = res.locals;
  if (!member) {
    res.status(403).json({ error: 'Only a personal token shows who is asking. Ask an officer to delete your data.' });
    return;
  }
  try {
    await deleteMember(member.id); // false means that it is already gone, which is what they asked for
    logger.info('A member left, and their data was deleted'); // without the name, because logs are kept
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
