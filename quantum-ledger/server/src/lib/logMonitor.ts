import fs from 'fs';
import path from 'path';
import { db } from '../db';
import { syncBlueprintDiscovery, syncBlueprintsBatch, type BlueprintDiscovery } from './clanSync';
import { saveMissionAccepted, saveMissionEnded, saveMissionMarker } from './missions';

interface WatcherState {
  guidMap: Map<string, { debugName: string; generator: string; contractDefinitionId: string | null }>;
  active: Map<string, { guid: string; debugName: string; generator: string; startTs: number; contractDefinitionId: string | null }>;
  recentLifecycle: Array<{ trigger: 'accept' | 'complete'; guid: string; debugName: string; ts: number; contractDefinitionId: string | null }>;
}

const BLUEPRINT_CORRELATION_WINDOW_SEC = 5.0;

const PATTERN_TIMESTAMP = /^<([0-9T:\-.Z]+)>/;
const PATTERN_MARKER = /CreateMarker.*missionId \[([^\]]+)\].*generator name \[([^\]]+)\].*contract \[([^\]]+)\]/;
const PATTERN_MARKER_DEF_ID = /contractDefinitionId\[([^\]]+)\]/;
const PATTERN_ACCEPTED = /Added notification "Contract Accepted:\s*(.*?):? *" \[.*?MissionId: \[([^\]]+)\]/;
const PATTERN_END_MISSION = /<EndMission>.*MissionId\[([^\]]+)\].*CompletionType\[(\w+)\].*Reason\[([^\]]+)\]/;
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
 * Splits a freshly-read tail chunk into complete (non-blank) lines plus the
 * byte count consumed, holding back any unterminated trailing line so a
 * half-written log entry isn't parsed before its newline arrives. Exported for testing.
 */
export function splitCompleteLines(chunk: string): { lines: string[]; consumedBytes: number } {
  const lastNl = chunk.lastIndexOf('\n');
  if (lastNl === -1) return { lines: [], consumedBytes: 0 };
  const complete = chunk.slice(0, lastNl);
  return {
    lines: complete.split('\n').filter(l => l.trim()),
    consumedBytes: Buffer.byteLength(complete + '\n', 'utf-8'),
  };
}

