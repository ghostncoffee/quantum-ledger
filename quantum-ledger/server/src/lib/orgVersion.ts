import { isNewer, ownVersion, shortVersion } from './version';

// The app and its org's server are updated by different people, so either one can be the older. From
// 2.2 on, both say their version in a header on what they send each other anyway. Everything that
// depends on the server's version goes through this file.

export const VERSION_HEADER = 'X-Quantum-Version';

/** Both sides send the header from this version on. A development build still has the number of the release before it. */
const FIRST_WITH_HEADER = '2.2.0';
const released = (version: string) => (isNewer(FIRST_WITH_HEADER, version) ? FIRST_WITH_HEADER : version);

export const appVersion = released(ownVersion);

/** What needs a newer server than 2.0, as it reads after "These don't work yet:". */
const NEEDS = [
  { since: '2.1', what: 'hiding who owns which ship' },
  { since: '2.2', what: 'the Org page' },
  { since: '2.2', what: 'leaving your org from the app' },
];

/** The version of the server at this address, as far as it said. Not saved, because the next answer tells it again. */
let known: { address: string; version: string } | null = null;

const addressOf = (url: string) => url.replace(/\/api\/.*$/, '');

/** Call with every answer of the org server. */
export function noteVersion(url: string, headers: Headers): void {
  const version = headers.get(VERSION_HEADER) ?? '';
  if (/^\d{1,4}\.\d{1,4}\.\d{1,4}(-[\w.]{1,20})?$/.test(version)) known = { address: addressOf(url), version: released(version) };
}

/** Call with an answer to GET /api/settings, because servers before 2.2 don't say their version. This tells 2.0 and 2.1 apart. */
export function noteSettings(url: string, headers: Headers, settings: object): void {
  if (!headers.has(VERSION_HEADER)) known = { address: addressOf(url), version: 'anonymousFleet' in settings ? '2.1.0' : '2.0.0' };
}

/** Null until the server has answered since the app started. */
export const serverVersion = (serverUrl: string): string | null => (known?.address === serverUrl ? known.version : null);

const isBefore = (version: string, minimum: string) => isNewer(`${minimum}.0`, version.split('-')[0]);

/** Whether the server is known to be from before `minimum`, such as '2.1'. */
export function isServerBefore(serverUrl: string, minimum: string): boolean {
  const version = serverVersion(serverUrl);
  return version !== null && isBefore(version, minimum);
}

/** Changes when either side is updated. What one pair of versions couldn't handle, another may. */
export const versionPair = (serverUrl: string) => `${appVersion} ${serverVersion(serverUrl) ?? '?'}`;

/** Whether both sides are known to be the same version, so that updating can't be what helps. */
export const isSameVersion = (serverUrl: string) => serverVersion(serverUrl) === appVersion;

/** Which side to update first, or null if both are as new or it isn't known. */
export function olderSide(serverUrl: string): 'app' | 'server' | null {
  const version = serverVersion(serverUrl);
  if (version === null || version === appVersion) return null;
  return isNewer(version, appVersion) ? 'app' : 'server';
}

/** Why the server doesn't know a request that `minimum` and later do, worded for the player. */
export const missingOnServer = (serverUrl: string, minimum: string) => (olderSide(serverUrl) === 'app'
  ? `Your org's server is newer than this app and no longer works this way. Update the app to version ${shortVersion(serverVersion(serverUrl)!)}.`
  : `Your org's server is too old for this. It needs version ${minimum}, so ask your org leader to update it.`);

export interface VersionNotice {
  /** What has to be updated. */
  update: 'app' | 'server';
  /** Whether something can't be sent until then. */
  blocked: boolean;
  text: string;
}

/** What the player should know about a difference in versions. Null if there is nothing that matters to them. */
export function versionNotice(
  serverUrl: string, { refused, hiddenShips }: { refused: number; hiddenShips: boolean },
): VersionNotice | null {
  const update = olderSide(serverUrl);
  const version = serverVersion(serverUrl);
  if (!update || !version) return null;
  const sameLine = shortVersion(appVersion) === shortVersion(version);
  const ships = hiddenShips && isBefore(version, '2.1');
  const blocked = refused > 0 || ships;
  if (sameLine && !blocked) return null;
  const [app, server] = sameLine ? [appVersion, version] : [appVersion, version].map(shortVersion);

  const waiting = refused > 0
    ? ` The server didn't accept ${refused === 1 ? 'one thing' : `${refused} things`} the app sent. Nothing is lost: the app keeps ${refused === 1 ? 'it' : 'them'} and tries again after the update.`
    : '';
  if (update === 'app') {
    return {
      update, blocked,
      text: `This app is version ${app} and your org's server is ${server}, so update the app.${waiting
        || ' What you share still arrives, but the app can\'t show what is new on the server.'}`,
    };
  }
  const missing = NEEDS.filter(n => isBefore(version, n.since)).map(n => n.what);
  return {
    update, blocked,
    text: `Your org's server is still on version ${server} and this app is ${app}. Ask your org leader to update the server.`
      + (missing.length ? ` Until then, ${list(missing)} ${missing.length > 1 ? "don't" : "doesn't"} work.` : '')
      + (ships ? " Your ships aren't shared either, because that server would show that they are yours." : '')
      + (waiting || (ships ? '' : ' Everything else does.')),
  };
}

const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0]);
