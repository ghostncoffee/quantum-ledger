import crypto from 'crypto';
import { db } from '../db';

// Only a hash is stored, so a copy of the database doesn't give away anyone's token.
const hash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/** The approved member this personal token belongs to, or null. */
export const findTokenOwner = (token: string): Promise<{ id: string; username: string; status: string } | null> =>
  db.get(
    `SELECT m.id, m.username, m.status FROM member_tokens t JOIN members m ON m.id = t.member_id
      WHERE t.token_hash = ? AND m.status = 'approved'`,
    [hash(token)],
  );

/** Creates a member's personal token, replacing the one they had. */
export async function issueToken(memberId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  await db.run(
    `INSERT INTO member_tokens (member_id, token_hash) VALUES (?, ?)
     ON CONFLICT (member_id) DO UPDATE SET token_hash = excluded.token_hash, created_at = datetime('now')`,
    [memberId, hash(token)],
  );
  return token;
}

export const revokeToken = (memberId: string) => db.run('DELETE FROM member_tokens WHERE member_id = ?', [memberId]);

export const hasToken = async (memberId: string): Promise<boolean> =>
  (await db.get('SELECT 1 AS yes FROM member_tokens WHERE member_id = ?', [memberId])) !== null;
