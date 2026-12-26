// The same file is in quantum-ledger/server/src/lib and quantum-org-server/src/lib. Change both.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { BLUEPRINT_KEYS } from './blueprintCategories';
import { findShip, toKey, type ShipType } from './ships';

// Ships and blueprints as listed by the Star Citizen Wiki, kept in the data folder. They are
// downloaded again at a start once they are a week old, or when someone has a ship or blueprint
// that isn't in them. The ships in ships.ts were checked by hand, so the wiki only adds to those.

const API = 'https://api.star-citizen.wiki/api';
const DAY_MS = 24 * 3_600_000;
const MAX_AGE_MS = 7 * DAY_MS;
/** An unknown name is only worth a download if the list is older than this. */
const MIN_AGE_MS = DAY_MS;
const RETRY_MS = 3_600_000;
/** How long a page waits for a download. After that it shows what is known, and the download goes on. */
const WAIT_MS = 5_000;
/** Raise this when more is kept of each entry, so that saved lists are downloaded again. */
const FORMAT = 2;

export interface CatalogueShip {
  name: string;
  slug: string;
  foci: string[];
  type: ShipType;
  cargo: number;
  crewMin: number | null;
  crewMax: number | null;
}

export type BlueprintCategory = 'armour' | 'weapon' | 'attachment' | 'ship_weapon' | 'ship_component' | 'ship_tool' | 'other';

export interface Material {
  name: string;
  quantity: number;
  unit: 'SCU' | 'pieces';
}

export interface CatalogueBlueprint {
  key: string;
  output_name: string;
  item_type: string;
  item_type_label: string;
  category: BlueprintCategory;
  craft_time_label: string;
  is_default: boolean;
  /** What it takes to craft one. */
  materials: Material[];
}

const text = (value: any): string => String(value?.en_EN ?? value ?? '').trim();

function typeFromWiki(foci: string[], type: string): ShipType {
  const words = `${foci.join(' ')} ${type}`.toLowerCase();
  if (/salvag/.test(words)) return 'salvage';
  if (/mining/.test(words)) return 'mining';
  if (/medic/.test(words)) return 'medical';
  if (/refuel|repair|recovery/.test(words)) return 'support';
  if (/racing/.test(words)) return 'racing';
  if (/multi|generalist|expedition|pathfinder|touring|exploration/.test(words)) return 'multi';
  const fights = /fighter|bomber|gun ?ship|combat|military|interdict|intercept|dropship|anti-|tank|frigate|corvette|destroyer/.test(words);
  const hauls = /freight|cargo/.test(words);
  if (fights && hauls) return 'multi';
  return fights ? 'combat' : hauls ? 'trading' : 'other';
}

function materialOf(raw: any): Material {
  const isPieces = raw?.quantity_scu == null;
  return { name: text(raw?.name), quantity: Number(isPieces ? raw?.quantity : raw.quantity_scu) || 0, unit: isPieces ? 'pieces' : 'SCU' };
}

function categoryOf(itemType: string): BlueprintCategory {
  if (/^Char_/.test(itemType)) return 'armour';
  if (itemType === 'WeaponPersonal') return 'weapon';
  if (itemType === 'WeaponAttachment') return 'attachment';
  if (/^(WeaponGun|WeaponDefensive|Missile|MissileLauncher|Bomb|BombLauncher|Turret|TurretBase)$/.test(itemType)) return 'ship_weapon';
  if (/^(PowerPlant|Cooler|Shield|Radar|QuantumDrive|JumpDrive)$/.test(itemType)) return 'ship_component';
  if (/^(WeaponMining|MiningModifier|Salvage\w+|TractorBeam|TowingBeam|DockingCollar|Container)$/.test(itemType)) return 'ship_tool';
  return 'other';
}

interface Saved<T> {
  format: number;
  fetchedAt: number;
  entries: T[];
  /** Names that weren't in the list when it was downloaded, so they don't cause another download. */
  missing: string[];
}

