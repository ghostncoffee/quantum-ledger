import type { StatsPeriod } from './orgClient';

export const EMBED_COLOR = 0x5865f2;

export const PERIOD_LABELS: Record<StatsPeriod, string> = {
  today: 'Last 24 Hours',
  week: 'Last 7 Days',
  month: 'Last 30 Days',
  all_time: 'All Time',
};

export const PERIOD_CHOICES = (Object.keys(PERIOD_LABELS) as StatsPeriod[]).map((value) => ({
  name: PERIOD_LABELS[value],
  value,
}));

export const TYPE_EMOJI: Record<string, string> = {
  mining: '⛏️',
  hauling: '🚚',
  contract: '💥',
  salvage: '♻️',
  refining: '🔧',
  trading: '📦',
  crafting: '🛠️',
};

export const BOARDS: Record<string, string> = {
  sessions: 'Sessions',
  payout: 'Payout',
  hauling: 'Hauling',
  contract: 'Contracts',
  mining: 'Mining',
  salvage: 'Salvage',
  refining: 'Refining',
};
