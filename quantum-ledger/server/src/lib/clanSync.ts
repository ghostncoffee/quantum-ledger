import { randomInt, randomUUID } from 'crypto';
import { db } from '../db';
import { MAYBE_WIPED } from './wipe';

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
  authToken: string,
  anonymousFleet = false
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

  // An older server would take the code for the name of a new member.
  if (anonymousFleet) {
    try {
      const res = await fetch(`${serverUrl}/api/settings`, { headers: { Authorization: `Bearer ${authToken}` } });
      if (!res.ok || ((await res.json()) as any)?.anonymousFleet === undefined) {
        return { ok: false, error: "Your org's server needs version 2.1 before you can hide who owns which ship" };
      }
    } catch {
      return { ok: false, error: 'Could not reach the server while checking its version' };
    }
  }

  return { ok: true };
}

/**
 * Pushes one or more blueprints to the clan server's structured blueprint index.
 * No-ops silently when clan sync isn't enabled/configured.
 * Returns false when the server didn't get them.
 */
export async function syncBlueprintsBatch(blueprints: BlueprintSyncEntry[]): Promise<boolean> {
  const config = await loadClanSyncConfig();
  if (!config || blueprints.length === 0) return true;

  try {
    const res = await fetch(`${config.serverUrl}/api/upload/blueprints`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.authToken}`,
      },
      body: JSON.stringify({
        username: config.handle,
        blueprints: blueprints.map(({ product_name, mission_trigger, discovered_at }) => ({ product_name, mission_trigger, discovered_at })),
      }),
    });

    if (!res.ok) {
      console.error(`[clan-sync] blueprint sync rejected (HTTP ${res.status})`);
    }
    return res.ok;
  } catch (err) {
    console.error('[clan-sync] blueprint sync failed', err);
    return false;
  }
}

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

/**
 * Uploads a completed activity session to the clan server.
 * Fire-and-forget — never throws. No-ops when clan sync isn't configured.
 */
export async function syncSession(session: SessionUpload): Promise<void> {
  const config = await loadClanSyncConfig();
  if (!config) return;

  try {
    const res = await fetch(`${config.serverUrl}/api/upload/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.authToken}`,
      },
      body: JSON.stringify({
        username: config.handle,
        session_type: session.session_type,
        occurred_at: session.occurred_at,
        data: session.data,
      }),
    });

    if (!res.ok) {
      console.error(`[clan-sync] session upload rejected (HTTP ${res.status})`);
    }
  } catch (err) {
    console.error('[clan-sync] session upload failed', err);
  }
}

/** Single-discovery convenience wrapper used by the log monitor. */
export async function syncBlueprintDiscovery(blueprint: BlueprintDiscovery): Promise<void> {
  await syncBlueprintsBatch([{
    product_name: blueprint.productName,
    mission_trigger: blueprint.missionTrigger,
    discovered_at: blueprint.discoveredAt,
  }]);
}

/**
 * Pushes the full ship list to the clan server so it can show each member's
 * hangar. Replaces whatever was previously stored for this handle.
 * With a fleet code, sends that instead of the handle. `waiting` means that the server has the
 * list, but no officer has approved this member yet.
 */
async function pushHangar(
  config: ClanSyncConfig, ships: HangarShip[], code?: string, stop?: boolean,
): Promise<'sent' | 'waiting' | 'forbidden' | 'invalid' | 'failed'> {
  try {
    const res = await fetch(`${config.serverUrl}/api/upload/hangar`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.authToken}`,
      },
      body: JSON.stringify({
        username: code ?? config.handle,
        ...(stop && { stop }),
        ships: ships.map(s => ({
          name: s.name,
          nickname: code ? null : s.nickname ?? null, // it can give away whose ship it is
          type: s.type,
          scu_capacity: s.scu_capacity ?? null,
        })),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (res.ok) return ((await res.json().catch(() => null)) as any)?.approved === false ? 'waiting' : 'sent';
    console.error(`[clan-sync] hangar sync rejected (HTTP ${res.status})`);
    if (res.status === 403) return 'forbidden';
    // 400 means the ship list itself is invalid, so resending it can't help.
    return res.status === 400 ? 'invalid' : 'failed';
  } catch (err) {
    console.error('[clan-sync] hangar sync failed', err);
    return 'failed';
  }
}

// ─── Anonymous fleet ─────────────────────────────────────────────────────────
// With this on, ships are sent under a random code instead of the handle. That also makes the org
// server hide the owners of everyone else's ships, so apps without it have nothing to do.

const ANONYMOUS_KEY = 'clanAnonymousFleet';
const FLEET_CODE_KEY = 'clanFleetCode';
/** The day the code was last sent. The server forgets codes that stay away for a month. */
const FLEET_CODE_SENT_KEY = 'clanFleetCodeSent';

const setting = async (key: string): Promise<string | undefined> =>
  (await db.get('SELECT value FROM settings WHERE key = ?', [key]))?.value;
const saveSetting = (key: string, value: string) =>
  db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, value]);
const today = () => new Date(Date.now()).toISOString().slice(0, 10);

