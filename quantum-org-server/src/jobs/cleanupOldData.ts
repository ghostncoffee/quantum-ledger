import cron from 'node-cron';
import { db } from '../db';
import { config } from '../config/env';
import { refreshCatalogue } from '../lib/catalogue';
import { dropOldCodes } from '../lib/anonymousFleet';
import { SESSION_AMOUNT } from '../lib/leaderboard';
import { logger } from '../lib/logger';

export async function cleanup(): Promise<void> {
  try {
    // Adds the sessions to each member's totals before deleting them, so "all time"
    // keeps counting them. One cutoff for both, so nothing is missed or counted twice.
    const { cutoff } = await db.get("SELECT datetime('now', ?) AS cutoff", [`-${config.dataRetentionDays} days`]);
    const [, sessionsDeleted] = await db.batch([
      {
        sql: `INSERT INTO session_totals (member_id, session_type, session_count, amount)
              SELECT s.member_id, s.session_type, COUNT(*), COALESCE(SUM(${SESSION_AMOUNT}), 0)
                FROM uploaded_sessions s
               WHERE s.uploaded_at < ?
               GROUP BY s.member_id, s.session_type
              ON CONFLICT (member_id, session_type) DO UPDATE SET
                session_count = session_count + excluded.session_count,
                amount = amount + excluded.amount`,
        args: [cutoff],
      },
      { sql: 'DELETE FROM uploaded_sessions WHERE uploaded_at < ?', args: [cutoff] },
    ]);
    const activity = await db.run(
      `DELETE FROM activity_log WHERE created_at < datetime('now', '-30 days')`,
    );
    const oldGoals = "SELECT id FROM goals WHERE datetime(closed_at) < datetime('now', '-30 days')";
    await db.batch([
      { sql: `DELETE FROM goal_contributions WHERE goal_id IN (${oldGoals})`, args: [] },
      { sql: `DELETE FROM goals WHERE id IN (${oldGoals})`, args: [] },
    ]);
    if (sessionsDeleted > 0 || activity.rowsAffected > 0) {
      logger.info(
        `[cleanup] Removed ${sessionsDeleted} sessions older than ${config.dataRetentionDays} days, ${activity.rowsAffected} activity entries older than 30 days`,
      );
    }
  } catch (err) {
    logger.error('[cleanup] Failed', err);
  }
}

export function startCleanupJob(): void {
  cron.schedule('0 2 * * *', () => {
    cleanup().catch(err => logger.error('[cleanup] Scheduled run failed', err));
  });
  // Every hour, because a server that is off at night would otherwise never get to it. Not right
  // at the start, so that after a long break the apps can show that they still use their code.
  cron.schedule('30 * * * *', () => {
    dropOldCodes().catch(err => logger.error('[cleanup] Could not drop old anonymous codes', err));
  });
  // Downloads the wiki's lists once they are a week old.
  cron.schedule('45 * * * *', refreshCatalogue);
  logger.info('[cleanup] Job scheduled (daily at 02:00)');
}
