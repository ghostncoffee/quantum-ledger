import fs from 'fs';
import path from 'path';
import readline from 'readline';
import { db } from '../db';
import { syncBlueprintDiscovery, syncBlueprintsBatch, type BlueprintDiscovery } from './clanSync';
import { matchDuePayouts, matchPayouts, requestPayoutMatch, savePayout } from './payouts';
import { fillInPlace, parsePlace, parseRefusal, parseTradeRequest, refuseTrade, REFUSED_WITHIN_S, saveTradeRequest, settleTrades, type Side } from './logTrades';
import { saveMissionAccepted, saveMissionEnded, saveMissionMarker } from './missions';

const LIVE = 'LIVE';

interface Skipped { missions: number; blueprints: number }

interface WatcherState {
  /** Which version of the game wrote this log. Null until its header says so. */
  environment: string | null;
  /** Missions and blueprints not saved because the log isn't from LIVE. */
  skipped: Skipped;
  /** Blueprints not saved because they are from before the last wipe. */
  beforeWipe: number;
  payoutsBeforeWipe: number;
  /** Where the player is, as far as the log says. */
  place: string | null;
  /** Trades since the player arrived, while the log hasn't named the place. */
  unplaced: number[];
  /** The latest trades, newest first, in case the terminal refuses them. */
  trades: { id: number; side: Side; ts: number }[];
  guidMap: Map<string, { debugName: string; generator: string; contractDefinitionId: string | null }>;
  active: Map<string, { guid: string; debugName: string; generator: string; startTs: number; contractDefinitionId: string | null }>;
  recentLifecycle: Array<{ trigger: 'accept' | 'complete'; guid: string; debugName: string; ts: number; contractDefinitionId: string | null }>;
}

const BLUEPRINT_CORRELATION_WINDOW_SEC = 5.0;

const PATTERN_TIMESTAMP = /^<([0-9T:\-.Z]+)>/;
const PATTERN_ENVIRONMENT = /\[Trace\] Environment:\s+([\w-]+)|--envtag='([\w-]+)'/;
/** "Branch: sc-alpha-4.4.0", which the game writes at every start. */
const PATTERN_VERSION = /> Branch: sc-alpha-(\d+(?:\.\d+)+)/;
const PATTERN_MARKER = /CreateMarker.*missionId \[([^\]]+)\].*generator name \[([^\]]+)\].*contract \[([^\]]+)\]/;
const PATTERN_MARKER_DEF_ID = /contractDefinitionId\[([^\]]+)\]/;
const PATTERN_ACCEPTED = /Added notification "Contract Accepted:\s*(.*?):? *" \[.*?MissionId: \[([^\]]+)\]/;
const PATTERN_END_MISSION = /<EndMission>.*MissionId\[([^\]]+)\].*CompletionType\[(\w+)\].*Reason\[([^\]]+)\]/;
const PATTERN_AWARDED = /Added notification "Awarded ([\d,]+) aUEC:? *" \[(\d+)\]/;
const PATTERN_BLUEPRINT = /Added notification "Received Blueprint: ([^:]+):/;

/** Drops the game's formatting tags, e.g. "Small Haul <EM4>[JS]*</EM4>". */
function cleanTitle(raw: string): string | null {
  return raw.replace(/<\/?EM\d*>/gi, '').replace(/\s+/g, ' ').trim() || null;
}

function parseLogTimestamp(line: string): number {
  const m = PATTERN_TIMESTAMP.exec(line);
  if (!m) return Date.now() / 1000;
  const raw = m[1].replace('Z', '+00:00');
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? Date.now() / 1000 : ms / 1000;
}

/**
 * Splits freshly read bytes into complete (non-blank) lines plus the byte count
 * consumed, holding back any unterminated trailing line so a half-written log
 * entry isn't parsed before its newline arrives. Exported for testing.
 */
export function splitCompleteLines(chunk: Buffer): { lines: string[]; consumedBytes: number } {
  const consumedBytes = chunk.lastIndexOf(0x0a) + 1;
  return {
    lines: chunk.toString('utf-8', 0, consumedBytes).split('\n').filter(l => l.trim()),
    consumedBytes,
  };
}

/**
 * The version of the game that wrote a log, from the header it writes at every
 * start: "[Trace] Environment:   PUB" and "--envtag='PUB'". PUB is LIVE; test
 * versions say PTU, EPTU or TECH-PREVIEW. The folder name is no evidence, since
 * players rename LIVE to test a new version without downloading it again.
 */
