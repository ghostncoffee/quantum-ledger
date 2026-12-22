import { Router } from 'express';
import { db } from '../db';
import { parsePeriod, periodFilter } from '../lib/period';
import { routeError } from '../lib/routeError';

const router = Router();

router.get('/clan', async (req, res) => {
  const period = parsePeriod(req.query.period);
  const { clause, args } = periodFilter('s.occurred_at', period);
  // Sessions past the retention period are deleted, but still count towards "all time".
  const sessions = `(SELECT member_id, session_type, occurred_at, 1 AS n FROM uploaded_sessions
    ${period === 'all_time' ? 'UNION ALL SELECT member_id, session_type, NULL, session_count FROM session_totals' : ''})`;

  try {
    const totals = await db.get(
      `SELECT COALESCE(SUM(s.n), 0) as session_count, COUNT(DISTINCT s.member_id) as active_members
         FROM ${sessions} s
         JOIN members m ON s.member_id = m.id
        WHERE m.status = 'approved' ${clause}`,
      args,
    );

    const byType = await db.all(
      `SELECT s.session_type, SUM(s.n) as count
         FROM ${sessions} s
         JOIN members m ON s.member_id = m.id
        WHERE m.status = 'approved' ${clause}
        GROUP BY s.session_type
        ORDER BY count DESC`,
      args,
    );

    const memberCount = await db.get("SELECT COUNT(*) as count FROM members WHERE status = 'approved'");

    res.json({
      period,
      sessionCount: totals?.session_count ?? 0,
      activeMembers: totals?.active_members ?? 0,
      memberCount: memberCount?.count ?? 0,
      sessionsByType: byType,
    });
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
