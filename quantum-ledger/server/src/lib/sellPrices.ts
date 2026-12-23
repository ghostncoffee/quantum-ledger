import fs from 'fs';
import path from 'path';
import { db, DB_PATH } from '../db';

// Reading prices needs no account or token: https://uexcorp.space/api/documentation/
const UEX_URL = 'https://api.uexcorp.uk/2.0';
const HOUR_MS = 60 * 60 * 1000;
const REFRESH_AFTER_MS = 3 * HOUR_MS;
const REFRESH_TERMINALS_AFTER_MS = 24 * HOUR_MS;
const RETRY_AFTER_MS = 15 * 60 * 1000;
// A higher price that nobody has confirmed for this long comes after the newer ones.
const RECENT_MS = 30 * 24 * HOUR_MS;
const OFFERS_PER_COMMODITY = 5;

export interface SellOffer {
  terminal: string;
  /** The star system, or null while the list of terminals hasn't been downloaded. */
  system: string | null;
  /** For one SCU. */
  price: number;
  /** When a player last reported it, in ms. */
  reportedAt: number;
}

export interface CommodityOffers {
  /** As UEX spells it. Unrefined ore has a name of its own, such as "Gold (Ore)". */
  name: string;
  /** Best first, and the newest report first where prices are equal. */
  offers: SellOffer[];
}

export interface SellPrices {
  state: 'off' | 'loading' | 'ready' | 'unavailable';
  /** Whether newer prices are being downloaded, so that it is worth asking again soon. */
  refreshing: boolean;
  checkedAt: number | null;
  commodities: CommodityOffers[];
}

interface Terminal { system: string | null; open: boolean }
interface PriceRow { commodity: string; terminalId: number; terminal: string; price: number; reportedAt: number }
interface Saved {
  checkedAt: number;
  rows: PriceRow[];
  terminalsCheckedAt: number;
  terminals: Record<string, Terminal>;
}

// A file rather than a table: it can be downloaded again, so it doesn't belong in backups.
const FILE = path.join(path.dirname(DB_PATH), 'uex-prices.json');

let saved: Saved | null | undefined;
let nextTryAt = 0;
let running: Promise<void> | null = null;

function load(): Saved | null {
  if (saved === undefined) {
    try {
      const data = JSON.parse(fs.readFileSync(FILE, 'utf-8'));
      saved = Array.isArray(data?.rows) && data.terminals && Number.isFinite(data.checkedAt) ? data as Saved : null;
    } catch {
      saved = null; // not downloaded yet, or damaged
    }
  }
  return saved ?? null;
}

function store(data: Saved): void {
  saved = data;
  try {
    fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(data));
    fs.renameSync(`${FILE}.tmp`, FILE);
  } catch (err) {
    console.error('[uex] Could not save the prices:', err); // they still work until the app closes
  }
}

async function download(resource: string): Promise<any[]> {
  const res = await fetch(`${UEX_URL}/${resource}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'Quantum-Ledger' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body: any = await res.json();
  if (body?.status !== 'ok' || !Array.isArray(body.data) || body.data.length === 0) {
    throw new Error(`No data for ${resource}: ${String(body?.status).slice(0, 100)}`);
  }
  return body.data;
}

function toRows(data: any[]): PriceRow[] {
  return data
    .map(raw => ({
      commodity: String(raw?.commodity_name ?? '').trim(),
      terminalId: Number(raw?.id_terminal),
      terminal: String(raw?.terminal_name ?? '').trim(),
      price: Number(raw?.price_sell),
      reportedAt: Number(raw?.date_modified) * 1000,
    }))
    // A price of 0 means that the terminal doesn't buy it.
    .filter(r => r.commodity && r.terminal && r.price > 0 && r.reportedAt > 0);
}

async function refresh(): Promise<void> {
  const old = load();
  try {
    const [refined, unrefined] = await Promise.all([download('commodities_prices_all'), download('commodities_raw_prices_all')]);
    const rows = [...toRows(refined), ...toRows(unrefined)];
    if (rows.length === 0) throw new Error('No sell prices in the answer');

    let terminals = old?.terminals ?? {};
    let terminalsCheckedAt = old?.terminalsCheckedAt ?? 0;
    if (isDue(terminalsCheckedAt, REFRESH_TERMINALS_AFTER_MS)) {
      try {
        terminals = Object.fromEntries((await download('terminals')).map(raw => [
          String(raw?.id), { system: raw?.star_system_name || null, open: Number(raw?.is_available_live ?? 1) !== 0 },
        ]));
        terminalsCheckedAt = Date.now();
      } catch (err) {
        console.warn('[uex] Could not get the terminals:', err); // the prices are useful without them
      }
    }
    store({ checkedAt: Date.now(), rows, terminals, terminalsCheckedAt });
  } catch (err) {
    // Offline, or UEX is down. The saved prices stay in use.
    console.warn('[uex] Could not get the prices:', err);
    nextTryAt = Date.now() + RETRY_AFTER_MS;
  }
}

/** Also true for a time in the future, from when the computer's clock was wrong. */
function isDue(checkedAt: number, everyMs: number): boolean {
  const age = Date.now() - checkedAt;
  return age < 0 || age >= everyMs;
}

function bestOffers({ rows, terminals }: Saved): CommodityOffers[] {
  const byName = new Map<string, SellOffer[]>();
  for (const row of rows) {
    const terminal = terminals[row.terminalId];
    if (terminal && !terminal.open) continue;
    const offers = byName.get(row.commodity) ?? [];
    offers.push({ terminal: row.terminal, system: terminal?.system ?? null, price: row.price, reportedAt: row.reportedAt });
    byName.set(row.commodity, offers);
  }
  const isOld = (o: SellOffer) => Number(Date.now() - o.reportedAt > RECENT_MS);
  return [...byName]
    .map(([name, offers]) => ({
      name,
      offers: offers.sort((a, b) => isOld(a) - isOld(b) || b.price - a.price || b.reportedAt - a.reportedAt).slice(0, OFFERS_PER_COMMODITY),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The best places to sell each commodity. Answers at once with the saved prices, and downloads
 * newer ones in the background if those are old. Nothing is downloaded unless this is called.
 */
export async function getSellPrices(): Promise<SellPrices> {
  const setting = await db.get("SELECT value FROM settings WHERE key = 'sellPricesEnabled'");
  if (setting?.value === 'false') return { state: 'off', refreshing: false, checkedAt: null, commodities: [] };

  const data = load();
  if (!running && Date.now() >= nextTryAt && isDue(data?.checkedAt ?? 0, REFRESH_AFTER_MS)) {
    running = refresh().finally(() => { running = null; });
  }
  const refreshing = running !== null;
  if (!data) return { state: refreshing ? 'loading' : 'unavailable', refreshing, checkedAt: null, commodities: [] };
  return { state: 'ready', refreshing, checkedAt: data.checkedAt, commodities: bestOffers(data) };
}
