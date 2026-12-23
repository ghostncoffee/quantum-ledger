import { db } from '../db';

const REMIND_BEFORE_MS = 30 * 60_000;

/** Operations that start before this are due a reminder. */
export const reminderCutoff = () => new Date(Date.now() + REMIND_BEFORE_MS).toISOString();

export async function loadOps(where: string, args: unknown[]) {
  const ops = await db.all(`SELECT * FROM ops WHERE ${where} ORDER BY starts_at`, args);
  return Promise.all(ops.map(async op => ({
    id: op.id as string,
    title: op.title as string,
    description: op.description as string,
    startsAt: op.starts_at as string,
    endsAt: op.ends_at as string,
    cancelled: Boolean(op.cancelled),
    roles: JSON.parse(op.roles) as { name: string; slots: number | null }[],
    channelId: op.channel_id as string | null,
    messageId: op.message_id as string | null,
    eventId: op.event_id as string | null,
    // Linked members go by their member name.
    signups: await db.all(`
      SELECT s.discord_id AS discordId, COALESCE(m.username, s.name) AS name, s.role, s.ship
        FROM op_signups s LEFT JOIN members m ON m.discord_id = s.discord_id AND m.status = 'approved'
       WHERE s.op_id = ? ORDER BY s.signed_up_at, s.rowid`, [op.id]),
  })));
}

/** Queues one reminder for each operation that starts soon. If nobody signed up by then, it gets none. */
async function queueReminders(): Promise<void> {
  const due = 'reminded = 0 AND cancelled = 0 AND channel_id IS NOT NULL AND starts_at > ? AND starts_at <= ?';
  const args = [new Date().toISOString(), reminderCutoff()];
  await db.batch([
    {
      sql: `INSERT INTO discord_posts (category, payload) SELECT 'reminders', json_object('opId', id) FROM ops
             WHERE ${due} AND EXISTS (SELECT 1 FROM op_signups WHERE op_id = ops.id)`,
      args,
    },
    { sql: `UPDATE ops SET reminded = 1 WHERE ${due}`, args },
  ]);
}

/** The reminders waiting to be posted, each in the channel its operation is in. */
export async function collectReminders() {
  await queueReminders();
  const posts = [];
  for (const row of await db.all("SELECT id, json_extract(payload, '$.opId') AS opId FROM discord_posts WHERE category = 'reminders' ORDER BY id")) {
    // It may have been cancelled, have started or have lost its last sign-up while the bot was offline.
    const [op] = await loadOps('id = ? AND cancelled = 0 AND starts_at > ?', [row.opId, new Date().toISOString()]);
    if (op?.channelId && op.signups.length) {
      posts.push({ category: 'reminders' as const, channelId: op.channelId, ids: [row.id as number], items: [op] });
    } else {
      await db.run('DELETE FROM discord_posts WHERE id = ?', [row.id]);
    }
  }
  return posts;
}
