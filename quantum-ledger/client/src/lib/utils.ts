import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export const GITHUB_URL = 'https://github.com/ghostncoffee/Quantum-Ledger';

/** The page of one version, with its downloads and a link to what's new. */
export const releaseUrl = (version: string) => `${GITHUB_URL}/releases/tag/v${version}`;

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function fmt(n: number | null | undefined, decimals = 0): string {
  if (n == null || Number.isNaN(n)) return '—';
  return n.toLocaleString('en-US', { maximumFractionDigits: decimals });
}

export function fmtCurrency(n: number | null | undefined, currency = 'UEC'): string {
  if (n == null || Number.isNaN(n)) return '—';
  return `${fmt(n)} ${currency}`;
}

export function fmtDuration(hours: number | null | undefined): string {
  if (hours == null) return '—';
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function fmtDatetime(dt: string | null | undefined): string {
  if (!dt) return '—';
  return new Date(dt).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
}

export function fmtTime(dt: string): string {
  return new Date(dt).toLocaleTimeString('en-GB', { timeStyle: 'short' });
}

export function fmtDate(dt: string | null | undefined): string {
  if (!dt) return '—';
  return new Date(dt).toLocaleDateString('en-GB');
}

/** Turns a stored value such as "crew_payout" into "Crew payout". */
export function fmtLabel(value: string): string {
  const words = value.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "1 ship", "2 ships" */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function profitColor(n: number): string {
  if (n > 0) return 'text-emerald-400';
  if (n < 0) return 'text-red-400';
  return 'text-slate-400';
}

export function findStarCitizenGame(games: any[]) {
  return games.find(g => typeof g.name === 'string' && /star citizen/i.test(g.name)) || games[0];
}

export const RUN_TYPES = ['mining', 'salvage', 'trading', 'hauling', 'crafting', 'contract', 'mixed'] as const;
export type RunType = typeof RUN_TYPES[number];

export const CONTRACT_TYPES = ['combat', 'hauling', 'refueling', 'escort', 'other'] as const;
export const EXPENSE_CATEGORIES = ['fuel', 'repairs', 'equipment', 'investment', 'other'] as const;
/** The same as ShipType in the server's ships.ts. */
export const VEHICLE_TYPES = ['combat', 'trading', 'mining', 'salvage', 'medical', 'support', 'racing', 'multi', 'other'] as const;
/** The same as BlueprintCategory in the server's catalogue.ts. */
export const BLUEPRINT_CATEGORIES = ['armour', 'weapon', 'attachment', 'ship_weapon', 'ship_component', 'ship_tool', 'other'] as const;
