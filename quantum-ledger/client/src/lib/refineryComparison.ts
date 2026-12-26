import { REFINERY_METHODS } from './ores';
import { commodityKey, findCommodity, type CommodityOffers } from './sellPrices';

/** One material of a finished refinery job, as the server's /mining/refining/finished sends it. */
export interface FinishedOre {
  /** The same for materials that were refined together. */
  job: string;
  station: string | null;
  method: string | null;
  material: string;
  /** In SCU, as is the output. */
  input: number;
  output: number;
  /** This material's share of what the job cost. 0 when no cost was entered. */
  fee: number;
  /** Of the whole job. */
  minutes: number | null;
  day: string | null;
  sold: number;
  revenue: number;
}

export const COMPARE_BY = { method: 'Methods', station: 'Stations', both: 'Methods per station' } as const;
export type CompareBy = keyof typeof COMPARE_BY;

/** Jobs are often saved with the name of the ore, but what comes out is the refined material. */
export const refinedName = (material: string) => material.replace(/\s*\(\s*(ore|raw)\s*\)\s*$|\s+(ore|raw)\s*$/i, '').trim() || material.trim();
export const oreKey = (material: string) => commodityKey(refinedName(material));

const tidy = (name: string | null) => (name ?? '').trim().replace(/\s+/g, ' ');

/** The full name of a method that was typed short, such as "dinyx". The first words all differ. */
function methodName(typed: string | null): string {
  const name = tidy(typed);
  const first = (s: string) => s.toLowerCase().split(' ')[0];
  return REFINERY_METHODS.find(m => first(m) === first(name)) ?? name;
}

function nameOf(ore: FinishedOre, by: CompareBy): string {
  const method = methodName(ore.method);
  const station = tidy(ore.station);
  if (by === 'both') return method && station && `${method} at ${station}`;
  return by === 'method' ? method : station;
}

/** The refined materials in these jobs, by name. */
export function oresIn(ores: FinishedOre[]): { key: string; name: string }[] {
  const names = new Map<string, string>();
  for (const o of ores) if (!names.has(oreKey(o.material))) names.set(oreKey(o.material), refinedName(o.material));
  return [...names].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
}

/** What the player got per SCU on average, for each material sold from a refinery job. */
export function ownPrices(ores: FinishedOre[]): Map<string, number> {
  const sales = new Map<string, { sold: number; revenue: number }>();
  for (const o of ores) {
    if (!(o.sold > 0 && o.revenue > 0)) continue;
    const s = sales.get(oreKey(o.material)) ?? { sold: 0, revenue: 0 };
    s.sold += o.sold;
    s.revenue += o.revenue;
    sales.set(oreKey(o.material), s);
  }
  return new Map([...sales].map(([key, s]) => [key, s.revenue / s.sold]));
}

/** Adds the best price on UEX for materials that the player hasn't sold yet. */
export function withMarketPrices(own: Map<string, number>, ores: FinishedOre[], market: CommodityOffers[]): Map<string, number> {
  const prices = new Map(own);
  for (const { key, name } of oresIn(ores)) {
    const price = findCommodity(market, name)?.offers[0]?.price;
    if (!prices.has(key) && price) prices.set(key, price);
  }
  return prices;
}

export interface Compared {
  name: string;
  jobs: number;
  input: number;
  /** Output as a part of the input. */
  yield: number;
  /** Null when no cost was entered. */
  costPerScu: number | null;
  /** Average of the jobs that have a time. */
  minutes: number | null;
  /** What the output is worth after costs, per SCU of ore. Null without a price or cost. */
  profitPerScu: number | null;
  /**
   * That profit compared with the player's average for the same ores, so 0.1 is 10% more. Null when
   * no ore was also refined another way.
   */
  change: number | null;
}

/**
 * How each method or station did, the one that paid off best first.
 *
 * Ores differ far more in value than methods do, so a method isn't compared on what it earned, but on
 * what it earned next to the average for the same ores. Each ore has one price, because what a
 * buyer paid says nothing about the refinery. A job without a cost would look better than it was, so
 * it only counts for the yield.
 */
export function compareRefining(ores: FinishedOre[], by: CompareBy, prices: Map<string, number>): Compared[] {
  const groups = new Map<string, { name: string; ores: FinishedOre[] }>();
  const averages = new Map<string, { profit: number; input: number; groups: Set<string> }>();
  const profitOf = (o: FinishedOre) => {
    const price = prices.get(oreKey(o.material));
    return price && o.fee > 0 ? o.output * price - o.fee : null;
  };

  for (const o of ores) {
    const name = nameOf(o, by);
    if (!name) continue;
    const key = name.toLowerCase();
    const group = groups.get(key) ?? { name, ores: [] };
    group.ores.push(o);
    groups.set(key, group);

    const profit = profitOf(o);
    if (profit === null) continue;
    const average = averages.get(oreKey(o.material)) ?? { profit: 0, input: 0, groups: new Set<string>() };
    average.profit += profit;
    average.input += o.input;
    average.groups.add(key);
    averages.set(oreKey(o.material), average);
  }

  const rows = [...groups.values()].map((group): Compared => {
    const sum = (list: FinishedOre[], of: (o: FinishedOre) => number) => list.reduce((s, o) => s + of(o), 0);
    const input = sum(group.ores, o => o.input);
    const paid = group.ores.filter(o => o.fee > 0);
    const valued = group.ores.filter(o => profitOf(o) !== null);
    const comparable = valued.filter(o => averages.get(oreKey(o.material))!.groups.size > 1);
    const usual = sum(comparable, o => {
      const average = averages.get(oreKey(o.material))!;
      return (average.profit / average.input) * o.input;
    });
    const times = new Map(group.ores.filter(o => o.minutes).map(o => [o.job, o.minutes!]));
    return {
      name: group.name,
      jobs: new Set(group.ores.map(o => o.job)).size,
      input,
      yield: sum(group.ores, o => o.output) / input,
      costPerScu: paid.length ? sum(paid, o => o.fee) / sum(paid, o => o.input) : null,
      minutes: times.size ? [...times.values()].reduce((s, m) => s + m, 0) / times.size : null,
      profitPerScu: valued.length ? sum(valued, o => profitOf(o)!) / sum(valued, o => o.input) : null,
      change: usual > 0 ? sum(comparable, o => profitOf(o)!) / usual - 1 : null,
    };
  });
  return rows.sort((a, b) => (b.change ?? -Infinity) - (a.change ?? -Infinity) || a.name.localeCompare(b.name));
}
