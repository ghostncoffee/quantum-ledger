import crypto from 'crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { db } from '../db';
import { routeError } from '../lib/routeError';
import { logger } from '../lib/logger';
import { noteApp } from '../lib/appVersions';
import { queuePost } from '../lib/discordPosts';
import { MAX_AMOUNT } from '../lib/leaderboard';
import { goalStatements } from '../lib/goals';
import { getGameWipe, isWiped, toIso } from '../lib/gameWipe';
import { isDeletedName } from '../lib/deleteMember';
import { hasToken } from '../lib/memberTokens';
import { correctCargo } from '../lib/cargo';
import { ifCollected } from '../lib/sharing';
import { isFleetCode, looksLikeFleetCode, saveCodeShips, saveMemberShips } from '../lib/anonymousFleet';

const blueprintsSchema = z.object({
  username: z.string().trim().min(1).max(64),
  blueprints: z.array(z.object({
    product_name: z.string().trim().min(1).max(256),
    mission_trigger: z.string().nullable().optional(),
    discovered_at: z.string().nullable().optional(),
  })).max(2000),
});

const hangarSchema = z.object({
  username: z.string().trim().min(1).max(64),
  ships: z.array(z.object({
    name: z.string().trim().min(1).max(128),
    nickname: z.string().trim().max(128).nullable().optional(),
    type: z.string().trim().min(1).max(64),
    scu_capacity: z.number().nullable().optional(),
  })).max(500),
  stop: z.boolean().default(false), // with a code: forget it
  cargo_checked: z.boolean().default(false), // sent by apps from 2.1.1 on, which don't make amounts up
});

const router = Router();

/**
 * Finds the member an upload is for and marks them as seen. New names start out pending
 * approval. A personal token always uploads as its owner, and nobody else can use that
 * owner's name. Returns null after refusing the request.
 */
async function touchMember(username: string, res: Response): Promise<{ id: string; username: string; status: string } | null> {
  if (looksLikeFleetCode(username)) {
    res.status(400).json({ error: 'Names that start with anonymous# are reserved for anonymous ships' });
    return null;
  }
  const member = res.locals.member
    ?? await db.get('SELECT id, username, status FROM members WHERE username = ?', [username]);
  if (member) {
    if (!res.locals.member && !res.locals.isAdmin && await hasToken(member.id)) {
      res.status(403).json({ error: `${username} has a personal token, so the shared one can't upload as them` });
      return null;
    }
    await db.run("UPDATE members SET last_seen = datetime('now') WHERE id = ?", [member.id]);
    if (!res.locals.isAdmin) noteApp(member.id, res.req);
    return member;
  }
  if (await isDeletedName(username)) {
    res.status(403).json({ error: "This member's data was deleted. An officer has to let them back in first." });
    return null;
  }
  const id = crypto.randomUUID();
  await db.run("INSERT INTO members (id, username, status) VALUES (?, ?, 'pending')", [id, username]);
  logger.info(`New member pending approval: ${username}`);
  await queuePost('approvals', { kind: 'member', id, username, discordName: null });
  return { id, username, status: 'pending' };
}

/** For an area that the org turned off. It counts as accepted, or apps before 2.3 would keep sending it. */
const NOT_COLLECTED = { ok: true, collected: false };

const DAY_MS = 24 * 3_600_000;

const uploadSchema = z.object({
  username: z.string().trim().min(1).max(64),
  session_type: z.string().trim().min(1).max(64),
  occurred_at: z.string().refine(v => !Number.isNaN(Date.parse(toIso(v))), 'Not a date')
    // A clock that is far ahead would keep the session on top of the activity feed.
    .transform(v => (Date.parse(toIso(v)) > Date.now() + DAY_MS ? new Date().toISOString() : v)),
  data: z.record(z.unknown()),
});

