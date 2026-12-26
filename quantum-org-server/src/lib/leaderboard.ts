import { db } from '../db';
import { periodFilter, type Period } from './period';

interface AmountBoard { unit: 'UEC' | 'SCU'; types: string[]; value: string }

/** Far above any real session, and small enough that one absurd upload can't break a board's sum. */
export const MAX_AMOUNT = 1e12;
const capped = (value: string) => `MAX(-${MAX_AMOUNT}, MIN(${MAX_AMOUNT}, CAST(COALESCE(${value}, 0) AS REAL)))`;

const PAYOUT = `(${capped("json_extract(s.session_data, '$.agreed_payout')")}
               + ${capped("json_extract(s.session_data, '$.bonus_payout')")})`;

// Looks each line up by its full path, so a malformed line counts as nothing
// instead of failing the whole board.
const scuTotal = ({ list, field }: { list: string; field: string }) =>
  capped(`(SELECT SUM(${capped(`json_extract(s.session_data, line.fullkey || '.${field}')`)})
      FROM json_each(s.session_data, '$.${list}') line)`);

/** Where a session of each type lists its materials, and which field of a line has the SCU. */
export const SCU_LINES = {
  mining:   { list: 'ore_lines', field: 'scu' },
  salvage:  { list: 'lines',     field: 'quantity_scu' },
  refining: { list: 'outputs',   field: 'quantity' },
};
export type ScuActivity = keyof typeof SCU_LINES;

// Boards that add up an amount from the uploaded sessions themselves. Mining,
// salvage and refining have no price when they are logged, so they rank by SCU.
const AMOUNT_BOARDS: Record<string, AmountBoard> = {
  payout:   { unit: 'UEC', types: ['hauling', 'contract'], value: PAYOUT },
  hauling:  { unit: 'UEC', types: ['hauling'],  value: PAYOUT },
  contract: { unit: 'UEC', types: ['contract'], value: PAYOUT },
  mining:   { unit: 'SCU', types: ['mining'],   value: scuTotal(SCU_LINES.mining) },
  salvage:  { unit: 'SCU', types: ['salvage'],  value: scuTotal(SCU_LINES.salvage) },
  refining: { unit: 'SCU', types: ['refining'], value: scuTotal(SCU_LINES.refining) },
};

export const METRICS = ['sessions', 'activity', ...Object.keys(AMOUNT_BOARDS)];

/** What one session `s` adds to the board for its own type, kept when old sessions are deleted. */
export const SESSION_AMOUNT = `CASE s.session_type ${
  Object.entries(AMOUNT_BOARDS)
    .filter(([metric, board]) => board.types[0] === metric)
    .map(([type, board]) => `WHEN '${type}' THEN ${board.value}`)
    .join(' ')
} END`;

export interface LeaderboardEntry { rank: number; username: string; value: number }

export async function getLeaderboard(metric: string, period: Period, limit: number) {
  let table = 'uploaded_sessions';
  let value = 'COUNT(s.id)';
  let kept  = 'session_count'; // the session_totals column with the same thing for deleted sessions
  let unit  = 'count';
  let types: string[] = [];
  if (metric === 'activity') {
    table = 'activity_log';
  } else if (metric !== 'sessions') {
    const board = AMOUNT_BOARDS[metric];
    value = `COALESCE(SUM(${board.value}), 0)`;
    kept  = 'amount';
    unit  = board.unit;
    types = board.types;
  }
  const inTypes = (column: string) =>
    types.length ? `AND ${column} IN (${types.map(t => `'${t}'`).join(',')})` : '';
  if (period === 'all_time' && metric !== 'activity') {
    value += ` + COALESCE((SELECT SUM(t.${kept}) FROM session_totals t
                            WHERE t.member_id = m.id ${inTypes('t.session_type')}), 0)`;
  }
  const { clause, args } = periodFilter('s.occurred_at', period);

  const rows = await db.all(`
    SELECT m.username, ${value} AS value
    FROM members m
    LEFT JOIN ${table} s ON s.member_id = m.id ${inTypes('s.session_type')} ${clause}
    WHERE m.status = 'approved'
    GROUP BY m.id
    ORDER BY value DESC
    LIMIT ?
  `, [...args, limit]);

  const entries: LeaderboardEntry[] = rows.map((r: any, i: number) => ({
    rank: i + 1,
    username: r.username,
    value: Math.round(Number(r.value ?? 0) * 100) / 100, // SCU sums pick up float noise
  }));
  return { metric, period, unit, entries };
}
