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

/** Whether two names mean the same commodity. "Gold (Ore)" and "gold ore" do, and "Gold" is another. */
export function sameCommodity(a: string, b: string): boolean {
  const key = (name: string) => (name.toLowerCase().match(/[a-z0-9]+/g) ?? []).map(w => (w === 'raw' ? 'ore' : w)).join(' ');
  return key(a) === key(b);
}
