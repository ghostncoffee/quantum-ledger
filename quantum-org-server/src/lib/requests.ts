import crypto from 'crypto';
import { db } from '../db';
import { allowNameStatement } from './deleteMember';
import { queuePost } from './discordPosts';

// What officers decide on: new names that uploaded something, and Discord users who
// say a name is theirs. Nobody can prove a name, so linking one always needs an officer.
export interface MemberRequest {
  kind: 'member' | 'link';
  id: string; // the member's id, or the Discord user's id
  username: string;
  discordName: string | null;
  createdAt: string;
}

export const listRequests = (): Promise<MemberRequest[]> => db.all(`
  SELECT 'member' AS kind, id, username, NULL AS discordName, first_seen AS createdAt
    FROM members WHERE status = 'pending'
  UNION ALL
  SELECT 'link', discord_id, username, discord_name, created_at FROM link_requests
  ORDER BY createdAt
`);

export async function requestLink(discordId: string, discordName: string, name: string) {
  const linked = await db.get("SELECT username FROM members WHERE discord_id = ? AND status = 'approved'", [discordId]);
  if (linked) return { result: 'already_linked', username: linked.username as string };

  const member = await db.get('SELECT username, status, discord_id FROM members WHERE username = ? COLLATE NOCASE', [name]);
  if (member?.status === 'rejected') return { result: 'rejected', username: member.username as string };
  if (member?.discord_id && member.discord_id !== discordId) return { result: 'taken', username: member.username as string };

  const username: string = member?.username ?? name;
  const same = await db.get('SELECT 1 AS yes FROM link_requests WHERE discord_id = ? AND username = ?', [discordId, username]);
  if (!same) {
    await db.run(
      `INSERT INTO link_requests (discord_id, discord_name, username) VALUES (?, ?, ?)
       ON CONFLICT (discord_id) DO UPDATE SET discord_name = excluded.discord_name, username = excluded.username`,
      [discordId, discordName, username],
    );
    await queuePost('approvals', { kind: 'link', id: discordId, username, discordName });
  }
  return { result: 'requested', username };
}

/** Approves or rejects a request. Returns null if someone already dealt with it. */
export async function decideRequest(kind: string, id: string, approve: boolean): Promise<{ username: string } | null> {
  if (kind === 'member') {
    const member = await db.get('SELECT username FROM members WHERE id = ?', [id]);
    const { rowsAffected } = await db.run(
      "UPDATE members SET status = ? WHERE id = ? AND status = 'pending'",
      [approve ? 'approved' : 'rejected', id],
    );
    return rowsAffected ? member : null;
  }

  const request = await db.get('SELECT username FROM link_requests WHERE discord_id = ?', [id]);
  if (!request) return null;
  if (!approve) {
    await db.run('DELETE FROM link_requests WHERE discord_id = ?', [id]);
    return request;
  }
  await db.batch([
    { sql: 'UPDATE members SET discord_id = NULL WHERE discord_id = ?', args: [id] },
    {
      sql: `INSERT INTO members (id, username, status, discord_id) VALUES (?, ?, 'approved', ?)
            ON CONFLICT (username) DO UPDATE SET status = 'approved', discord_id = excluded.discord_id`,
      args: [crypto.randomUUID(), request.username, id],
    },
    allowNameStatement(request.username), // if they were deleted before, this lets them back in
    // Anyone else who asked for the same name has lost it.
    { sql: 'DELETE FROM link_requests WHERE discord_id = ? OR username = ?', args: [id, request.username] },
  ]);
  return request;
}