function createWatcherState(): WatcherState {
  return {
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

/** Saves what a log line says. Returns the blueprint if the line added a new one. */
async function processLine(line: string, state: WatcherState, gameId: number): Promise<BlueprintDiscovery | null> {
  const ts = parseLogTimestamp(line);

  const markerMatch = PATTERN_MARKER.exec(line);
  if (markerMatch) {
    const defIdMatch = PATTERN_MARKER_DEF_ID.exec(line);
    const contractDefinitionId = defIdMatch ? defIdMatch[1] : null;
    if (recordMarker(state, markerMatch[1], markerMatch[2], markerMatch[3], contractDefinitionId)) {
      await saveMissionMarker(gameId, markerMatch[1], { debugName: markerMatch[3], generator: markerMatch[2], contractDefinitionId });
    }
    return null;
  }

  const acceptedMatch = PATTERN_ACCEPTED.exec(line);
  if (acceptedMatch) {
    const guid = acceptedMatch[2];
    recordAccepted(state, guid, ts);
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
    await saveMissionEnded(gameId, endMatch[1], ts, endMatch[2]);
    return null;
  }

  const blueprintMatch = PATTERN_BLUEPRINT.exec(line);
  if (blueprintMatch) {
    const productName = blueprintMatch[1].trim();
    const corr = correlateBlueprint(state, ts);
    const missionGuid = corr?.guid ?? null;
    const missionDebugName = corr?.debugName ?? null;
    const missionTrigger = corr?.trigger ?? null;
    const discoveredAt = new Date(ts * 1000).toISOString();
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
  const discovery = await processLine(line, state, gameId);
  if (discovery) void syncBlueprintDiscovery(discovery);
}

/** Saves the missions and blueprints from one log file's lines, and counts the new ones. */
export async function importLogLines(gameId: number, lines: string[]): Promise<{ missions: number; blueprints: number }> {
  const countMissions = async () =>
    Number((await db.get('SELECT COUNT(*) AS c FROM missions WHERE game_id = ?', [gameId]))?.c ?? 0);

  const before = await countMissions();
  const state = createWatcherState();
  const discoveries: BlueprintDiscovery[] = [];
  for (const line of lines) {
    const discovery = await processLine(line, state, gameId);
    if (discovery) discoveries.push(discovery);
  }
  if (discoveries.length > 0) {
    void syncBlueprintsBatch(discoveries.map(d => ({
      product_name: d.productName, mission_trigger: d.missionTrigger, discovered_at: d.discoveredAt,
    })));
  }
  return { missions: (await countMissions()) - before, blueprints: discoveries.length };
}

export class LogMonitor {
  private logPath: string | null = null;
  private watcherId: ReturnType<typeof fs.watch> | null = null;
  private gameId: number | null = null;
  private state: WatcherState | null = null;
  private lastPosition = 0;
  private isProcessing = false;

  private resolveGameLogPath(candidate: string): string | null {
    try {
      const resolved = path.resolve(candidate);
      const stats = fs.statSync(resolved);
      if (stats.isFile()) {
        return resolved;
      }
      if (stats.isDirectory()) {
        const candidates = [
          path.join(resolved, 'LIVE', 'Game.log'),
          path.join(resolved, 'PTU', 'Game.log'),
          path.join(resolved, 'Game.log'),
        ];
        for (const p of candidates) {
          if (fs.existsSync(p) && fs.statSync(p).isFile()) {
            return p;
          }
        }
      }
    } catch {
      // ignore invalid path
    }
    return null;
  }

  async initialize(gameId: number, configuredPath?: string): Promise<void> {
    this.gameId = gameId;
    this.state = createWatcherState();

    if (configuredPath) {
      const resolved = this.resolveGameLogPath(configuredPath);
      if (resolved) {
        this.logPath = resolved;
      } else {
        console.log(`[LogMonitor] Configured path not valid: ${configuredPath}`);
      }
    }

    if (!this.logPath) {
      const commonPaths = [
        'C:\\Program Files\\Roberts Space Industries\\StarCitizen\\LIVE\\Game.log',
        'C:\\Program Files (x86)\\Roberts Space Industries\\StarCitizen\\LIVE\\Game.log',
      ];
      for (const p of commonPaths) {
        try {
          if (fs.existsSync(p)) {
            this.logPath = p;
            break;
          }
        } catch {
          // Continue
        }
      }
    }

    if (!this.logPath) {
      console.log('[LogMonitor] Game.log not found in common paths or configured install directory');
      return;
    }

    console.log(`[LogMonitor] Watching Game.log at ${this.logPath}`);
    await this.replayExistingLog();
    this.startWatching();
  }

  private async replayExistingLog(): Promise<void> {
    if (!this.logPath || !this.state || !this.gameId) return;

    try {
      const content = fs.readFileSync(this.logPath, 'utf-8');
      const lines = content.split('\n');
      for (const line of lines) {
        if (line) {
          await processLineAndSync(line, this.state, this.gameId);
        }
      }
      this.lastPosition = Buffer.byteLength(content, 'utf-8');
      console.log('[LogMonitor] Replayed existing Game.log');
    } catch (err) {
      console.error('[LogMonitor] Error replaying log:', err);
    }
  }

  private startWatching(): void {
    if (!this.logPath) return;

    try {
      this.watcherId = fs.watch(this.logPath, async () => {
        if (this.isProcessing) return;
        this.isProcessing = true;
        try {
          await this.processTail();
        } finally {
          this.isProcessing = false;
        }
      });
      console.log('[LogMonitor] Started watching Game.log');
    } catch (err) {
      console.error('[LogMonitor] Error starting watcher:', err);
    }
  }

  private async processTail(): Promise<void> {
    if (!this.logPath || !this.state || !this.gameId) return;

    try {
      const size = fs.statSync(this.logPath).size;
      if (size < this.lastPosition) this.lastPosition = 0; // log rotated/truncated (SC restart) — replay from the top
      if (size <= this.lastPosition) return;

      // Read only the appended bytes instead of re-reading the whole file each event.
      const fd = fs.openSync(this.logPath, 'r');
      let chunk: string;
      try {
        const buf = Buffer.alloc(size - this.lastPosition);
        fs.readSync(fd, buf, 0, buf.length, this.lastPosition);
        chunk = buf.toString('utf-8');
      } finally {
        fs.closeSync(fd);
      }

      const { lines, consumedBytes } = splitCompleteLines(chunk);
      for (const line of lines) {
        await processLineAndSync(line, this.state, this.gameId);
      }
      this.lastPosition += consumedBytes;
      // ponytail: utf-8 read at a byte offset; SC logs are ASCII so a multibyte char split won't happen
    } catch (err) {
      console.error('[LogMonitor] Error processing tail:', err);
    }
  }

  stop(): void {
    if (this.watcherId) {
      this.watcherId.close();
      this.watcherId = null;
      console.log('[LogMonitor] Stopped watching Game.log');
    }
  }
}

let monitor: LogMonitor | null = null;

export async function startLogMonitor(gameId: number, logPath?: string): Promise<void> {
  if (monitor) {
    monitor.stop();
  }
  monitor = new LogMonitor();
  await monitor.initialize(gameId, logPath);
}

export function stopLogMonitor(): void {
  if (monitor) {
    monitor.stop();
    monitor = null;
  }
}
