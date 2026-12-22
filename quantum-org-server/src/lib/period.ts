// Offsets for SQLite's datetime('now', ?). null means no time limit.
export const PERIODS = {
  today: '-1 day',
  week: '-7 days',
  month: '-30 days',
  all_time: null,
} as const;

export type Period = keyof typeof PERIODS;

/** Unknown or missing periods fall back to 'week'. */
export function parsePeriod(raw: unknown): Period {
  const period = String(raw ?? 'week');
  return Object.hasOwn(PERIODS, period) ? (period as Period) : 'week';
}

/**
 * SQL condition limiting `column` to a period. Both sides go through datetime()
 * because uploads use ISO timestamps ("…T…Z"), which don't compare correctly as
 * text with SQLite's "YYYY-MM-DD HH:MM:SS".
 */
export function periodFilter(column: string, period: Period): { clause: string; args: string[] } {
  const offset = PERIODS[period];
  if (offset === null) return { clause: '', args: [] };
  return { clause: `AND datetime(${column}) >= datetime('now', ?)`, args: [offset] };
}
