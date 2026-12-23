import { randomInt, randomUUID } from 'crypto';
import { db } from '../db';
import { MAYBE_WIPED } from './wipe';
// Replaces the global fetch in this file, so that no request can skip the check of the server's certificate.
import { orgFetch as fetch, OrgAddressError } from './orgFetch';
import { findShip } from './ships';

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

/** Null while org sync is off or incomplete. With `evenIfOff`, only when there is no server or token to use. */
async function loadClanSyncConfig({ evenIfOff = false } = {}): Promise<ClanSyncConfig | null> {
  const rows = await db.all(
    `SELECT key, value FROM settings WHERE key IN (${CLAN_SYNC_KEYS.map(() => '?').join(',')})`,
    [...CLAN_SYNC_KEYS]
  );
  const map: Record<string, string> = {};
  for (const row of rows as any[]) map[row.key] = row.value;

  if (map.clanSyncEnabled !== 'true' && !evenIfOff) return null;

  const handle = (map.clanHandle ?? '').trim();
  const serverUrl = (map.clanServerUrl ?? '').trim();
  const serverId = (map.clanServerId ?? '').trim();
  const authToken = (map.clanAuthToken ?? '').trim();
  if ((!handle && !evenIfOff) || !serverUrl || !serverId || !authToken) return null;

  return { handle, serverUrl, serverId, authToken };
}

/** Says why the server at the Server URL can't be used. */
function connectionProblem(err: unknown): string {
  if (err instanceof OrgAddressError) return err.message;
  const code: string = (err as any)?.cause?.code ?? '';
  if (/CERT|SIGNATURE|ALTNAME/.test(code)) {
    return "The app can't tell whether this is really your org's server. If it has no domain name, its address "
      + 'ends in a # and a long code. Ask your org leader for the full address';
  }
  return 'Nothing answers at this Server URL. Check it for typing mistakes, or ask your org leader if the server is on';
}

/**
 * Checks that an org server answers at serverUrl and accepts authToken, before we save them and
 * start sending data to it. The errors are for players, who mostly got both from someone else.
 */
