import { COMMODITY_NAMES } from './commodityNames';

const API = 'https://api.star-citizen.wiki/api/commodities';
const RETRY_MS = 60 * 60 * 1000;

const found = new Map<string, string>();
const askedAt = new Map<string, number>();

/** The name of a commodity in Game.log, which only has its id. Null if nobody knows it, or for now without internet. */
export async function commodityName(guid: string): Promise<string | null> {
  const id = guid.toLowerCase();
  const known = COMMODITY_NAMES[id] ?? found.get(id);
  if (known) return known;
  if (Date.now() - (askedAt.get(id) ?? -Infinity) < RETRY_MS) return null;
  askedAt.set(id, Date.now());
  try {
    const res = await fetch(`${API}/${id}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const name = String(((await res.json()) as any)?.data?.name ?? '').trim();
    if (!name) return null;
    found.set(id, name);
    return name;
  } catch (err: any) {
    console.warn('[wiki] Could not look up a commodity:', err?.cause?.code ?? err?.message ?? err);
    return null;
  }
}

const key = (name: string) => (name.toLowerCase().match(/[a-z0-9]+/g) ?? []).map(w => (w === 'raw' ? 'ore' : w)).join(' ');

const KNOWN_KEYS = new Set(Object.values(COMMODITY_NAMES).map(key));

/** Whether one letter was added, left out or changed: "dymmantium" and "dymantium". */
function oneLetterApart(a: string, b: string): boolean {
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return Math.max(a.length, b.length) - start - end <= 1;
}

/**
 * Whether two names mean the same commodity. "Gold (Ore)" and "gold ore" do, and "Gold" is another.
 * A typing slip in a longer name is forgiven, unless the slip is itself the name of a commodity.
 */
export function sameCommodity(a: string, b: string): boolean {
  const [x, y] = [key(a), key(b)];
  if (x === y) return true;
  return Math.min(x.length, y.length) >= 6 && !(KNOWN_KEYS.has(x) && KNOWN_KEYS.has(y)) && oneLetterApart(x, y);
}