/** One of the wiki's lists. Does nothing until `start` is called, so tests never download anything. */
class WikiList<T> {
  private file: string | null = null;
  private saved: Saved<T> | null = null;
  private byKey = new Map<string, T>();
  private missing = new Set<string>();
  private asked = new Set<string>();
  private failedAt = 0;
  private download: Promise<void> | null = null;

  constructor(
    private readonly name: string,
    private readonly url: (page: number) => string,
    private readonly read: (raw: any) => T,
    private readonly keyOf: (name: string) => string,
    private readonly nameOf: (entry: T) => string,
  ) {}

  start(folder: string): void {
    this.file = path.join(folder, `wiki-${this.name}.json`);
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (saved.format === FORMAT && Array.isArray(saved.entries) && Array.isArray(saved.missing)) this.use(saved);
    } catch { /* not there yet, or cut short: downloaded again */ }
    this.refreshIfOld();
  }

  refreshIfOld(): void {
    if (this.age() >= MAX_AGE_MS) void this.refresh();
  }

  find = (name: string): T | null => this.byKey.get(this.keyOf(name)) ?? null;

  /** All entries. Waits for the first download, and throws if there is nothing to show. */
  async all(): Promise<T[]> {
    if (!this.saved) await this.refresh();
    if (!this.saved) throw new Error(`Could not get the list of ${this.name} from the Star Citizen Wiki`);
    return this.saved.entries;
  }

  /** Downloads the list again if any of these names is new. Never throws. */
  async lookUp(names: string[]): Promise<void> {
    const unknown = names.map(this.keyOf).filter(key => key && !this.byKey.has(key) && !this.missing.has(hash(key)));
    if (!unknown.length || (!this.download && this.age() < MIN_AGE_MS)) return;
    unknown.forEach(key => this.asked.add(key));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.refresh(), new Promise(resolve => { timer = setTimeout(resolve, WAIT_MS); })]);
    clearTimeout(timer);
  }

  private age(): number {
    const age = Date.now() - (this.saved?.fetchedAt ?? 0);
    return age < 0 ? Infinity : age; // the clock was wrong
  }

  private refresh(): Promise<void> {
    if (!this.file || Date.now() - this.failedAt < RETRY_MS) return Promise.resolve();
    this.download ??= this.fetchAll()
      .then(entries => this.store(entries), err => {
        this.failedAt = Date.now();
        console.error(`[wiki] Could not download the list of ${this.name}:`, err?.cause?.code ?? err?.message ?? err);
      })
      .finally(() => { this.download = null; });
    return this.download;
  }

  private async fetchAll(): Promise<T[]> {
    const entries: T[] = [];
    for (let page = 1, last = 1; page <= last; page++) {
      const res = await fetch(this.url(page), { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body: any = await res.json();
      if (!Array.isArray(body?.data)) throw new Error('an answer without a list');
      entries.push(...body.data.map(this.read).filter((entry: T) => this.nameOf(entry)));
      last = Math.min(Number(body.meta?.last_page ?? 1), 200);
    }
    // Rather an older list than one that lost most of its entries.
    if (!entries.length || entries.length < (this.saved?.entries.length ?? 0) / 2) throw new Error(`only ${entries.length} entries`);
    return entries;
  }

  private store(entries: T[]): void {
    const known = new Set(entries.map(entry => hash(this.keyOf(this.nameOf(entry)))));
    const missing = [...new Set([...this.missing, ...[...this.asked].map(hash)])].filter(key => !known.has(key));
    this.asked.clear();
    const saved = { format: FORMAT, fetchedAt: Date.now(), entries, missing: missing.slice(-5000) };
    this.use(saved);
    try {
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(saved));
      fs.renameSync(`${this.file}.tmp`, this.file!);
    } catch (err) {
      console.error(`[wiki] Could not save the list of ${this.name}:`, err);
    }
  }

  private use(saved: Saved<T>): void {
    this.saved = saved;
    this.missing = new Set(saved.missing);
    this.byKey = new Map(saved.entries.map(entry => [this.keyOf(this.nameOf(entry)), entry]));
  }
}