function parseEnvironment(line: string): string | null {
  const m = PATTERN_ENVIRONMENT.exec(line);
  if (!m) return null;
  const tag = (m[1] ?? m[2]).toUpperCase();
  return tag === 'PUB' ? LIVE : tag;
}

function createWatcherState(): WatcherState {
  return {
    environment: null,
    skipped: { missions: 0, blueprints: 0 },
    beforeWipe: 0,
    payoutsBeforeWipe: 0,
    place: null,
    unplaced: [],
    trades: [],
    guidMap: new Map(),
    active: new Map(),
    recentLifecycle: [],
  };
}

function recordMarker(state: WatcherState, guid: string, generator: string, contract: string, contractDefinitionId: string | null): boolean {
  if (state.guidMap.has(guid)) return false;
  state.guidMap.set(guid, { debugName: contract, generator, contractDefinitionId });
  return true;
}

function recordAccepted(state: WatcherState, guid: string, ts: number): void {
  const entry = state.guidMap.get(guid);
  if (!entry) return;
  state.active.set(guid, { guid, debugName: entry.debugName, generator: entry.generator, startTs: ts, contractDefinitionId: entry.contractDefinitionId });
  state.recentLifecycle.push({ trigger: 'accept', guid, debugName: entry.debugName, ts, contractDefinitionId: entry.contractDefinitionId });
  if (state.recentLifecycle.length > 32) state.recentLifecycle.shift();
}

function recordEnd(state: WatcherState, guid: string, completion: string, ts: number): void {
  const active = state.active.get(guid);
  if (active) state.active.delete(guid);
  const entry = state.guidMap.get(guid);
  if (completion === 'Complete') {
    const debugName = active?.debugName ?? entry?.debugName ?? '?';
    const contractDefinitionId = active?.contractDefinitionId ?? entry?.contractDefinitionId ?? null;
    state.recentLifecycle.push({ trigger: 'complete', guid, debugName, ts, contractDefinitionId });
    if (state.recentLifecycle.length > 32) state.recentLifecycle.shift();
  }
}

function correlateBlueprint(state: WatcherState, ts: number): (typeof state.recentLifecycle)[0] | null {
  let best: (typeof state.recentLifecycle)[0] | null = null;
  let bestDelta = BLUEPRINT_CORRELATION_WINDOW_SEC + 1.0;
  for (const e of state.recentLifecycle) {
    const delta = ts - e.ts;
    if (delta >= 0 && delta <= BLUEPRINT_CORRELATION_WINDOW_SEC && delta < bestDelta) {
      best = e;
      bestDelta = delta;
    }
  }
  return best;
}

/** Money only goes in a full wipe. One that took just blueprints, items or ships leaves old payouts valid. */
async function isBeforeFullWipe(ts: number): Promise<boolean> {
  const wipe = await db.get('SELECT MAX(wiped_at) AS at FROM wipes WHERE blueprints = 1 AND items = 1 AND ships = 1');
  return wipe?.at != null && ts * 1000 < Date.parse(wipe.at);
}

/** Without this, reading Game.log again would bring back what is from before a wipe. */
async function isBeforeWipe(ts: number): Promise<boolean> {
  const wipe = await db.get("SELECT value FROM settings WHERE key = 'lastWipeAt'");
  return wipe != null && ts * 1000 < Date.parse(wipe.value);
}

/**
 * - watched: the Game.log being followed.
 * - picked: a file the player chose to import.
 * - backup: an old log the app found by itself. Only its blueprints are saved, because
 *   its missions and trades could add money the player already counted.
 */
type LogSource = 'watched' | 'picked' | 'backup';

/** Whether the player removed this blueprint after they got it. A later one counts as new. */
async function wasRemoved(gameId: number, productName: string, discoveredAt: string): Promise<boolean> {
  return await db.get(
    'SELECT 1 AS yes FROM removed_blueprints WHERE game_id = ? AND product_name = ? AND removed_at > ?',
    [gameId, productName, discoveredAt]) != null;
}

