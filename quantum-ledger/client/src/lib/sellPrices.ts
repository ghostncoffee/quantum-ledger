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
const SPELLINGS: Record<string, string> = { quantanium: 'quantainium', aluminium: 'aluminum', rmc: 'recycledmaterialcomposite' };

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

/** "TDD Area 18 (Stanton)" */
export const placeName = ({ terminal, system }: Pick<SellOffer, 'terminal' | 'system'>) =>
  system && !terminal.includes(`(${system})`) ? `${terminal} (${system})` : terminal;

/** "less than an hour ago", "5 hours ago", "3 days ago" */
export function priceAge(reportedAt: number, now: number): string {
  const age = Math.max(0, now - reportedAt);
  if (age < HOUR) return 'less than an hour ago';
  const [n, unit] = age < 2 * DAY ? [Math.floor(age / HOUR), 'hour'] : [Math.floor(age / DAY), 'day'];
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`;
}

export const isOldPrice = (reportedAt: number, now: number) => now - reportedAt >= OLD_AFTER;

/** The same as RECENT_MS in the server's sellPrices.ts. */
const RECENT = 30 * DAY;

/** Mined by hand and counted in pieces, while UEX's prices are for one SCU. */
const IN_PIECES = new Set([
  'Aphorite', 'Beradom', 'Carinite', 'Dolivine', 'Feynmaline', 'Glacosite', 'Hadanite', 'Jaclium', 'Jaclium (Ore)',
  'Janalite', 'Sadaryx', 'Saldynium', 'Saldynium (Ore)',
].map(commodityKey));

export interface StockItem { id: number; item: string; quantity: number }

export interface ItemValue {
  /** Where it sells best, or null if it can't be priced. */
  offer: SellOffer | null;
  value: number;
  /** Has a price for one SCU, but is counted in pieces. */
  inPieces: boolean;
}

export interface SellPlace {
  terminal: string;
  system: string | null;
  total: number;
  /** What it doesn't buy, of everything that has a price somewhere. */
  notBought: string[];
  /** When the oldest of its prices was reported, in ms. */
  oldestReport: number;
}

export interface StockValue {
  items: Map<number, ItemValue>;
  /** Names of what has a price. The same item at two locations counts once. */
  priced: string[];
  /** With every item sold where it brings the most. */
  total: number;
  /** Selling everything at one place, the best one first. */
  places: SellPlace[];
}

/** What the stock would bring in. An old price only counts if nobody reported a newer one elsewhere. */
export function valueStock(stock: StockItem[], commodities: CommodityOffers[], now: number): StockValue {
  const items = new Map<number, ItemValue>();
  const amounts = new Map<CommodityOffers, number>();
  for (const { id, item, quantity } of stock) {
    if (quantity <= 0) continue;
    const inPieces = IN_PIECES.has(commodityKey(item));
    const commodity = inPieces ? null : findCommodity(commodities, item);
    const offer = commodity?.offers[0] ?? null;
    items.set(id, { offer, value: offer ? offer.price * quantity : 0, inPieces });
    if (commodity && offer) amounts.set(commodity, (amounts.get(commodity) ?? 0) + quantity);
  }

  const places = new Map<string, SellPlace & { bought: Set<string> }>();
  for (const [{ name, offers }, quantity] of amounts) {
    const recent = offers.filter(o => now - o.reportedAt <= RECENT);
    for (const { terminal, system, price, reportedAt } of recent.length ? recent : offers) {
      const key = `${terminal}|${system}`;
      const place = places.get(key) ?? { terminal, system, total: 0, notBought: [], oldestReport: reportedAt, bought: new Set() };
      places.set(key, place);
      // A station's shop and its ore desk can have the same name, and offers come best first.
      if (place.bought.has(name)) continue;
      place.bought.add(name);
      place.total += price * quantity;
      place.oldestReport = Math.min(place.oldestReport, reportedAt);
    }
  }

  const priced = [...amounts.keys()].map(c => c.name);
  return {
    items,
    priced,
    total: [...items.values()].reduce((sum, i) => sum + i.value, 0),
    places: [...places.values()]
      .map(({ bought, ...place }) => ({ ...place, notBought: priced.filter(name => !bought.has(name)) }))
      .sort((a, b) => b.total - a.total || b.oldestReport - a.oldestReport),
  };
}
