import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config/env';
import { db } from '../db';
import { routeError } from '../lib/routeError';
import { logger } from '../lib/logger';
import { hasToken, issueToken, revokeToken } from '../lib/memberTokens';
import { allowNameStatement, deleteMember } from '../lib/deleteMember';
import { anonymousFleetShips, isFleetAnonymous } from '../lib/anonymousFleet';
import { lookUpShips, shipCargo, shipType } from '../lib/catalogue';
import { requireAdmin } from '../middleware/auth';

const router = Router();

/** The bot and the dashboard expect 0 when the cargo isn't known. */
const details = (ship: { name: string; type: string; scu_capacity: number }) =>
  ({ type: shipType(ship), scu_capacity: shipCargo(ship) ?? 0 });

const newMemberSchema = z.object({ username: z.string().trim().min(1).max(64) });

// GET /api/members
//   ?status=approved (default) — only approved members (used by ledger proxy)
//   ?status=pending             — only pending (admin)
//   ?status=all                 — all members (admin, used by the dashboard)
router.get('/', async (req, res) => {
  const limit  = Math.min(Number(req.query.limit ?? 200), 500);
  const offset = Math.max(Number(req.query.offset ?? 0), 0);
  const status = String(req.query.status ?? 'approved');

  if ((status === 'pending' || status === 'all') && !res.locals.isAdmin) {
    res.status(403).json({ error: 'Only an admin can see members who aren\'t approved' });
    return;
  }

  const params: unknown[] = [];
  let statusFilter = '';
  if (status !== 'all') {
    statusFilter = 'AND m.status = ?';
    params.push(status === 'pending' ? 'pending' : 'approved');
  }
  params.push(limit, offset);

  try {
    const rows = await db.all(
      `SELECT m.id, m.username, m.status, m.first_seen, m.last_seen,
              m.discord_id IS NOT NULL AS has_discord,
              EXISTS (SELECT 1 FROM member_tokens t WHERE t.member_id = m.id) AS has_token,
              (SELECT COUNT(*) FROM uploaded_sessions s WHERE s.member_id = m.id)
                + COALESCE((SELECT SUM(t.session_count) FROM session_totals t WHERE t.member_id = m.id), 0) AS session_count,
              (SELECT COUNT(*) FROM member_ships sh WHERE sh.member_id = m.id) AS ship_count
         FROM members m
        WHERE 1=1 ${statusFilter}
        ORDER BY m.last_seen DESC
        LIMIT ? OFFSET ?`,
      params,
    );
    res.json(rows);
  } catch (e: unknown) { routeError(res, e); }
});

// GET /api/members/ships — clan fleet aggregated by ship name, with who owns each (must be before /:username).
// Nobody is listed as an owner while the fleet is anonymous.
router.get('/ships', async (_req, res) => {
  try {
    if (await isFleetAnonymous()) {
      const ships = await anonymousFleetShips();
      await lookUpShips(ships.map(ship => ship.name));
      res.json(ships.map(ship => ({ ...ship, ...details(ship), owners: [] })));
      return;
    }
    const rows = await db.all(`
      SELECT sh.name, sh.type, m.username,
             COALESCE(MAX(sh.scu_capacity), 0) AS scu_capacity,
             COUNT(*) AS count
      FROM member_ships sh
      JOIN members m ON sh.member_id = m.id
      WHERE m.status = 'approved'
      GROUP BY sh.name, m.id
      ORDER BY count DESC, m.username
    `);
    const ships = new Map<string, any>();
    for (const { name, type, username, scu_capacity, count } of rows) {
      const ship = ships.get(name) ?? { name, type, scu_capacity: 0, count: 0, owners: [] };
      if (ship.type === 'other') ship.type = type; // someone else may have picked one
      ship.scu_capacity = Math.max(ship.scu_capacity, scu_capacity);
      ship.count += count;
      ship.owners.push({ username, count });
      ships.set(name, ship);
    }
    await lookUpShips([...ships.keys()]);
    res.json([...ships.values()].map(ship => ({ ...ship, ...details(ship) })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)));
  } catch (e: unknown) { routeError(res, e); }
});

