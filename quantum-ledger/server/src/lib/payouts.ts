import { db } from '../db';

// Star Citizen only sometimes logs "Awarded 28375 aUEC", and never says for which
// mission. Without that line, the balance from telemetry shows the same money. Either
// is matched to a mission by time, and only when nothing else could explain it.
//
// A matched payout becomes an ordinary income entry in Accounting, so totals and the
// run balance check already count it. A mission linked to a run adds that same entry to the
// run's revenue, so it is never counted twice. Nothing here is sent to the org server.

/** The game logs the award within 0.2 seconds of the mission's end. */
const LOG_WINDOW = { before: 500, after: 2_000 };
/** The balance follows within seconds, and is read twice a second. */
const BALANCE_WINDOW = { before: 2_000, after: 6_000 };
/** Wait this long, so that another mission or payout close by has been read as well. */
const MATURE_MS = 10_000;
/** Balance changes older than this stay in Accounting's list of recent changes. */
const BALANCE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Money logged by hand this close to a mission's end can be the same money. */
const SAME_MONEY_MS = 24 * 60 * 60 * 1000;

const iso = (ms: number) => new Date(ms).toISOString();
// Times are stored both as ISO and in SQLite's own format, which is UTC without saying so.
const parseTime = (t: string) => Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(t) ? `${t.replace(' ', 'T')}Z` : t);