/** Saves a trade at a commodity terminal, or takes it back when the terminal refused it. */
async function processTrade(line: string, state: WatcherState, gameId: number, ts: number): Promise<boolean> {
  const place = parsePlace(line);
  if (place !== undefined) {
    state.place = place;
    if (place && state.unplaced.length > 0) await fillInPlace(state.unplaced, place);
    state.unplaced = [];
    return true;
  }

  const request = parseTradeRequest(line);
  if (request) {
    if (await isBeforeFullWipe(ts)) return true;
    const id = await saveTradeRequest(gameId, ts, request, state.place);
    if (!state.place) state.unplaced.push(id);
    state.trades.unshift({ id, side: request.side, ts });
    if (state.trades.length > 8) state.trades.pop();
    return true;
  }

  const refused = parseRefusal(line);
  if (!refused) return false;
  // The latest one: a terminal answers before it takes the next request.
  const i = state.trades.findIndex(t => (refused === 'unknown' || t.side === refused) && ts >= t.ts && ts - t.ts <= REFUSED_WITHIN_S);
  if (i >= 0) await refuseTrade(state.trades.splice(i, 1)[0].id);
  return true;
}

/** Saves what a log line says. Returns the blueprint if the line added a new one. */
async function processLine(line: string, state: WatcherState, gameId: number, source: LogSource): Promise<BlueprintDiscovery | null> {
  const environment = parseEnvironment(line);
  if (environment) {
    state.environment = environment;
    return null;
  }
  // Progress on a test version doesn't carry over to LIVE, so nothing in its log counts.
  // Logs that don't say are skipped too, and the app shows that it did.
  if (state.environment !== LIVE) {
    if (PATTERN_BLUEPRINT.test(line)) state.skipped.blueprints++;
    else if (PATTERN_ACCEPTED.test(line)) state.skipped.missions++;
    return null;
  }

  const ts = parseLogTimestamp(line);
  const onlyBlueprints = source === 'backup';

  const markerMatch = PATTERN_MARKER.exec(line);
  if (markerMatch) {
    const defIdMatch = PATTERN_MARKER_DEF_ID.exec(line);
    const contractDefinitionId = defIdMatch ? defIdMatch[1] : null;
    if (recordMarker(state, markerMatch[1], markerMatch[2], markerMatch[3], contractDefinitionId) && !onlyBlueprints) {
      await saveMissionMarker(gameId, markerMatch[1], { debugName: markerMatch[3], generator: markerMatch[2], contractDefinitionId });
    }
    return null;
  }

  const acceptedMatch = PATTERN_ACCEPTED.exec(line);
  if (acceptedMatch) {
    const guid = acceptedMatch[2];
    recordAccepted(state, guid, ts);
    if (onlyBlueprints) return null;
    const marker = state.guidMap.get(guid); // some missions never get one
    await saveMissionAccepted(gameId, guid, ts, {
      title: cleanTitle(acceptedMatch[1]),
      debugName: marker?.debugName ?? null,
      generator: marker?.generator ?? null,
      contractDefinitionId: marker?.contractDefinitionId ?? null,
    });
    return null;
  }

  const endMatch = PATTERN_END_MISSION.exec(line);
  if (endMatch) {
    recordEnd(state, endMatch[1], endMatch[2], ts);
    if (onlyBlueprints) return null;
    await saveMissionEnded(gameId, endMatch[1], ts, endMatch[2]);
    requestPayoutMatch();
    return null;
  }

  const awardedMatch = PATTERN_AWARDED.exec(line);
  if (awardedMatch) {
    if (onlyBlueprints) return null;
    if (await isBeforeFullWipe(ts)) state.payoutsBeforeWipe++;
    else await savePayout(gameId, ts, Number(awardedMatch[2]), Number(awardedMatch[1].replace(/,/g, '')));
    return null;
  }

  if (!onlyBlueprints && await processTrade(line, state, gameId, ts)) return null;

  const blueprintMatch = PATTERN_BLUEPRINT.exec(line);
  if (blueprintMatch) {
    const productName = blueprintMatch[1].trim();
    const corr = correlateBlueprint(state, ts);
    const missionGuid = corr?.guid ?? null;
    const missionDebugName = corr?.debugName ?? null;
    const missionTrigger = corr?.trigger ?? null;
    const discoveredAt = new Date(ts * 1000).toISOString();
    if (await isBeforeWipe(ts)) {
      state.beforeWipe++;
      return null;
    }
    if (source !== 'picked' && await wasRemoved(gameId, productName, discoveredAt)) return null;
    // The unique index treats NULLs as different, so it can't catch a repeated
    // blueprint that has no mission. IS compares them as equal.
    const result = await db.run(
      `INSERT OR IGNORE INTO blueprints (game_id, product_name, mission_guid, mission_debug_name, mission_trigger, discovered_at)
       SELECT ?, ?, ?, ?, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM blueprints
         WHERE game_id = ? AND product_name = ? AND mission_guid IS ? AND mission_trigger IS ?
       )`,
      [gameId, productName, missionGuid, missionDebugName, missionTrigger, discoveredAt,
       gameId, productName, missionGuid, missionTrigger]
    );
    if (result.rowsAffected > 0) return { productName, missionGuid, missionDebugName, missionTrigger, discoveredAt };
  }
  return null;
}