// POST /api/members — { username }. Adds an approved member and creates their personal token. Without
// the shared token, someone new can't upload anything, so they never show up as waiting for approval.
router.post('/', requireAdmin, async (req, res) => {
  const parsed = newMemberSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: 'Enter a name of at most 64 characters' }); return; }
  const { username } = parsed.data;
  try {
    const existing = await db.get('SELECT username, status FROM members WHERE username = ? COLLATE NOCASE', [username]);
    if (existing) {
      const next: Record<string, string> = {
        approved: 'is already a member. Create a token for them in the list.',
        pending: 'is waiting for approval. Approve them first, then create a token for them in the list.',
        rejected: 'was removed. Restore them first, then create a token for them in the list.',
      };
      res.status(409).json({ error: `${existing.username} ${next[existing.status]}` });
      return;
    }
    const id = crypto.randomUUID();
    await db.batch([
      { sql: "INSERT INTO members (id, username, status) VALUES (?, ?, 'approved')", args: [id, username] },
      allowNameStatement(username), // if they were deleted before, this lets them back in
    ]);
    const token = await issueToken(id);
    logger.info(`Member ${username} added, with a personal token`);
    res.status(201).json({ username, token, replaced: false, serverId: config.serverId });
  } catch (e: unknown) { routeError(res, e); }
});

// PATCH /api/members/:id/status — approve, reject, or reset to pending
router.patch('/:id/status', requireAdmin, async (req, res) => {
  const { status } = req.body;
  if (!['approved', 'rejected', 'pending'].includes(status)) {
    res.status(400).json({ error: 'status must be approved, rejected, or pending' });
    return;
  }
  try {
    const member = await db.get('SELECT username FROM members WHERE id = ?', [req.params.id]) as any;
    if (!member) { res.status(404).json({ error: 'Member not found' }); return; }
    await db.run('UPDATE members SET status = ? WHERE id = ?', [status, req.params.id]);
    if (status !== 'approved') await revokeToken(req.params.id);
    logger.info(`Member ${member.username} status → ${status}`);
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

// DELETE /api/members/:id — deletes everything stored about them, for good
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    if (!await deleteMember(req.params.id)) { res.status(404).json({ error: 'Member not found' }); return; }
    logger.info("A member's data was deleted"); // without the name, because logs are kept
    res.json({ ok: true });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /api/members/:id/token — creates the member's personal token, replacing any earlier one.
// It is only shown here, because the server keeps just a hash.
router.post('/:id/token', requireAdmin, async (req, res) => {
  try {
    const member = await db.get("SELECT username FROM members WHERE id = ? AND status = 'approved'", [req.params.id]);
    if (!member) { res.status(404).json({ error: 'No approved member with that id' }); return; }
    const replaced = await hasToken(req.params.id);
    const token = await issueToken(req.params.id);
    logger.info(`Personal token ${replaced ? 'replaced' : 'created'} for ${member.username}`);
    res.json({ username: member.username, token, replaced, serverId: config.serverId });
  } catch (e: unknown) { routeError(res, e); }
});

router.get('/:username', async (req, res) => {
  try {
    const member = await db.get(
      'SELECT id, username, status, first_seen, last_seen, metadata FROM members WHERE username = ?',
      [req.params.username],
    );
    if (!member || (member.status !== 'approved' && !res.locals.isAdmin)) {
      res.status(404).json({ error: 'Member not found' });
      return;
    }

    const [sessionCounts, recentActivity, ships] = await Promise.all([
      db.all(
        `SELECT session_type, COUNT(*) AS count
           FROM uploaded_sessions WHERE member_id = ?
          GROUP BY session_type ORDER BY count DESC`,
        [member.id],
      ),
      db.all(
        `SELECT activity_type, description, amount, occurred_at
           FROM activity_log WHERE member_id = ?
          ORDER BY occurred_at DESC LIMIT 10`,
        [member.id],
      ),
      db.all(
        'SELECT name, nickname, type, scu_capacity FROM member_ships WHERE member_id = ? ORDER BY name',
        [member.id],
      ),
    ]);

    await lookUpShips(ships.map(ship => ship.name));
    res.json({
      ...member, sessionCounts, recentActivity,
      ships: ships.map(ship => ({ ...ship, type: shipType(ship), scu_capacity: shipCargo(ship) })),
    });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
