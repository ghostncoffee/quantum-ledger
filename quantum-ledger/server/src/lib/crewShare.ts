import { parseTime } from './time';

/** The columns of run_crew that decide what someone gets. */
export interface CrewRow {
  payout_type: string;
  payout_value: number;
  /** Null for someone who was there from the start, or until the end. */
  joined_at: string | null;
  left_at: string | null;
  /** 1 for someone who gets their whole percentage, however long they were aboard. */
  full_share: number;
}

export interface RunTime { started_at: string | null; ended_at: string | null }

/**
 * The part of a run's time that someone was aboard, from 0 to 1. Time is used and not the profit made
 * meanwhile, because cargo is paid for early and ore is often sold after the run.
 */
export function timeAboard(row: CrewRow, run: RunTime, now = Date.now()): number {
  if (!row.joined_at && !row.left_at) return 1;
  const start = run.started_at ? parseTime(run.started_at) : NaN;
  const end = run.ended_at ? parseTime(run.ended_at) : now;
  if (!(end > start)) return 1; // no usable times to compare with
  const from = row.joined_at ? Math.max(start, parseTime(row.joined_at)) : start;
  const to = row.left_at ? Math.min(end, parseTime(row.left_at)) : end;
  return Math.max(0, to - from) / (end - start);
}

/** What someone gets from a run's profit. A fixed amount doesn't depend on the time aboard. */
export function crewPayout(row: CrewRow, run: RunTime, profit: number, now = Date.now()): number {
  if (row.payout_type !== 'percentage') return row.payout_value;
  return (profit * row.payout_value) / 100 * (row.full_share ? 1 : timeAboard(row, run, now));
}

type Stay = Pick<CrewRow, 'joined_at' | 'left_at'>;

/** Whether two stays on the same run share any time. Someone can leave and come back, but not be aboard twice. */
export function staysOverlap(a: Stay, b: Stay): boolean {
  const from = (s: Stay) => (s.joined_at ? parseTime(s.joined_at) : -Infinity);
  const to = (s: Stay) => (s.left_at ? parseTime(s.left_at) : Infinity);
  return from(a) < to(b) && from(b) < to(a);
}