export async function testClanConnection(
  serverUrl: string,
  authToken: string,
  anonymousFleet = false,
): Promise<{ ok: true; serverId: string; orgName: string } | { ok: false; error: string }> {
  if (!/^https?:\/\//i.test(serverUrl)) {
    return { ok: false, error: 'The Server URL has to start with https:// or http://. Copy it exactly as your org gave it' };
  }

  let health: any;
  try {
    const res = await fetch(`${serverUrl}/api/health`, { signal: AbortSignal.timeout(15_000) });
    health = await res.json().catch(() => null);
  } catch (err) {
    return { ok: false, error: connectionProblem(err) };
  }
  if (!health?.ok || typeof health.serverId !== 'string') {
    return { ok: false, error: "Something answers at this Server URL, but it isn't an org server. Check it with your org leader" };
  }

  try {
    const res = await fetch(`${serverUrl}/api/members?limit=1`, {
      headers: { Authorization: `Bearer ${authToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401) {
      const reason = ((await res.json().catch(() => null)) as any)?.error;
      // Anything but the standard answer explains itself, such as an org that wants personal tokens.
      return {
        ok: false,
        error: typeof reason === 'string' && reason !== 'Invalid auth token'
          ? reason
          : "The Server URL is right, but the server doesn't know this Auth token. Copy it again, or get a new one with /token in Discord",
      };
    }
    if (!res.ok) return { ok: false, error: `The server is there, but couldn't check your token (HTTP ${res.status}). Try again in a minute` };
  } catch {
    return { ok: false, error: 'The server stopped answering while checking your token. Try again in a minute' };
  }

  // An older server would take the code for the name of a new member.
  if (anonymousFleet) {
    try {
      const res = await fetch(`${serverUrl}/api/settings`, {
        headers: { Authorization: `Bearer ${authToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok || ((await res.json()) as any)?.anonymousFleet === undefined) {
        return { ok: false, error: "Your org's server needs version 2.1 before you can hide who owns which ship" };
      }
    } catch {
      return { ok: false, error: 'Could not reach the server while checking its version' };
    }
  }

  return { ok: true, serverId: health.serverId, orgName: String(health.clanName ?? "your org's server") };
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
        cargo_checked: true, // earlier versions sent made-up amounts, which the server corrects
        ships: ships.map(s => ({
          name: s.name,
          nickname: code ? null : s.nickname ?? null, // it can give away whose ship it is
          type: s.type,
          scu_capacity: s.scu_capacity || (findShip(s.name)?.scu ?? null),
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
 * can't be reached now, it forgets the code by itself after a month. Until the app moves to another
 * server it keeps the code, so that leaving the org can still take it back.
 */
export async function leaveAnonymousFleet({ forNewServer }: { forNewServer: boolean }): Promise<void> {
  const config = await loadClanSyncConfig();
  uploadQueue = uploadQueue
    .then(async () => { if (config) await withdrawFleetCode(config); })
    .catch(err => { console.error('[clan-sync] could not withdraw the fleet code', err); })
    .then(async () => {
      if (forNewServer) await db.run('DELETE FROM settings WHERE key IN (?, ?)', [FLEET_CODE_KEY, FLEET_CODE_SENT_KEY]);
    })
    .catch(() => {});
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

// ─── Leaving the org ─────────────────────────────────────────────────────────
// Has the org server delete everything about this member, then removes the connection. Nothing here
// may say that the data is gone unless the server confirmed it.

export type Membership =
  | { canLeave: true; username: string; orgName: string }
  | { canLeave: false; error: string };

const STILL_THERE = 'Nothing was deleted, and your data is still on the server.';

/** Asks the server whose token this is. It has to be the server from the settings, because the address may have been edited since. */
async function checkMembership(config: ClanSyncConfig): Promise<Membership> {
  const no = (error: string): Membership => ({ canLeave: false, error });
  try {
    const healthRes = await fetch(`${config.serverUrl}/api/health`, { signal: AbortSignal.timeout(15_000) });
    const health: any = await healthRes.json().catch(() => null);
    if (health?.serverId !== config.serverId) return no("Another server, or none, answers at your org's address. Ask an officer whether it has moved.");

    const res = await fetch(`${config.serverUrl}/api/membership`, {
      headers: { Authorization: `Bearer ${config.authToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 404) return no("Your org's server is older than version 2.2, so it can't do this from the app.");
    if (res.status === 401) {
      return no("The server doesn't accept your token any more. An officer may have replaced it, removed you or already deleted your data. Ask them which it is.");
    }
    if (!res.ok) return no(`The server answered with an error (HTTP ${res.status}). Try again in a minute.`);
    const username = ((await res.json().catch(() => null)) as any)?.username;
    if (typeof username !== 'string') {
      return no("Your app uses a token that isn't only yours, so the server can't tell that it is you who is asking.");
    }
    return { canLeave: true, username, orgName: String(health.clanName ?? 'your org') };
  } catch (err) {
    console.error('[clan-sync] could not check the membership', err);
    return no(err instanceof OrgAddressError ? `${err.message}.` : "Your org's server can't be reached right now. It may be off, so try again later.");
  }
}

/** Runs `change` between uploads, so that nothing is sent while it runs. */
function betweenUploads<T>(change: () => Promise<T>): Promise<T> {
  const result = uploadQueue.then(change);
  uploadQueue = result.then(() => {}, () => {});
  return result;
}

/** Drops the org's address, token and everything kept for it. The handle stays, because it is the player's own name. */
async function forgetOrg(): Promise<void> {
  const keys = ['clanServerUrl', 'clanServerId', 'clanAuthToken', FLEET_CODE_KEY, FLEET_CODE_SENT_KEY, HANGAR_PENDING_KEY, ORG_WIPE_KEY];
  await db.batch([
    { sql: `DELETE FROM settings WHERE key IN (${keys.map(() => '?').join(',')})`, args: keys },
    { sql: "INSERT OR REPLACE INTO settings (key, value) VALUES ('clanSyncEnabled', 'false')", args: [] },
    { sql: 'DELETE FROM unsent_uploads', args: [] },
  ]);
  forgetOrgData();
  orgWipeCheckedAt = 0;
  failedTries = 0;
  retryAt = 0;
}

/** Clears what was fetched from the org, so that the next one doesn't show it. */
function forgetOrgData(): void {
  blueprintsCache = null;
}

/** Whether this member can leave from the app, and if not, why. Null without a connection. */
export async function membership(): Promise<Membership | null> {
  const config = await loadClanSyncConfig({ evenIfOff: true });
  return config && checkMembership(config);
}

/** Deletes this member's data on the org server and disconnects. After an error, the connection is still there. */
export const leaveOrg = (): Promise<{ ok: true } | { ok: false; error: string }> => betweenUploads(async () => {
  const failed = (error: string) => ({ ok: false as const, error });
  const config = await loadClanSyncConfig({ evenIfOff: true });
  if (!config) return failed("The app isn't connected to an org.");
  const member = await checkMembership(config);
  if (!member.canLeave) return failed(`${member.error} ${STILL_THERE}`);

  // First, because the server can't tell whose code it is, and the token stops working below.
  if (!await withdrawFleetCode(config)) return failed(`The server stopped answering. ${STILL_THERE}`);
  try {
    const res = await fetch(`${config.serverUrl}/api/membership`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${config.authToken}` },
      signal: AbortSignal.timeout(60_000), // it also rewrites its database file
    });
    if (!res.ok) return failed(`The server couldn't delete your data (HTTP ${res.status}). Try again in a minute, or ask an officer to do it.`);
  } catch (err) {
    console.error('[clan-sync] leaving was not confirmed', err);
    return failed("The server didn't confirm that it deleted your data, so some of it may still be there. Try again.");
  }
  await forgetOrg();
  return { ok: true };
});

/** Disconnects without deleting this member's data on the server. Still takes back ships sent under a code, if it can. */
export const disconnectOrg = (): Promise<void> => betweenUploads(async () => {
  const config = await loadClanSyncConfig({ evenIfOff: true });
  if (config && await setting(FLEET_CODE_KEY)) {
    try {
      const health: any = await (await fetch(`${config.serverUrl}/api/health`, { signal: AbortSignal.timeout(15_000) })).json();
      if (health?.serverId === config.serverId) await withdrawFleetCode(config);
    } catch (err) {
      console.error('[clan-sync] could not withdraw the fleet code', err);
    }
  }
  await forgetOrg();
});
