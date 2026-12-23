export interface DayTotals { day: string; income: number; costs: number }

export const RANGES = { all: 'All time', year: 'Last 12 months', quarter: 'Last 90 days', month: 'Last 30 days' } as const;
export type Range = keyof typeof RANGES;

export interface Period {
  /** Short, for along the axis. */
  label: string;
  name: string;
  income: number;
  costs: number;
  profit: number;
}

// Days are counted in UTC, so that a change to summer time can't skip or repeat one.
const parse = (day: string) => new Date(`${day}T00:00:00Z`);
const format = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => { const d = parse(day); d.setUTCDate(d.getUTCDate() + n); return format(d); };
const daysBetween = (a: string, b: string) => Math.round((parse(b).getTime() - parse(a).getTime()) / 86_400_000);
const show = (day: string, options: Intl.DateTimeFormatOptions) => parse(day).toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });

/** The player's own calendar day. */
export function toDay(d: Date): string {
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

/** The first day of a range, or null for all time. */
export function rangeStart(range: Range, today: string): string | null {
  if (range === 'month') return addDays(today, -29);
  if (range === 'quarter') return addDays(today, -89);
  if (range === 'year') { const d = parse(today); return format(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 11, 1))); }
  return null;
}

const STEPS = {
  day: {
    start: (day: string) => day,
    next: (day: string) => addDays(day, 1),
    label: (day: string) => show(day, { day: 'numeric', month: 'short' }),
    name: (day: string) => show(day, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
  },
  week: {
    start: (day: string) => addDays(day, -((parse(day).getUTCDay() + 6) % 7)),
    next: (day: string) => addDays(day, 7),
    label: (day: string) => show(day, { day: 'numeric', month: 'short' }),
    name: (day: string) => `Week of ${show(day, { day: 'numeric', month: 'short', year: 'numeric' })}`,
  },
  month: {
    start: (day: string) => `${day.slice(0, 7)}-01`,
    next: (day: string) => `${addDays(day, 31).slice(0, 7)}-01`,
    label: (day: string) => show(day, { month: 'short', year: '2-digit' }),
    name: (day: string) => show(day, { month: 'long', year: 'numeric' }),
  },
  year: {
    start: (day: string) => `${day.slice(0, 4)}-01-01`,
    next: (day: string) => `${Number(day.slice(0, 4)) + 1}-01-01`,
    label: (day: string) => day.slice(0, 4),
    name: (day: string) => day.slice(0, 4),
  },
};
export type Step = keyof typeof STEPS;

/**
 * Splits a range into days, weeks, months or years, whichever gives a readable number of them,
 * including the ones without any money. For all time they add up to the net profit.
 */
export function profitPeriods(days: DayTotals[], range: Range, today: string): { step: Step; periods: Period[] } {
  const from = rangeStart(range, today);
  // A mistyped year must not stretch the chart, and what is dated ahead counts today.
  const usable = (day: string) => /^2\d{3}-\d\d-\d\d$/.test(day);
  const first = from ?? days.map(d => d.day).filter(d => usable(d) && d <= today).sort()[0] ?? today;
  const moved = days
    .map(d => ({ ...d, day: !usable(d.day) && !from ? first : d.day > today ? today : d.day }))
    .filter(d => d.day >= first);
  if (!moved.length) return { step: 'day', periods: [] };

  const span = daysBetween(first, today);
  const step: Step = span <= 31 ? 'day' : span <= 26 * 7 ? 'week' : span <= 3 * 366 ? 'month' : 'year';
  const { start, next, label, name } = STEPS[step];
  const periods = new Map<string, Period>();
  for (let day = start(first); day <= today; day = next(day)) {
    periods.set(day, { label: label(day), name: name(day), income: 0, costs: 0, profit: 0 });
  }
  for (const d of moved) {
    const p = periods.get(start(d.day))!;
    p.income += d.income;
    p.costs += d.costs;
    p.profit += d.income - d.costs;
  }
  return { step, periods: [...periods.values()] };
}

export interface HourlyProfit { name: string; perHour: number; profit: number; hours: number; runs: number }

/** Profit per hour of finished runs that share a type or ship, best first. All hours weigh the same, so a short lucky run doesn't win. */
export function hourlyProfit(runs: any[], nameOf: (run: any) => string | null, from: string | null): HourlyProfit[] {
  const groups = new Map<string, HourlyProfit>();
  for (const r of runs) {
    const name = nameOf(r);
    if (!name || !(r.duration_hours > 0) || (from && toDay(new Date(r.ended_at)) < from)) continue;
    const g = groups.get(name) ?? { name, perHour: 0, profit: 0, hours: 0, runs: 0 };
    g.profit += r.profit;
    g.hours += r.duration_hours;
    g.runs++;
    groups.set(name, g);
  }
  return [...groups.values()]
    .map(g => ({ ...g, perHour: g.profit / g.hours }))
    .sort((a, b) => b.perHour - a.perHour);
}

/** Round values for the axis, from at or below the lowest up to at or above the highest, and always with 0. */
export function axisTicks(values: number[]): number[] {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const rough = (high - low) / 4 || 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const size = [1, 2, 2.5, 5, 10].map(n => n * power).find(n => n >= rough)!;
  const ticks: number[] = [];
  for (let i = Math.floor(low / size); i <= Math.ceil(high / size); i++) ticks.push(i * size);
  return ticks;
}
