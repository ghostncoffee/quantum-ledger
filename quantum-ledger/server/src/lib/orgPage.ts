import { loadClanSyncConfig } from './clanSync';
import { OrgAddressError, orgFetch } from './orgFetch';
import { missingOnServer, olderSide } from './orgVersion';

export interface OrgPage {
  orgName: string;
  fleetIsAnonymous: boolean;
  /** Servers before 2.3 collect both. */
  sharing: { ships: boolean; blueprints: boolean };
  ships: { name: string; type: string; scu_capacity: number; count: number; owners: { username: string; count: number }[] }[];
  blueprints: { product_name: string; category: string; members: string[] }[];
}

/** Why there is nothing to show, worded for the player. */
export class OrgPageError extends Error {
  constructor(readonly status: 403 | 409 | 501 | 502, message: string) { super(message); }
}

// The last answer, so that a refresh when nothing changed gets an empty reply. In memory only: other
// members' names and ships don't belong on this computer's disk.
let last: { from: string; etag: string; page: OrgPage } | null = null;

/** Asks the org server for its ships and blueprints. Throws an OrgPageError if it can't show them. */
export async function fetchOrgPage(): Promise<OrgPage> {
  const config = await loadClanSyncConfig();
  if (!config) {
    last = null;
    throw new OrgPageError(409, 'Org sync is off. Connect to your org under Settings first.');
  }

  const from = JSON.stringify([config.serverUrl, config.serverId, config.authToken, config.handle]);
  const known = last?.from === from ? last : null;
  let res: Response;
  let body: any;
  try {
    // Next to an If-None-Match, fetch adds a Cache-Control that asks for a full answer, unless there is one.
    // The name is for servers where all members share one token.
    res = await orgFetch(`${config.serverUrl}/api/org?username=${encodeURIComponent(config.handle)}`, {
      headers: { Authorization: `Bearer ${config.authToken}`, ...(known && { 'If-None-Match': known.etag, 'Cache-Control': 'max-age=0' }) },
      signal: AbortSignal.timeout(20_000), // the server may first look up new ships and blueprints
    });
    if (res.status === 304 && known) return known.page;
    body = await res.json().catch(() => null);
  } catch (err) {
    throw new OrgPageError(502, err instanceof OrgAddressError
      ? `${err.message}.`
      : "Your org's server can't be reached. It may be off, or you may be offline. Try again later.");
  }

  if (res.ok && Array.isArray(body?.ships) && Array.isArray(body?.blueprints)) {
    const page: OrgPage = {
      orgName: String(body.orgName ?? ''), fleetIsAnonymous: body.fleetIsAnonymous === true,
      sharing: { ships: body.sharing?.ships !== false, blueprints: body.sharing?.blueprints !== false },
      ships: body.ships, blueprints: body.blueprints,
    };
    const etag = res.headers.get('etag');
    last = etag ? { from, etag, page } : null;
    return page;
  }
  if (res.status === 429) throw new OrgPageError(502, "That was too often for your org's server. Try again in a minute.");
  if (res.status >= 500) throw new OrgPageError(502, `Your org's server has a problem (HTTP ${res.status}). Try again later.`);

  last = null; // this member may no longer see it
  const reason = typeof body?.error === 'string' ? body.error : null;
  if (res.status === 401) {
    throw new OrgPageError(403, reason && !/^(Invalid auth token|Missing bearer token)$/.test(reason)
      ? reason
      : "Your org's server no longer accepts your Auth token. Get a new one with /token in Discord, or ask an officer.");
  }
  if (res.status === 403) throw new OrgPageError(403, reason ?? "Your org's server doesn't let you see this. Ask an officer.");
  if (res.status === 404) {
    throw new OrgPageError(501, missingOnServer(config.serverUrl, '2.2'));
  }
  if (olderSide(config.serverUrl) === 'app') {
    throw new OrgPageError(501, "Your org's server is newer than this app, and gave an answer that the app doesn't understand. Update the app.");
  }
  throw new OrgPageError(502, `Your org's server gave an answer that this app doesn't understand (HTTP ${res.status}). Try again later.`);
}
