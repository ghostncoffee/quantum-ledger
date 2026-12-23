/** Times are stored both as ISO and in SQLite's own format, which is UTC without saying so. */
export const parseTime = (t: string) => Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(t) ? `${t.replace(' ', 'T')}Z` : t);

const two = (n: number) => String(n).padStart(2, '0');

/** The player's own calendar day, as entries added by hand have. */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return [d.getFullYear(), two(d.getMonth() + 1), two(d.getDate())].join('-');
}

/** The day of a stored time. One that is only a day already stays as it is. */
export function dayOf(t: string): string {
  const ms = parseTime(t);
  return /^\d{4}-\d\d-\d\d$/.test(t) || Number.isNaN(ms) ? t : localDay(ms);
}

/** A stored time on the player's own clock, in a form that every spreadsheet reads as a date. */
export function localMinute(t: string | null): string | null {
  const ms = t ? parseTime(t) : NaN;
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms);
  return `${localDay(ms)} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