const wantsAnonymousFleet = async () => await setting(ANONYMOUS_KEY) === 'true';

/** Has the server delete what it keeps under the code. The next code is a new one, so the two can't be connected. */
async function withdrawFleetCode(config: ClanSyncConfig): Promise<boolean> {
  const code = await setting(FLEET_CODE_KEY);
  if (!code) return true;
  if (await pushHangar(config, [], code, true) === 'failed') return false;
  await db.run('DELETE FROM settings WHERE key IN (?, ?)', [FLEET_CODE_KEY, FLEET_CODE_SENT_KEY]);
  return true;
}

/** Returns false when it has to be tried again. */
async function shareShips(config: ClanSyncConfig, ships: HangarShip[]): Promise<boolean> {
  if (!await wantsAnonymousFleet()) {
    // First, so that the ships don't count twice.
    if (!await withdrawFleetCode(config)) return false;
    return !['forbidden', 'failed'].includes(await pushHangar(config, ships));
  }

  // Clears the ships sent under the handle before. It also finds out whether an officer has
  // approved this member, which the server can't check for a code.
  const result = await pushHangar(config, []);
  if (result === 'waiting' || result === 'forbidden') await withdrawFleetCode(config);
  if (result !== 'sent') return false;

  const code = await setting(FLEET_CODE_KEY) ?? `anonymous#${String(randomInt(1e12)).padStart(12, '0')}#`;
  await saveSetting(FLEET_CODE_KEY, code); // before sending it, so that it can always be taken back
  if (await pushHangar(config, ships, code) === 'failed') return false;
  await saveSetting(FLEET_CODE_SENT_KEY, today());
  return true;
}

/** Whether a code is in use, or should be. The org server then has to hear about it even without ships. */
export const usesFleetCode = async (): Promise<boolean> =>
  await wantsAnonymousFleet() || await setting(FLEET_CODE_KEY) !== undefined;

/**
 * Call when org sync is turned off or moves to another server, before saving that. If the server
 * can't be reached now, it forgets the code by itself after a month.
 */
export async function leaveAnonymousFleet(): Promise<void> {
  const config = await loadClanSyncConfig();
  if (!config) return;
  hangarQueue = hangarQueue
    .then(() => withdrawFleetCode(config))
    .catch(err => { console.error('[clan-sync] could not withdraw the fleet code', err); })
    .then(() => db.run('DELETE FROM settings WHERE key IN (?, ?)', [FLEET_CODE_KEY, FLEET_CODE_SENT_KEY]))
    .then(() => {}, () => {});
}

// ─── The org's wipe ──────────────────────────────────────────────────────────
// After a game wipe, an officer can clear the org server's blueprints and ships. It can't tell
// which ships were bought in game, because that is never sent. So it clears them all, and every
// app sends its own again, without those the wipe may have taken. That doesn't depend on what the
// player clears here, or an app that wasn't wiped would put the old ones back.

export interface OrgWipe {
  id: string;
  blueprintsBefore: string | null;
  shipsBefore: string | null;
}

const ORG_WIPE_KEY = 'clanWipe';
/** Up to which wipe times the player has cleared their blueprints and ships here, or said to keep them. */
const ORG_WIPE_SETTLED_KEY = 'clanWipeSettled';
const ORG_WIPE_CHECK_MS = 5 * 60_000;

type OrgWipeParts = Pick<OrgWipe, 'blueprintsBefore' | 'shipsBefore'>;

/** The org's last wipe, and the parts of it that the player hasn't dealt with. */
async function loadOrgWipe(): Promise<{ wipe: OrgWipe | null; open: OrgWipeParts; settled: OrgWipeParts }> {
  const value = async (key: string) => (await db.get('SELECT value FROM settings WHERE key = ?', [key]))?.value;
  const saved = await value(ORG_WIPE_KEY);
  const wipe: OrgWipe | null = saved ? JSON.parse(saved) : null;
  const dealtWith = await value(ORG_WIPE_SETTLED_KEY);
  let settled: OrgWipeParts = { blueprintsBefore: null, shipsBefore: null };
  if (dealtWith?.startsWith('{')) settled = JSON.parse(dealtWith);
  else if (wipe && dealtWith === wipe.id) settled = wipe; // version 2.0 saved the wipe's id
  // Every wipe on the server repeats the time of the earlier ones. So after one that only took
  // blueprints, the ships from the wipe before it aren't up for clearing again.
  const open = (part: keyof OrgWipeParts) => {
    const before = wipe?.[part] ?? null;
    return before && settled[part] && settled[part]! >= before ? null : before;
  };
  return { wipe, settled, open: { blueprintsBefore: open('blueprintsBefore'), shipsBefore: open('shipsBefore') } };
}

/** The org's wipe, without the parts the player has cleared here too or said to keep. Null when none are left. */
export async function orgWipe(): Promise<OrgWipeParts | null> {
  if (!await loadClanSyncConfig()) return null;
  const { open } = await loadOrgWipe();
  return open.blueprintsBefore || open.shipsBefore ? open : null;
}

