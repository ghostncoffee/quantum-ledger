import { randomUUID } from 'crypto';
import { db } from '../db';
import { OLD_IN_GAME } from './wipe';

export interface ClanSyncConfig {
  handle: string;
  serverUrl: string;
  serverId: string;
  authToken: string;
}

export interface BlueprintDiscovery {
  productName: string;
  missionGuid: string | null;
  missionDebugName: string | null;
  missionTrigger: string | null;
  discoveredAt: string;
}

export interface BlueprintSyncEntry {
  product_name: string;
  mission_trigger: string | null;
  discovered_at: string | null;
}

export interface SessionUpload {
  session_type: string;
  occurred_at: string;
  data: Record<string, unknown>;
}

export interface HangarShip {
  name: string;
  nickname?: string | null;
  type: string;
  scu_capacity?: number | null;
}

const CLAN_SYNC_KEYS = ['clanSyncEnabled', 'clanHandle', 'clanServerUrl', 'clanServerId', 'clanAuthToken'] as const;

async function loadClanSyncConfig(): Promise<ClanSyncConfig | null> {
  const rows = await db.all(
    `SELECT key, value FROM settings WHERE key IN (${CLAN_SYNC_KEYS.map(() => '?').join(',')})`,
    [...CLAN_SYNC_KEYS]
  );
  const map: Record<string, string> = {};
  for (const row of rows as any[]) map[row.key] = row.value;

  if (map.clanSyncEnabled !== 'true') return null;

  const handle = (map.clanHandle ?? '').trim();
  const serverUrl = (map.clanServerUrl ?? '').trim();
  const serverId = (map.clanServerId ?? '').trim();
  const authToken = (map.clanAuthToken ?? '').trim();
  if (!handle || !serverUrl || !serverId || !authToken) return null;

  return { handle, serverUrl, serverId, authToken };
}

/**
 * Verifies a clan-data-server is reachable at serverUrl, that it identifies
 * itself with the expected serverId, and that authToken is accepted — before
 * we persist credentials and start sending data to it.
 */
export async function testClanConnection(
  serverUrl: string,
  serverId: string,
  authToken: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  let health: any;
  try {
    const res = await fetch(`${serverUrl}/api/health`);
    if (!res.ok) return { ok: false, error: `Server responded with HTTP ${res.status} — check the Server URL` };
    health = await res.json();
  } catch {
    return { ok: false, error: 'Could not reach the server — check the Server URL' };
  }

  if (!health?.ok || health?.serverId !== serverId) {
    return { ok: false, error: 'That server reported a different Server ID — double check the URL and ID match' };
  }

  try {
    const res = await fetch(`${serverUrl}/api/members?limit=1`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.status === 401) return { ok: false, error: 'The server rejected the Auth Token' };
    if (!res.ok) return { ok: false, error: `Server responded with HTTP ${res.status} while checking the Auth Token` };
  } catch {
    return { ok: false, error: 'Could not reach the server while checking the Auth Token' };
  }

  return { ok: true };
}

/** 'invalid' means the server will never accept it, so sending it again can't help. */
type UploadResult = 'sent' | 'invalid' | 'failed';

async function upload(config: ClanSyncConfig, kind: 'session' | 'blueprints', body: object): Promise<UploadResult> {
  try {
    const res = await fetch(`${config.serverUrl}/api/upload/${kind}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.authToken}`,
      },
      body: JSON.stringify({ username: config.handle, ...body }),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return 'sent';
    console.error(`[clan-sync] ${kind} upload rejected (HTTP ${res.status})`);
    return res.status === 400 || res.status === 413 ? 'invalid' : 'failed';
  } catch (err) {
    console.error(`[clan-sync] ${kind} upload failed`, err);
    return 'failed';
  }
}

const pushBlueprints = (config: ClanSyncConfig, blueprints: BlueprintSyncEntry[]) =>
  upload(config, 'blueprints', {
    blueprints: blueprints.map(({ product_name, mission_trigger, discovered_at }) => ({ product_name, mission_trigger, discovered_at })),
  });

const PROXY_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes — matches client staleTime
interface ProxyCache<T> { data: T; fetchedAt: number }
let blueprintsCache: ProxyCache<any[]> | null = null;

