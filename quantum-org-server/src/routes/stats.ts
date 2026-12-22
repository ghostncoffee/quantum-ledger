import { Router } from 'express';
import { db } from '../db';
import { getClanStats } from '../lib/clanStats';
import { parsePeriod } from '../lib/period';
import { routeError } from '../lib/routeError';

const router = Router();

router.get('/clan', async (req, res) => {
  try {
    res.json(await getClanStats(parsePeriod(req.query.period)));
  } catch (e: unknown) { routeError(res, e); }
});

router.get('/member/:username', async (req, res) => {
  try {
    const member = await db.get(
      "SELECT id, username, first_seen, last_seen FROM members WHERE username = ? AND status = 'approved'",
      [req.params.username],
    );
    if (!member) { res.status(404).json({ error: 'Member not found' }); return; }

    const [sessionsByType, activityByType, recentActivity] = await Promise.all([
      db.all(
        `SELECT session_type, COUNT(*) AS count
           FROM uploaded_sessions WHERE member_id = ?
          GROUP BY session_type ORDER BY count DESC`,
        [member.id],
      ),
      db.all(
        `SELECT activity_type, COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total_amount
           FROM activity_log WHERE member_id = ?
          GROUP BY activity_type ORDER BY count DESC`,
        [member.id],
      ),
      db.all(
        `SELECT activity_type, description, amount, occurred_at
           FROM activity_log WHERE member_id = ?
          ORDER BY occurred_at DESC LIMIT 20`,
        [member.id],
      ),
    ]);

    res.json({ ...member, sessionsByType, activityByType, recentActivity });
  } catch (e: unknown) { routeError(res, e); }
});

router.get('/activity/recent', async (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 50), 200);

  try {
    const rows = await db.all(
      `SELECT a.activity_type, a.description, a.amount, a.occurred_at, m.username
         FROM activity_log a
         JOIN members m ON m.id = a.member_id
        WHERE m.status = 'approved'
        ORDER BY a.occurred_at DESC
        LIMIT ?`,
      [limit]
    );
    res.json(rows);
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