/** How many ships marked Not set the org doesn't get to see, because its wipe may have taken them. */
export async function unsharedShips(gameId: number): Promise<number> {
  const cutoff = await loadClanSyncConfig() && (await loadOrgWipe()).wipe?.shipsBefore;
  if (!cutoff) return 0;
  return Number((await db.get(
    `SELECT COUNT(*) AS n FROM vehicles WHERE game_id = ? AND wipe_id IS NULL AND origin IS NULL AND ${MAYBE_WIPED}`,
    [gameId, cutoff])).n);
}

/** The player has dealt with these parts of the org's wipe. */
export async function settleOrgWipe(parts: { blueprints: boolean; ships: boolean }): Promise<void> {
  const { wipe, settled } = await loadOrgWipe();
  if (!wipe) return;
  await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [ORG_WIPE_SETTLED_KEY, JSON.stringify({
    blueprintsBefore: parts.blueprints ? wipe.blueprintsBefore : settled.blueprintsBefore,
    shipsBefore: parts.ships ? wipe.shipsBefore : settled.shipsBefore,
  })]);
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
  for (let i = 0; i < blueprints.length; i += 1000) {
    if (!await syncBlueprintsBatch(blueprints.slice(i, i + 1000))) return false;
  }
  if (gameId) await markHangarPending(gameId);
  await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [ORG_WIPE_KEY, wipe && JSON.stringify(wipe)]);
  return true;
}

// Settings row holding "<gameId>:<unique suffix>" while the clan server is missing
// a hangar change. Stored in the database so it survives an app restart.
const HANGAR_PENDING_KEY = 'clanHangarPending';
const HANGAR_RETRY_MS = 60_000;
/** While the server is away or refuses this app, wait longer after each try, up to this. */
const HANGAR_RETRY_MAX_MS = 15 * 60_000;

let hangarQueue: Promise<void> = Promise.resolve();
let hangarRetryTimer: NodeJS.Timeout | null = null;
let orgWipeCheckedAt = 0;
let failedTries = 0;
let retryAt = 0;

const markHangarPending = (gameId: number | string) => db.run(
  'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)',
  [HANGAR_PENDING_KEY, `${gameId}:${randomUUID()}`],
);

/** Returns false when it has to be tried again. */
async function sendPendingHangar(): Promise<boolean> {
  const config = await loadClanSyncConfig();
  if (!config) return true;
  const pending = () => db.get('SELECT value FROM settings WHERE key = ?', [HANGAR_PENDING_KEY]);
  if (!await pending() && await wantsAnonymousFleet() && await setting(FLEET_CODE_SENT_KEY) !== today()) {
    const gameId = await starCitizenId();
    if (gameId) await markHangarPending(gameId);
  }
  if (!await pending() && Date.now() - orgWipeCheckedAt < ORG_WIPE_CHECK_MS) return true;

  // First, so that ships from before a wipe aren't sent to a server that was just cleared.
  if (!await checkOrgWipe(config)) return false;
  orgWipeCheckedAt = Date.now();
  const row = await pending();
  if (!row) return true;

  const cutoff = (await loadOrgWipe()).wipe?.shipsBefore;
  const ships = await db.all(
    `SELECT name, nickname, type, scu_capacity FROM vehicles WHERE game_id = ? AND wipe_id IS NULL
      ${cutoff ? `AND NOT (${MAYBE_WIPED})` : ''}`,
    [Number(String(row.value).split(':')[0]), ...(cutoff ? [cutoff] : [])],
  ) as HangarShip[];

  if (!await shareShips(config, ships)) return false;
  // Matching the value keeps the marker if another change arrived mid-push.
  await db.run('DELETE FROM settings WHERE key = ? AND value = ?', [HANGAR_PENDING_KEY, row.value]);
  return true;
}

/** Sends the pending hangar, if any, and looks for a wipe on the org server. Runs one push at a time so an older list can't land last. */
export function flushHangar(): Promise<void> {
  hangarQueue = hangarQueue
    .then(sendPendingHangar)
    .catch(err => { console.error('[clan-sync] hangar sync failed', err); return false; })
    .then(done => {
      failedTries = done ? 0 : failedTries + 1;
      // Half a minute early, so that the timer's own turn a minute later isn't just too soon.
      retryAt = done ? 0 : Date.now() + Math.min(HANGAR_RETRY_MS * 2 ** (failedTries - 1), HANGAR_RETRY_MAX_MS) - HANGAR_RETRY_MS / 2;
    });
  return hangarQueue;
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
  await flushHangar();
}

/** Sends anything left from the last session, then checks once a minute, or less often while that fails. */
export function startHangarRetry(): void {
  stopHangarRetry();
  void flushHangar();
  hangarRetryTimer = setInterval(() => { if (Date.now() >= retryAt) void flushHangar(); }, HANGAR_RETRY_MS);
  hangarRetryTimer.unref();
}

export function stopHangarRetry(): void {
  if (hangarRetryTimer) clearInterval(hangarRetryTimer);
  hangarRetryTimer = null;
}