/** The player's own calendar day, as entries added by hand have. */
function localDay(ms: number): string {
  const d = new Date(ms);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

export async function savePayout(gameId: number, ts: number, noticeId: number, amount: number): Promise<void> {
  await db.run(
    'INSERT OR IGNORE INTO log_payouts (game_id, occurred_at, notice_id, amount) VALUES (?, ?, ?, ?)',
    [gameId, iso(ts * 1000), noticeId, amount],
  );
  requestPayoutMatch();
}

// ─── Money logged by hand ────────────────────────────────────────────────────

interface HandLogged {
  where: string;
  runId: number | null;
  at: number;
  amounts: number[];
  /** When its run took place, for contracts and hauls. */
  run: { start: number; end: number } | null;
}

async function loadHandLogged(gameId: number): Promise<HandLogged[]> {
  const jobs = await db.all(
    `SELECT c.agreed_payout, c.bonus_payout, CASE WHEN c.is_shared = 1 THEN c.shared_player_count END AS players,
            c.completed_at, r.id AS run_id, r.title, r.started_at, r.ended_at, r.created_at
     FROM contracts c JOIN runs r ON c.run_id = r.id
     WHERE r.game_id = ? AND c.status IN ('active', 'complete')
     UNION ALL
     SELECT h.agreed_payout, h.bonus_payout, NULL,
            h.completed_at, r.id, r.title, r.started_at, r.ended_at, r.created_at
     FROM hauling_jobs h JOIN runs r ON h.run_id = r.id
     WHERE r.game_id = ? AND h.status NOT IN ('cancelled', 'failed')`,
    [gameId, gameId],
  );
  const entries = await db.all(
    `SELECT amount, date FROM ledger_entries
     WHERE game_id = ? AND type = 'income'
       AND id NOT IN (SELECT ledger_entry_id FROM missions WHERE ledger_entry_id IS NOT NULL)
       AND id NOT IN (SELECT ledger_entry_id FROM log_payouts WHERE ledger_entry_id IS NOT NULL)`,
    [gameId],
  );
  return [
    ...jobs.map((j): HandLogged => {
      const total = j.agreed_payout + (j.bonus_payout || 0);
      const start = parseTime(j.started_at ?? j.created_at);
      return {
        where: j.title || `Run #${j.run_id}`,
        runId: j.run_id,
        at: j.completed_at ? parseTime(j.completed_at) : start,
        amounts: [j.agreed_payout, total, ...(j.players > 0 ? [total / j.players] : [])],
        run: { start, end: j.ended_at ? parseTime(j.ended_at) : Date.now() },
      };
    }),
    // An entry only has a day, so take its middle.
    ...entries.map((e): HandLogged => ({
      where: 'Accounting', runId: null, at: Date.parse(`${e.date}T12:00:00`), amounts: [e.amount], run: null,
    })),
  ];
}

/** What was logged by hand that is probably this same payout. */
function sameAmount(logged: HandLogged[], endedAt: number, amount: number): HandLogged | undefined {
  return logged.find(l =>
    // Half a day more for entries, whose time of day isn't known
    Math.abs(l.at - endedAt) <= SAME_MONEY_MS * (l.run ? 1 : 1.5) && l.amounts.some(a => Math.abs(a - amount) < 1));
}

/** The same, or anything logged in a run that was going on when the mission ended: it can be that mission. */
function couldBeSame(logged: HandLogged[], endedAt: number, amount: number): HandLogged | undefined {
  return sameAmount(logged, endedAt, amount) ?? logged.find(l =>
    l.run && l.run.start <= endedAt && endedAt <= l.run.end && Math.abs(l.at - endedAt) <= SAME_MONEY_MS);
}

// ─── Income entries ──────────────────────────────────────────────────────────

async function addEntry(gameId: number, runId: number | null, amount: number, description: string, at: number): Promise<number> {
  const { lastInsertRowid } = await db.run(
    "INSERT INTO ledger_entries (game_id, run_id, type, category, amount, description, date) VALUES (?, ?, 'income', 'contract', ?, ?, ?)",
    [gameId, runId, amount, description, localDay(at)],
  );
  return lastInsertRowid;
}

const isCounted = async (entryId: number | null) =>
  entryId != null && await db.get('SELECT id FROM ledger_entries WHERE id = ?', [entryId]) != null;

/** Adds a mission's payout to income. Returns false if there is none, or it is there already. */
export async function addMissionIncome(missionId: number): Promise<boolean> {
  const m = await db.get('SELECT * FROM missions WHERE id = ?', [missionId]);
  if (m?.payout == null || await isCounted(m.ledger_entry_id)) return false;
  const entryId = await addEntry(m.game_id, m.run_id, m.payout, m.title || m.debug_name || 'Mission', Date.parse(m.ended_at));
  await db.run('UPDATE missions SET ledger_entry_id = ? WHERE id = ?', [entryId, m.id]);
  // The run's balance check looks up what a change was recorded as.
  await db.run('UPDATE balance_changes SET ledger_entry_id = ? WHERE id = ?', [entryId, m.balance_change_id]);
  return true;
}

export async function removeMissionIncome(missionId: number): Promise<void> {
  await db.run('DELETE FROM ledger_entries WHERE id = (SELECT ledger_entry_id FROM missions WHERE id = ?)', [missionId]);
}

// ─── Runs ────────────────────────────────────────────────────────────────────

/** SQL for what a run earned from linked missions: only the payouts that are in the totals. */
export const MISSION_INCOME = (runId: string) => `COALESCE((
  SELECT SUM(le.amount) FROM missions m JOIN ledger_entries le ON le.id = m.ledger_entry_id
  WHERE m.run_id = ${runId} AND le.type = 'income'), 0)`;

/** Links a mission to a run, or to none. The totals don't change. Returns false if either is missing. */
export async function linkMission(missionId: number, runId: number | null): Promise<boolean> {
  const mission = await db.get('SELECT game_id FROM missions WHERE id = ?', [missionId]);
  if (!mission) return false;
  if (runId != null && !await db.get('SELECT id FROM runs WHERE id = ? AND game_id = ?', [runId, mission.game_id])) return false;
  await db.batch([
    { sql: 'UPDATE missions SET run_id = ? WHERE id = ?', args: [runId, missionId] },
    // Accounting shows an entry's run.
    { sql: 'UPDATE ledger_entries SET run_id = ? WHERE id = (SELECT ledger_entry_id FROM missions WHERE id = ?)', args: [runId, missionId] },
  ]);
  return true;
}

/** Settles a payout that has no clear mission, as income or as nothing to count. */
export async function settlePayout(payoutId: number, asIncome: boolean): Promise<boolean> {
  const claimed = await db.run(
    'UPDATE log_payouts SET dismissed = 1 WHERE id = ? AND dismissed = 0 AND mission_id IS NULL', [payoutId]);
  if (claimed.rowsAffected === 0) return false;
  if (asIncome) {
    const p = await db.get('SELECT * FROM log_payouts WHERE id = ?', [payoutId]);
    const entryId = await addEntry(p.game_id, null, p.amount, 'Payout from the game log', Date.parse(p.occurred_at));
    await db.run('UPDATE log_payouts SET ledger_entry_id = ? WHERE id = ?', [entryId, payoutId]);
  }
  return true;
}

// ─── Matching ────────────────────────────────────────────────────────────────

let matchDueAt: number | null = null;

/** Call when a mission ended or money came in. The match runs once everything around it has been read. */
export function requestPayoutMatch(): void {
  matchDueAt = Date.now() + MATURE_MS;
}

export async function matchDuePayouts(gameId: number): Promise<void> {
  if (matchDueAt === null || Date.now() < matchDueAt) return;
  matchDueAt = null;
  await matchPayouts(gameId);
}

const missionsEndedIn = (gameId: number, from: number, to: number) => db.all(
  "SELECT * FROM missions WHERE game_id = ? AND status = 'complete' AND ended_at BETWEEN ? AND ?",
  [gameId, iso(from), iso(to)],
);

/** Matches new payouts to missions. Safe to repeat: what is settled stays as it is. */
export async function matchPayouts(gameId: number, now = Date.now()): Promise<{ added: number; held: number }> {
  const result = { added: 0, held: 0 };
  const handLogged = await loadHandLogged(gameId);

  const assign = async (mission: any, amount: number, source: 'log' | 'balance', balanceChangeId: number | null) => {
    const { rowsAffected } = await db.run(
      'UPDATE missions SET payout = ?, payout_source = ?, balance_change_id = ? WHERE id = ? AND payout IS NULL',
      [amount, source, balanceChangeId, mission.id],
    );
    if (rowsAffected === 0) return;
    if (mission.hidden || couldBeSame(handLogged, Date.parse(mission.ended_at), amount)) result.held++;
    else if (await addMissionIncome(mission.id)) result.added++;
  };

  const payouts = await db.all(
    'SELECT * FROM log_payouts WHERE game_id = ? AND mission_id IS NULL AND dismissed = 0 AND occurred_at <= ? ORDER BY occurred_at',
    [gameId, iso(now - MATURE_MS)],
  );
  for (const p of payouts) {
    const at = Date.parse(p.occurred_at);
    const missions = await missionsEndedIn(gameId, at - LOG_WINDOW.after, at + LOG_WINDOW.before);
    if (missions.length !== 1) continue;
    const [mission] = missions;
    const ended = Date.parse(mission.ended_at);
    const { n } = await db.get(
      'SELECT COUNT(*) AS n FROM log_payouts WHERE game_id = ? AND occurred_at BETWEEN ? AND ?',
      [gameId, iso(ended - LOG_WINDOW.before), iso(ended + LOG_WINDOW.after)],
    );
    if (Number(n) !== 1 || (mission.payout != null && mission.payout !== p.amount)) continue;
    await db.run('UPDATE log_payouts SET mission_id = ? WHERE id = ?', [mission.id, p.id]);
    await assign(mission, p.amount, 'log', null);
  }

  // changed_at is only set for a balance that moved once, so the amount isn't a mix of several.
  const changes = await db.all(
    `SELECT * FROM balance_changes WHERE status = 'pending' AND amount > 0 AND changed_at BETWEEN ? AND ? ORDER BY changed_at`,
    [iso(now - BALANCE_MAX_AGE_MS), iso(now - MATURE_MS)],
  );
  for (const c of changes) {
    const at = Date.parse(c.changed_at);
    const missions = await missionsEndedIn(gameId, at - BALANCE_WINDOW.after, at + BALANCE_WINDOW.before);
    // Already known from the log: the same money, so don't offer it again.
    const known = missions.filter(m => m.payout === c.amount && m.balance_change_id == null);
    const mission = known.length === 1 ? known[0] : missions.length === 1 && missions[0].payout == null ? missions[0] : null;
    if (!mission) continue;
    if (known.length !== 1) {
      const ended = Date.parse(mission.ended_at);
      const { n } = await db.get(
        'SELECT COUNT(*) AS n FROM balance_changes WHERE amount > 0 AND COALESCE(changed_at, occurred_at) BETWEEN ? AND ?',
        [iso(ended - BALANCE_WINDOW.before), iso(ended + BALANCE_WINDOW.after)],
      );
      if (Number(n) !== 1) continue;
    }
    // Claim the change first, in case the player is recording it right now.
    const claimed = await db.run("UPDATE balance_changes SET status = 'logged' WHERE id = ? AND status = 'pending'", [c.id]);
    if (claimed.rowsAffected === 0) continue;
    if (known.length === 1) {
      await db.run('UPDATE missions SET balance_change_id = ? WHERE id = ?', [c.id, mission.id]);
      if (await isCounted(mission.ledger_entry_id)) {
        await db.run('UPDATE balance_changes SET ledger_entry_id = ? WHERE id = ?', [mission.ledger_entry_id, c.id]);
      }
    } else {
      await assign(mission, c.amount, 'balance', c.id);
    }
  }
  return result;
}

// ─── For the Contracts page ──────────────────────────────────────────────────

/** Adds to each mission whether its payout is in the totals, and where the same money may be logged by hand. */
export async function withPayoutState(missions: any[]): Promise<any[]> {
  const counted = new Set((await db.all(
    'SELECT m.id FROM missions m JOIN ledger_entries le ON le.id = m.ledger_entry_id')).map(r => r.id));
  const logged = new Map<number, HandLogged[]>();
  const result = [];
  for (const m of missions) {
    if (m.payout == null) {
      result.push({ ...m, counted: false, also_logged: null });
      continue;
    }
    if (!logged.has(m.game_id)) logged.set(m.game_id, await loadHandLogged(m.game_id));
    const isIn = counted.has(m.id);
    const same = (isIn ? sameAmount : couldBeSame)(logged.get(m.game_id)!, Date.parse(m.ended_at), m.payout);
    result.push({ ...m, counted: isIn, also_logged: same ? { where: same.where, run_id: same.runId } : null });
  }
  return result;
}

/** Payouts in the log that can't be tied to one mission, for the player to settle. */
export async function unclearPayouts(gameId: number, now = Date.now()): Promise<any[]> {
  return db.all(
    `SELECT id, amount, occurred_at FROM log_payouts
     WHERE game_id = ? AND mission_id IS NULL AND dismissed = 0 AND occurred_at <= ?
     ORDER BY occurred_at DESC`,
    [gameId, iso(now - 2 * MATURE_MS)],
  );
}