async function processLineAndSync(line: string, state: WatcherState, gameId: number): Promise<void> {
  const discovery = await processLine(line, state, gameId, 'watched');
  if (discovery) void syncBlueprintDiscovery(discovery);
}

const toSyncEntry = (d: BlueprintDiscovery) => ({
  product_name: d.productName, mission_trigger: d.missionTrigger, discovered_at: d.discoveredAt,
});

export interface LogImportCounts {
  missions: number;
  blueprints: number;
  environment: string | null;
  skipped: Skipped;
  beforeWipe: number;
  payoutsBeforeWipe: number;
  /** Payouts added to income, and matched ones left out because they may be logged by hand. */
  payouts: { added: number; held: number };
  /** New trades at commodity terminals, and how many of them were recorded on a run. */
  trades: { found: number; added: number };
}

/** Saves the missions, trades and blueprints from one log file's lines, and counts the new ones. */
export async function importLogLines(gameId: number, lines: string[]): Promise<LogImportCounts> {
  const countMissions = async () =>
    Number((await db.get('SELECT COUNT(*) AS c FROM missions WHERE game_id = ?', [gameId]))?.c ?? 0);

  const countTrades = async () =>
    Number((await db.get('SELECT COUNT(*) AS c FROM log_trades WHERE game_id = ?', [gameId]))?.c ?? 0);

  const before = await countMissions();
  const tradesBefore = await countTrades();
  const state = createWatcherState();
  const discoveries: BlueprintDiscovery[] = [];
  for (const line of lines) {
    const discovery = await processLine(line, state, gameId, 'picked');
    if (discovery) discoveries.push(discovery);
  }
  if (discoveries.length > 0) {
    void syncBlueprintsBatch(discoveries.map(toSyncEntry));
  }
  return {
    missions: (await countMissions()) - before,
    blueprints: discoveries.length,
    environment: state.environment,
    skipped: state.skipped,
    beforeWipe: state.beforeWipe,
    payoutsBeforeWipe: state.payoutsBeforeWipe,
    payouts: await matchPayouts(gameId),
    trades: { found: (await countTrades()) - tradesBefore, added: await settleTrades(gameId) },
  };
}

// ─── Watching the log ────────────────────────────────────────────────────────

const POLL_MS = 2_000;
const READ_CHUNK_BYTES = 16 * 1024 * 1024;
/** Enough of the first line to include its timestamp, which differs for every game start. */
const HEAD_BYTES = 64;

const INSTALL_FOLDERS = [
  'C:\\Program Files\\Roberts Space Industries\\StarCitizen',
  'C:\\Program Files (x86)\\Roberts Space Industries\\StarCitizen',
];

function modifiedAt(file: string): number | null {
  try {
    const stats = fs.statSync(file);
    return stats.isFile() ? stats.mtimeMs : null;
  } catch {
    return null;
  }
}

/** The log itself, or the most recently written Game.log in a folder or its direct subfolders. */
function newestLog(location: string): string | null {
  if (modifiedAt(location) !== null) return location;
  let folders: string[];
  try {
    folders = fs.readdirSync(location, { withFileTypes: true })
      .filter(e => e.isDirectory() || e.isSymbolicLink())
      .map(e => path.join(location, e.name));
  } catch {
    return null; // doesn't exist
  }
  let newest: { file: string; at: number } | null = null;
  for (const folder of [location, ...folders]) {
    const file = path.join(folder, 'Game.log');
    const at = modifiedAt(file);
    if (at !== null && (!newest || at > newest.at)) newest = { file, at };
  }
  return newest?.file ?? null;
}

function findGameLog(configuredPath?: string): string | null {
  const locations = [...INSTALL_FOLDERS];
  if (configuredPath) {
    const configured = path.resolve(configuredPath);
    const folder = path.basename(configured).toLowerCase() === 'game.log' ? path.dirname(configured) : configured;
    // The folder next to it covers a LIVE folder that was renamed to PTU for now.
    locations.unshift(configured, path.dirname(folder));
  }
  for (const location of locations) {
    const found = newestLog(location);
    if (found) return found;
  }
  return null;
}

interface BackupLog { file: string; name: string; size: number; at: number }