/**
 * Fetches all blueprints known to the clan server, with which members have each one.
 * Returns null when clan sync is not configured. Results are cached for 5 minutes
 * so burst requests from the client don't hammer the clan server.
 */
export async function fetchClanBlueprints(): Promise<any[] | null> {
  const config = await loadClanSyncConfig();
  if (!config) return null;

  if (blueprintsCache && Date.now() - blueprintsCache.fetchedAt < PROXY_CACHE_TTL_MS) {
    return blueprintsCache.data;
  }

  const res = await fetch(`${config.serverUrl}/api/blueprints`, {
    headers: { Authorization: `Bearer ${config.authToken}` },
  });
  if (!res.ok) throw new Error(`Org server responded with HTTP ${res.status}`);
  const body: any = await res.json();
  const data = Array.isArray(body) ? body : [];
  blueprintsCache = { data, fetchedAt: Date.now() };
  return data;
}

/**
 * Fetches the member list from the clan server. Returns null when clan sync
 * is not configured, throws on network/auth errors. Not cached: it only runs when
 * the user asks for the list, and they expect a current one.
 */
export async function fetchClanMembers(): Promise<any[] | null> {
  const config = await loadClanSyncConfig();
  if (!config) return null;

  const res = await fetch(`${config.serverUrl}/api/members?limit=200`, {
    headers: { Authorization: `Bearer ${config.authToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Org server responded with HTTP ${res.status}`);
  const body: any = await res.json();
  return Array.isArray(body) ? body : [];
}

// ─── Sessions and blueprints that still have to be sent ──────────────────────
// Each one is saved here first and removed once the server has it, so that it survives the
// server being away and an app restart. The server ignores a session it already has.

const BLUEPRINTS_PER_UPLOAD = 1000;

/** Saves uploads and sends them with anything else that is waiting. Never throws. No-ops when clan sync isn't configured. */
async function queueUploads(kind: 'session' | 'blueprint', payloads: object[]): Promise<void> {
  try {
    if (payloads.length === 0 || !await loadClanSyncConfig()) return;
    await db.batch(payloads.map(payload => ({
      sql: 'INSERT INTO unsent_uploads (kind, payload) VALUES (?, ?)',
      args: [kind, JSON.stringify(payload)],
    })));
  } catch (err) {
    console.error(`[clan-sync] could not queue ${kind} upload`, err);
    return;
  }
  await flushUploads();
}

/** Sends a completed activity session to the clan server, now or once it is reachable. */
export const syncSession = (session: SessionUpload): Promise<void> => queueUploads('session', [session]);

/** Sends blueprints to the clan server's blueprint index, now or once it is reachable. */
export const syncBlueprintsBatch = (blueprints: BlueprintSyncEntry[]): Promise<void> =>
  queueUploads('blueprint', blueprints.map(({ product_name, mission_trigger, discovered_at }) =>
    ({ product_name, mission_trigger, discovered_at })));

/** Single-discovery convenience wrapper used by the log monitor. */
export const syncBlueprintDiscovery = (blueprint: BlueprintDiscovery): Promise<void> =>
  syncBlueprintsBatch([{
    product_name: blueprint.productName,
    mission_trigger: blueprint.missionTrigger,
    discovered_at: blueprint.discoveredAt,
  }]);

/** What is waiting was meant for the org that was set up at the time, so another org must not get it. */
export const forgetUnsentUploads = () => db.run('DELETE FROM unsent_uploads');

/** Stops at the first failure, so a server that is away gets one request per try. Returns false when it has to be tried again. */
async function sendUnsentUploads(config: ClanSyncConfig): Promise<boolean> {
  const rows = await db.all('SELECT id, kind, payload FROM unsent_uploads ORDER BY id');
  const send = async (batch: any[], push: () => Promise<UploadResult>): Promise<boolean> => {
    if (await push() === 'failed') return false;
    await db.run('DELETE FROM unsent_uploads WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(batch.map(r => r.id))]);
    return true;
  };

  const blueprints = rows.filter(r => r.kind === 'blueprint');
  for (let i = 0; i < blueprints.length; i += BLUEPRINTS_PER_UPLOAD) {
    const batch = blueprints.slice(i, i + BLUEPRINTS_PER_UPLOAD);
    if (!await send(batch, () => pushBlueprints(config, batch.map(r => JSON.parse(r.payload))))) return false;
  }
  for (const row of rows.filter(r => r.kind === 'session')) {
    if (!await send([row], () => upload(config, 'session', JSON.parse(row.payload)))) return false;
  }
  return true;
}

/**
 * Pushes the full ship list to the clan server so it can show each member's
 * hangar. Replaces whatever was previously stored for this handle.
 * Returns false when the push should be tried again later.
 */
async function pushHangar(config: ClanSyncConfig, ships: HangarShip[]): Promise<boolean> {
  try {
    const res = await fetch(`${config.serverUrl}/api/upload/hangar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.authToken}`,
      },
      body: JSON.stringify({
        username: config.handle,
        ships: ships.map(s => ({
          name: s.name,
          nickname: s.nickname ?? null,
          type: s.type,
          scu_capacity: s.scu_capacity ?? null,
        })),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (res.ok) return true;
    console.error(`[clan-sync] hangar sync rejected (HTTP ${res.status})`);
    // 400 means the ship list itself is invalid, so resending it can't help.
    return res.status === 400;
  } catch (err) {
    console.error('[clan-sync] hangar sync failed', err);
    return false;
  }
}

// ─── The org's wipe ──────────────────────────────────────────────────────────
// After a game wipe, an officer can clear the org server's blueprints and ships. It can't tell
// which ships were bought in game, because that is never sent. So it clears them all, and every
// app sends its own again, without the in-game ones from before the wipe.

export interface OrgWipe {
  id: string;
  blueprintsBefore: string | null;
  shipsBefore: string | null;
}

const ORG_WIPE_KEY = 'clanWipe';
/** The id of the org wipe the player has dealt with here. Their ships are then complete again. */
const ORG_WIPE_SETTLED_KEY = 'clanWipeSettled';
const ORG_WIPE_CHECK_MS = 5 * 60_000;

async function loadOrgWipe(): Promise<{ wipe: OrgWipe | null; settled: boolean }> {
  const value = async (key: string) => (await db.get('SELECT value FROM settings WHERE key = ?', [key]))?.value;
  const saved = await value(ORG_WIPE_KEY);
  const wipe: OrgWipe | null = saved ? JSON.parse(saved) : null;
  return { wipe, settled: wipe === null || wipe.id === await value(ORG_WIPE_SETTLED_KEY) };
}

/** The org's wipe, until the player has cleared their own data or said that there is nothing to clear. */
export async function orgWipe(): Promise<OrgWipe | null> {
  if (!await loadClanSyncConfig()) return null;
  const { wipe, settled } = await loadOrgWipe();
  return settled ? null : wipe;
}

export async function settleOrgWipe(): Promise<void> {
  const { wipe } = await loadOrgWipe();
  if (wipe) await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [ORG_WIPE_SETTLED_KEY, wipe.id]);
}

async function starCitizenId(): Promise<number | null> {
  return (await db.get("SELECT id FROM games WHERE name = 'Star Citizen' LIMIT 1"))?.id ?? null;
}

/**
 * Finds out whether the org server was wiped, or a wipe was undone, since the last look. If so,
 * sends it all blueprints again (it leaves out those from before the wipe) and queues the ships.
 * Returns false when that has to be tried again before sending ships.
 */
async function checkOrgWipe(config: ClanSyncConfig): Promise<boolean> {
  let wipe: OrgWipe | null;
  try {
    const res = await fetch(`${config.serverUrl}/api/settings`, {
      headers: { Authorization: `Bearer ${config.authToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 404) return true; // a server without this
    if (!res.ok) return false;
    wipe = ((await res.json()) as any)?.wipe ?? null;
  } catch {
    return false;
  }

  const known = (await loadOrgWipe()).wipe;
  if (known?.id === wipe?.id) return true;

  const gameId = await starCitizenId();
  const blueprints = await db.all(
    'SELECT product_name, mission_trigger, MAX(discovered_at) AS discovered_at FROM blueprints WHERE game_id = ? GROUP BY product_name',
    [gameId]) as BlueprintSyncEntry[];
  for (let i = 0; i < blueprints.length; i += BLUEPRINTS_PER_UPLOAD) {
    if (await pushBlueprints(config, blueprints.slice(i, i + BLUEPRINTS_PER_UPLOAD)) !== 'sent') return false;
  }
  if (gameId) await markHangarPending(gameId);
  await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [ORG_WIPE_KEY, wipe && JSON.stringify(wipe)]);
  return true;
}

// Settings row holding "<gameId>:<unique suffix>" while the clan server is missing
// a hangar change. Stored in the database so it survives an app restart.
const HANGAR_PENDING_KEY = 'clanHangarPending';
const RETRY_MS = 60_000;
/** While the server is away or refuses this app, wait longer after each try, up to this. */
const RETRY_MAX_MS = 15 * 60_000;

let uploadQueue: Promise<void> = Promise.resolve();
let retryTimer: NodeJS.Timeout | null = null;
let orgWipeCheckedAt = 0;
let failedTries = 0;
let retryAt = 0;

const markHangarPending = (gameId: number | string) => db.run(
  'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)',
  [HANGAR_PENDING_KEY, `${gameId}:${randomUUID()}`],
);

/** Returns false when something has to be tried again. */
async function sendPending(): Promise<boolean> {
  const config = await loadClanSyncConfig();
  if (!config) return true;
  return await sendUnsentUploads(config) && await sendPendingHangar();
}

/** Returns false when it has to be tried again. */
async function sendPendingHangar(): Promise<boolean> {
  const config = await loadClanSyncConfig();
  if (!config) return true;
  const pending = () => db.get('SELECT value FROM settings WHERE key = ?', [HANGAR_PENDING_KEY]);
  if (!await pending() && Date.now() - orgWipeCheckedAt < ORG_WIPE_CHECK_MS) return true;

  // First, so that ships from before a wipe aren't sent to a server that was just cleared.
  if (!await checkOrgWipe(config)) return false;
  orgWipeCheckedAt = Date.now();
  const row = await pending();
  if (!row) return true;

  const { wipe, settled } = await loadOrgWipe();
  const cutoff = settled ? null : wipe?.shipsBefore ?? null;
  const ships = await db.all(
    `SELECT name, nickname, type, scu_capacity FROM vehicles WHERE game_id = ? AND wipe_id IS NULL
      ${cutoff ? `AND NOT (origin IS 'in_game' AND ${OLD_IN_GAME})` : ''}`,
    [Number(String(row.value).split(':')[0]), ...(cutoff ? [cutoff] : [])],
  ) as HangarShip[];

  if (!await pushHangar(config, ships)) return false;
  // Matching the value keeps the marker if another change arrived mid-push.
  await db.run('DELETE FROM settings WHERE key = ? AND value = ?', [HANGAR_PENDING_KEY, row.value]);
  return true;
}

/** Sends whatever is waiting, and looks for a wipe on the org server. Runs one push at a time so an older ship list can't land last. */
export function flushUploads(): Promise<void> {
  uploadQueue = uploadQueue
    .then(sendPending)
    .catch(err => { console.error('[clan-sync] sync failed', err); return false; })
    .then(done => {
      failedTries = done ? 0 : failedTries + 1;
      // Half a minute early, so that the timer's own turn a minute later isn't just too soon.
      retryAt = done ? 0 : Date.now() + Math.min(RETRY_MS * 2 ** (failedTries - 1), RETRY_MAX_MS) - RETRY_MS / 2;
    });
  return uploadQueue;
}

/**
 * Call after a game's ships change. Sends the current list, and keeps retrying
 * until the clan server has it. Never throws. No-ops when clan sync isn't configured.
 */
export async function queueHangarSync(gameId: number | string | null | undefined): Promise<void> {
  if (!gameId) return;
  try {
    if (!(await loadClanSyncConfig())) return;
    await markHangarPending(gameId);
  } catch (err) {
    console.error('[clan-sync] could not queue hangar sync', err);
    return;
  }
  await flushUploads();
}

/** Sends anything left from the last session, then checks once a minute, or less often while that fails. */
export function startUploadRetry(): void {
  stopUploadRetry();
  void flushUploads();
  retryTimer = setInterval(() => { if (Date.now() >= retryAt) void flushUploads(); }, RETRY_MS);
  retryTimer.unref();
}

export function stopUploadRetry(): void {
  if (retryTimer) clearInterval(retryTimer);
  retryTimer = null;
}