function dedupeHash(sessionType: string, occurredAt: string, data: unknown): string {
  const canonical = JSON.stringify({ session_type: sessionType, occurred_at: occurredAt, data });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function extractAmount(sessionType: string, data: Record<string, unknown>): number | null {
  switch (sessionType) {
    case 'hauling':
    case 'contract': {
      const payout = Number(data.agreed_payout ?? 0) + Number(data.bonus_payout ?? 0);
      return payout > 0 && payout <= MAX_AMOUNT ? payout : null;
    }
    case 'mining':
      return typeof data.total_value_estimate === 'number' && data.total_value_estimate <= MAX_AMOUNT ? data.total_value_estimate : null;
    default:
      return null;
  }
}

function buildDescription(sessionType: string, username: string, data: Record<string, unknown>): string {
  switch (sessionType) {
    case 'mining':
      return data.committed_location
        ? `${username} committed mining bag at ${data.committed_location}`
        : `${username} committed a mining bag`;
    case 'hauling':
      return data.dropoff_location
        ? `${username} delivered haul to ${data.dropoff_location}`
        : `${username} delivered a haul`;
    case 'contract':
      return `${username} completed a ${data.type ?? 'contract'}`;
    case 'salvage':
      return data.location
        ? `${username} committed salvage at ${data.location}`
        : `${username} committed salvage`;
    case 'refining':
      return `${username} completed refining at ${data.station ?? 'a station'}`;
    default:
      return `${username} logged a ${sessionType} session`;
  }
}

router.post('/session', async (req, res) => {
  const parsed = uploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    return;
  }
  const { session_type, occurred_at, data } = parsed.data;

  try {
    const member = await touchMember(parsed.data.username, res);
    if (!member) return;
    const { username } = member;

    const sessionId = crypto.randomUUID();
    const hash = dedupeHash(session_type, occurred_at, data);
    const isNew = await ifCollected('activity', async () => {
      const [inserted] = await db.batch([
        {
          sql: `INSERT INTO uploaded_sessions (id, member_id, session_type, session_data, occurred_at, dedupe_hash)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT (member_id, dedupe_hash) DO NOTHING`,
          args: [sessionId, member.id, session_type, JSON.stringify(data), occurred_at, hash],
        },
        ...await goalStatements(member.id, session_type, occurred_at, data, hash),
      ]);
      if (inserted === 0) return false;
      await db.run(
        `INSERT INTO activity_log (id, member_id, activity_type, description, amount, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [crypto.randomUUID(), member.id, session_type, buildDescription(session_type, username, data), extractAmount(session_type, data), occurred_at],
      );
      return true;
    });
    if (isNew === undefined) { res.status(200).json(NOT_COLLECTED); return; }

    if (!isNew) {
      const existing = await db.get(
        'SELECT id FROM uploaded_sessions WHERE member_id = ? AND dedupe_hash = ?',
        [member.id, hash]
      );
      res.status(200).json({ ok: true, duplicate: true, sessionId: existing?.id ?? null });
      return;
    }

    res.status(201).json({ ok: true, duplicate: false, sessionId });
  } catch (e: unknown) { routeError(res, e); }
});

// The first sync sends everything a member ever unlocked, which isn't news.
function isRecent(discoveredAt: string | null | undefined): boolean {
  if (!discoveredAt) return false;
  return Date.now() - Date.parse(toIso(discoveredAt)) < 24 * 3_600_000;
}

// POST /blueprints — merge a member's discovered blueprints into the clan index
router.post('/blueprints', async (req, res) => {
  const parsed = blueprintsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    return;
  }
  const { blueprints } = parsed.data;

  try {
    const member = await touchMember(parsed.data.username, res);
    if (!member) return;
    const { username } = member;

    const inserted = await ifCollected('blueprints', async () => {
      const wipe = await getGameWipe();
      const current = blueprints.filter(bp => !isWiped(bp.discovered_at, wipe));
      const added = await db.batch(current.map(bp => ({
        sql: `INSERT INTO member_blueprints (member_id, product_name, mission_trigger, discovered_at)
              VALUES (?, ?, ?, ?)
              ON CONFLICT (member_id, product_name) DO NOTHING`,
        args: [member.id, bp.product_name, bp.mission_trigger ?? null, bp.discovered_at ?? null],
      })));
      const fresh = current.filter((_bp, i) => added[i] > 0);
      // Apps send everything again after a wipe is undone, and that isn't news either.
      const logged = await db.batch(fresh.map(bp => {
        const description = `${username} discovered blueprint: ${bp.product_name}`;
        const occurredAt = bp.discovered_at ?? new Date().toISOString();
        return {
          sql: `INSERT INTO activity_log (id, member_id, activity_type, description, occurred_at)
                SELECT ?, ?, 'blueprint', ?, ?
                 WHERE NOT EXISTS (SELECT 1 FROM activity_log WHERE member_id = ? AND description = ? AND occurred_at = ?)`,
          args: [crypto.randomUUID(), member.id, description, occurredAt, member.id, description, occurredAt],
        };
      }));
      const justUnlocked = fresh.filter((bp, i) => logged[i] > 0 && isRecent(bp.discovered_at)).map(bp => bp.product_name);

      if (justUnlocked.length && member.status === 'approved') {
        await queuePost('blueprints', { username, blueprints: justUnlocked });
      }
      return fresh.length;
    });
    if (inserted === undefined) { res.status(200).json(NOT_COLLECTED); return; }

    logger.info(`Blueprints synced for ${username}: ${inserted} new / ${blueprints.length} total`);
    res.status(200).json({ ok: true, inserted, total: blueprints.length });
  } catch (e: unknown) { routeError(res, e); }
});

// POST /hangar — replace a member's ship list wholesale. The username can also be a
// code, see lib/anonymousFleet.ts. The server can't tell whose it is, so an app only sends one
// after an upload under its own name was answered with `approved`.
router.post('/hangar', async (req, res) => {
  const parsed = hangarSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    return;
  }
  const { stop, cargo_checked } = parsed.data;
  const ships = cargo_checked ? parsed.data.ships : parsed.data.ships.map(correctCargo);

  try {
    // Nothing here may point to the member: not the token's owner, last_seen, or the log.
    if (isFleetCode(parsed.data.username)) {
      const { username: code } = parsed.data;
      const saved = await ifCollected('ships', async () => { await saveCodeShips(code, stop ? null : ships); return true; });
      if (!saved) await saveCodeShips(code, stop ? null : []); // still remembers that a member wants to be anonymous
      res.status(200).json(saved ? { ok: true, count: ships.length } : NOT_COLLECTED);
      return;
    }

    const member = await touchMember(parsed.data.username, res);
    if (!member) return;
    const saved = await ifCollected('ships', async () => { await saveMemberShips(member.id, ships); return true; });
    // Not logged by name: an app that uses a code sends an empty list first, so it would show whose code follows.
    res.status(200).json({ ...(saved ? { ok: true, count: ships.length } : NOT_COLLECTED), approved: member.status === 'approved' });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