/**
 * The old logs the game keeps: at every start it moves the last Game.log to "logbackups" next
 * to it. The folders beside it count too, in case the player last started a test version.
 */
function findBackups(logPath: string): BackupLog[] {
  const folder = path.dirname(logPath);
  const install = path.dirname(folder);
  const folders = new Set([folder]);
  try {
    for (const e of fs.readdirSync(install, { withFileTypes: true })) {
      if (e.isDirectory() || e.isSymbolicLink()) folders.add(path.join(install, e.name));
    }
  } catch { /* not readable, so only the log's own folder */ }

  const found: BackupLog[] = [];
  for (const f of folders) {
    const backups = path.join(f, 'logbackups');
    let names: string[];
    try { names = fs.readdirSync(backups); } catch { continue; } // has none
    for (const name of names) {
      if (!name.toLowerCase().endsWith('.log')) continue;
      const file = path.join(backups, name);
      try {
        const stats = fs.statSync(file);
        if (stats.isFile()) found.push({ file, name, size: stats.size, at: stats.mtimeMs });
      } catch { /* deleted just now */ }
    }
  }
  return found.sort((a, b) => a.at - b.at);
}

export interface PlayedVersion {
  version: string;
  /** When it was first started, as far as the logs go back. */
  since: string;
}

/** Enough of a log to hold what the game says about itself at the start. */
const HEADER_BYTES = 256 * 1024;

/** The LIVE versions of the game in the player's logs, newest first. Reads only the start of each log. */
async function findVersions(logPath: string): Promise<PlayedVersion[]> {
  const since = new Map<string, number>();
  for (const file of [logPath, ...findBackups(logPath).map(l => l.file)]) {
    let header: string;
    try {
      const handle = await fs.promises.open(file, 'r');
      try {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEADER_BYTES), 0, HEADER_BYTES, 0);
        header = buffer.toString('utf-8', 0, bytesRead);
      } finally {
        await handle.close();
      }
    } catch { continue; } // moved or deleted just now
    const version = PATTERN_VERSION.exec(header)?.[1];
    if (!version || parseEnvironment(header) !== LIVE || !PATTERN_TIMESTAMP.test(header)) continue;
    since.set(version, Math.min(since.get(version) ?? Infinity, parseLogTimestamp(header)));
  }
  return [...since]
    .sort((a, b) => b[1] - a[1])
    .map(([version, ts]) => ({ version, since: new Date(ts * 1000).toISOString() }));
}

export interface BackupStatus {
  /** Old logs still to be read. */
  left: number;
  /** Blueprints added from old logs since the app started. */
  blueprints: number;
}

export interface LogStatus {
  /** The Game.log being read, or null when none was found. */
  path: string | null;
  /** LIVE, PTU, EPTU and so on, or null when the log doesn't say. */
  environment: string | null;
  /** Found in this log but not saved, because it isn't from LIVE. */
  skipped: Skipped;
  backups: BackupStatus;
}

/**
 * Follows Game.log by checking it every few seconds. It holds nothing open in
 * between: a file system watcher would lose track when the folder is renamed,
 * and could stop Windows from renaming it at all.
 */
export class LogMonitor {
  private logPath: string | null = null;
  private state = createWatcherState();
  private lastPosition = 0;
  private head: Buffer = Buffer.alloc(0);
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private backups: BackupStatus = { left: 0, blueprints: 0 };
  private backupQueue: Promise<void> = Promise.resolve();

  constructor(private readonly gameId: number, private readonly configuredPath?: string) {}