/** Members type names themselves, and the org server must not keep those once their data is deleted. */
const hash = (key: string) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);

const ships = new WikiList<CatalogueShip>(
  'ships',
  page => `${API}/shipmatrix/vehicles?page[number]=${page}&page[size]=100`,
  raw => {
    const foci = (Array.isArray(raw?.foci) ? raw.foci : []).map(text).filter(Boolean);
    return {
      name: text(raw?.name),
      slug: text(raw?.slug),
      foci,
      type: typeFromWiki(foci, text(raw?.type)),
      cargo: Number(raw?.cargo_capacity) || 0,
      crewMin: raw?.crew?.min ?? null,
      crewMax: raw?.crew?.max ?? null,
    };
  },
  toKey,
  ship => ship.name,
);

export const blueprintKey = (name: string) => name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

const blueprints = new WikiList<CatalogueBlueprint>(
  'blueprints',
  page => `${API}/blueprints?page=${page}&limit=100`,
  raw => {
    const itemType = String(raw?.output?.type ?? 'Unknown');
    return {
      key: String(raw?.key ?? ''),
      output_name: text(raw?.output_name),
      item_type: itemType,
      item_type_label: String(raw?.output?.type_label ?? 'Unknown'),
      category: categoryOf(itemType),
      craft_time_label: String(raw?.craft_time_label ?? ''),
      is_default: raw?.is_available_by_default === true,
      materials: (Array.isArray(raw?.ingredients) ? raw.ingredients : []).map(materialOf).filter((m: Material) => m.name && m.quantity > 0),
    };
  },
  blueprintKey,
  blueprint => blueprint.output_name,
);

export function startCatalogue(folder: string): void {
  ships.start(folder);
  blueprints.start(folder);
}

/** For a server that runs for months without a restart. */
export function refreshCatalogue(): void {
  ships.refreshIfOld();
  blueprints.refreshIfOld();
}

export const allShips = () => ships.all();
export const allBlueprints = () => blueprints.all();

export const lookUpShips = (names: string[]) => ships.lookUp(names.filter(name => !findShip(name)));
export const lookUpBlueprints = (names: string[]) => blueprints.lookUp(names);

/** The type to show. Someone may have picked one, and "other" is what a ship gets when nobody did. */
export const shipType = (ship: { name: string; type: string }): string =>
  ship.type !== 'other' ? ship.type : findShip(ship.name)?.type ?? ships.find(ship.name)?.type ?? 'other';

/** The cargo grid to show, or null if it isn't known. 0 means that nobody entered an amount. */
export const shipCargo = (ship: { name: string; scu_capacity?: number | null }): number | null =>
  ship.scu_capacity || (findShip(ship.name)?.scu ?? (ships.find(ship.name)?.cargo || null));

/** For when the wiki can't be reached and no list was ever saved, such as on a server without internet. */
const SHIPPED_CATEGORIES = new Map(Object.entries(BLUEPRINT_KEYS).flatMap(([category, keys]) =>
  keys.trim().split(/\s+/).map(key => [key, category as BlueprintCategory] as const)));

/**
 * The wiki has no blueprints for scopes and some other attachments, but their names say what they are,
 * such as "TS-25 Basara (2.5x Telescopic)" and "Tacit Suppressor2".
 */
const ATTACHMENT_NAME = /\(\d+(\.\d+)?x [a-z ]+\)$|\(\d+ cap\)$|\b(suppressor|compensator|stabilizer|flash hider)\s?\d?$|\b(flashlight|laser pointer)\b|\battachment$/i;

export const blueprintCategory = (name: string): BlueprintCategory =>
  blueprints.find(name)?.category ?? SHIPPED_CATEGORIES.get(blueprintKey(name)) ?? (ATTACHMENT_NAME.test(name.trim()) ? 'attachment' : 'other');
