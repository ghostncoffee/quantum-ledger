import { db } from '../db';
import { periodFilter, type Period } from './period';

export async function getClanStats(period: Period) {
  const { clause, args } = periodFilter('s.occurred_at', period);
  // Sessions past the retention period are deleted, but still count towards "all time".
  const sessions = `(SELECT member_id, session_type, occurred_at, 1 AS n FROM uploaded_sessions
    ${period === 'all_time' ? 'UNION ALL SELECT member_id, session_type, NULL, session_count FROM session_totals' : ''})`;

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

  return {
    period,
    sessionCount: totals?.session_count ?? 0,
    activeMembers: totals?.active_members ?? 0,
    memberCount: memberCount?.count ?? 0,
    sessionsByType: byType,
  };
}
