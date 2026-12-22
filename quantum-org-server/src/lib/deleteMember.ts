import crypto from 'crypto';
import { db, deleteBackup } from '../db';
import { aggregate } from '../jobs/aggregateStats';
import { logger } from './logger';

// A deleted member's app may still be syncing, and would bring everything back. So their
// name stays blocked until an officer lets them in again. Only a hash of it is kept.
const hashName = (username: string) => crypto.createHash('sha256').update(username.trim().toLowerCase()).digest('hex');

export const isDeletedName = async (username: string): Promise<boolean> =>
  (await db.get('SELECT 1 AS yes FROM deleted_names WHERE name_hash = ?', [hashName(username)])) !== null;

export const countDeletedNames = async (): Promise<number> =>
  (await db.get('SELECT COUNT(*) AS count FROM deleted_names')).count;

export const allowNameStatement = (username: string) =>
  ({ sql: 'DELETE FROM deleted_names WHERE name_hash = ?', args: [hashName(username)] });

/** Lets a deleted member's name upload again. Returns false if it wasn't blocked. */
export async function allowName(username: string): Promise<boolean> {
  const { sql, args } = allowNameStatement(username);
  return (await db.run(sql, args)).rowsAffected > 0;
}

/** Deletes everything stored about a member. Returns false if there is no such member. */
export async function deleteMember(id: string): Promise<boolean> {
  const member = await db.get('SELECT username, discord_id FROM members WHERE id = ?', [id]);
  if (!member) return false;
  const { username, discord_id: discordId } = member;
  deleteBackup(); // first, so that if this fails the officer sees it and can try again

  const summaryNamesThem = `category = 'summary' AND EXISTS (
    SELECT 1 FROM json_each(payload, '$.leaders') WHERE json_extract(value, '$.username') = ?)`;
  await db.batch([
    { sql: "INSERT OR IGNORE INTO deleted_names (name_hash) VALUES (?)", args: [hashName(username)] },
    // A waiting weekly summary that names them is made again without them.
    {
      sql: `DELETE FROM server_settings WHERE key = 'discordSummaryFor'
             AND EXISTS (SELECT 1 FROM discord_posts WHERE ${summaryNamesThem})`,
      args: [username],
    },
    {
      sql: `DELETE FROM discord_posts WHERE json_extract(payload, '$.username') = ? COLLATE NOCASE OR (${summaryNamesThem})`,
      args: [username, username],
    },
    { sql: 'DELETE FROM link_requests WHERE username = ? COLLATE NOCASE OR discord_id = ?', args: [username, discordId] },
    { sql: 'DELETE FROM op_signups WHERE discord_id = ?', args: [discordId] },
    ...['uploaded_sessions', 'activity_log', 'session_totals', 'member_ships', 'member_blueprints', 'member_tokens']
      .map(table => ({ sql: `DELETE FROM ${table} WHERE member_id = ?`, args: [id] })),
    { sql: 'DELETE FROM members WHERE id = ?', args: [id] },
    { sql: 'DELETE FROM clan_stats', args: [] }, // names the most active members
  ]);

  // SQLite leaves deleted rows readable in the file until it is rewritten.
  await db.run('VACUUM').catch(err => logger.warn("Deleted a member's data, but could not clean up the database file", err));
  await aggregate();
  return true;
}
