export interface SellOffer {
  terminal: string;
  system: string | null;
  /** For one SCU. */
  price: number;
  /** When a player last reported it, in ms. */
  reportedAt: number;
}

export interface CommodityOffers { name: string; offers: SellOffer[] }

export interface SellPrices {
  state: 'off' | 'loading' | 'ready' | 'unavailable';
  refreshing: boolean;
  checkedAt: number | null;
  commodities: CommodityOffers[];
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** From this age on, a price is marked as possibly outdated. */
const OLD_AFTER = 7 * DAY;

/** Common spellings that differ from the one in the game. */
const SPELLINGS: Record<string, string> = { quantanium: 'quantainium', aluminium: 'aluminum' };

/** "Gold (Ore)", "gold ore" and "Gold (raw)" are the same thing, and "Gold" is another. */
export function commodityKey(name: string): string {
  const words = name.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const isRaw = words.length > 1 && words.some(w => w === 'raw' || w === 'ore');
  const base = words.filter(w => !isRaw || (w !== 'raw' && w !== 'ore')).map(w => SPELLINGS[w] ?? w).join('');
  return isRaw ? `${base}|raw` : base;
}

/** What UEX knows about a commodity, however the user spelled it. Null if it isn't a known one. */
export function findCommodity(commodities: CommodityOffers[], name: string): CommodityOffers | null {
  const key = commodityKey(name);
  return (key && commodities.find(c => commodityKey(c.name) === key)) || null;
}

/** "less than an hour ago", "5 hours ago", "3 days ago" */
export function priceAge(reportedAt: number, now: number): string {
  const age = Math.max(0, now - reportedAt);
  if (age < HOUR) return 'less than an hour ago';
  const [n, unit] = age < 2 * DAY ? [Math.floor(age / HOUR), 'hour'] : [Math.floor(age / DAY), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

export const isOldPrice = (reportedAt: number, now: number) => now - reportedAt >= OLD_AFTER;