  async start(): Promise<void> {
    await this.poll();
    if (!this.logPath) console.log('[LogMonitor] Game.log not found yet');
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  status(): LogStatus {
    return { path: this.logPath, environment: this.state.environment, skipped: this.state.skipped, backups: this.backups };
  }

  private async poll(): Promise<void> {
    try {
      const found = findGameLog(this.configuredPath);
      if (found !== this.logPath) {
        if (found) console.log(`[LogMonitor] Reading ${found}`);
        this.startOver(found);
        this.importBackups();
      }
      if (found) await this.readNew(found);
      await settleTrades(this.gameId);
      await matchDuePayouts(this.gameId);
    } catch (err) {
      console.error('[LogMonitor] Error reading log:', err);
    }
    if (!this.stopped) this.timer = setTimeout(() => void this.poll(), POLL_MS);
  }

  /** Reads the old logs that weren't read before, in the background. Never throws. */
  importBackups(): void {
    this.backupQueue = this.backupQueue
      .then(() => this.readBackups())
      .catch(err => console.error('[LogMonitor] Error reading old logs:', err))
      .then(() => { this.backups.left = 0; });
  }

  private async readBackups(): Promise<void> {
    if (!this.logPath || this.stopped) return;
    // Matched by name and size: the folder's name can change, and a copy the game was still writing grows.
    const key = (name: string, size: number) => `${size} ${name}`;
    const done = new Set((await db.all('SELECT name, size FROM read_logs WHERE game_id = ?', [this.gameId]))
      .map(r => key(r.name, Number(r.size))));
    const logs = findBackups(this.logPath).filter(l => !done.has(key(l.name, l.size)));
    if (logs.length === 0) return;

    console.log(`[LogMonitor] Reading ${logs.length} old log(s)`);
    this.backups.left = logs.length;
    const discoveries: BlueprintDiscovery[] = [];
    try {
      for (const log of logs) {
        try {
          await this.readBackup(log, discoveries);
        } catch (err) {
          console.error(`[LogMonitor] Could not read ${log.file}:`, err); // tried again at the next start
        }
        if (this.stopped) return;
        this.backups.left--;
      }
    } finally {
      // Together, because the org server limits how often an app can upload.
      for (let i = 0; i < discoveries.length; i += 1000) {
        await syncBlueprintsBatch(discoveries.slice(i, i + 1000).map(toSyncEntry));
      }
    }
  }

  private async readBackup(log: BackupLog, discoveries: BlueprintDiscovery[]): Promise<void> {
    const state = createWatcherState();
    const input = fs.createReadStream(log.file);
    try {
      for await (const line of readline.createInterface({ input, crlfDelay: Infinity })) {
        if (this.stopped) return;
        const discovery = await processLine(line, state, this.gameId, 'backup');
        if (discovery) {
          discoveries.push(discovery);
          this.backups.blueprints++;
        }
      }
    } finally {
      input.destroy();
    }
    // A later version of the app may know how to tell where these are from.
    if (!state.environment && state.skipped.blueprints > 0) return;
    await db.run('INSERT OR IGNORE INTO read_logs (game_id, name, size) VALUES (?, ?, ?)', [this.gameId, log.name, log.size]);
  }

  private startOver(logPath: string | null): void {
    this.logPath = logPath;
    this.state = createWatcherState();
    this.lastPosition = 0;
    this.head = Buffer.alloc(0);
  }

  private async readNew(logPath: string): Promise<void> {
    const fd = fs.openSync(logPath, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      // Every game start writes a new Game.log, possibly from another version. A
      // different first line shows that even when the new file is already longer.
      const head = readBytes(fd, 0, HEAD_BYTES);
      if (size < this.lastPosition || !head.subarray(0, this.head.length).equals(this.head)) this.startOver(logPath);
      this.head = head;

      while (!this.stopped && this.lastPosition < size) {
        const chunk = readBytes(fd, this.lastPosition, Math.min(size - this.lastPosition, READ_CHUNK_BYTES));
        const { lines, consumedBytes } = splitCompleteLines(chunk);
        if (consumedBytes === 0) break;
        for (const line of lines) {
          if (this.stopped) return;
          await processLineAndSync(line, this.state, this.gameId);
        }
        this.lastPosition += consumedBytes;
      }
    } finally {
      fs.closeSync(fd);
    }
  }
}

function readBytes(fd: number, position: number, length: number): Buffer {
  const buf = Buffer.alloc(length);
  return buf.subarray(0, fs.readSync(fd, buf, 0, length, position));
}

let monitor: LogMonitor | null = null;

export async function startLogMonitor(gameId: number, logPath?: string): Promise<void> {
  monitor?.stop();
  monitor = new LogMonitor(gameId, logPath);
  await monitor.start();
}

export function stopLogMonitor(): void {
  monitor?.stop();
  monitor = null;
}

/** Call when old logs may have something new to give, such as after a wipe was undone. */
export function importLogBackups(): void {
  monitor?.importBackups();
}

export async function playedVersions(): Promise<PlayedVersion[]> {
  const { path: logPath } = logStatus();
  return logPath ? findVersions(logPath) : [];
}

export function logStatus(): LogStatus {
  return monitor?.status() ?? { path: null, environment: null, skipped: { missions: 0, blueprints: 0 }, backups: { left: 0, blueprints: 0 } };
}

/** The test version the game was last started as, or null for LIVE or when the log doesn't say. */
export function testVersion(): string | null {
  const { environment } = logStatus();
  return environment === LIVE ? null : environment;
}
