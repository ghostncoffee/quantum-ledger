import type { Request } from 'express';

// The app and the server are updated by different people, so either one can be the older. From 2.2 on,
// both say their version in a header on what they send each other anyway.

export const VERSION_HEADER = 'X-Quantum-Version';

/** The app sends the header from this version on. A development build still has the number of the release before it. */
const FIRST_WITH_HEADER = '2.2.0';

const numbers = (version: string) => version.split('-')[0].split('.').map(Number);
/** The last number is left out, because it never changes what the app and the server can do together. */
const isLineBefore = (a: string, b: string) => {
  const [[aMajor, aMinor], [bMajor, bMinor]] = [numbers(a), numbers(b)];
  return aMajor < bMajor || (aMajor === bMajor && aMinor < bMinor);
};
const released = (version: string) => (isLineBefore(version, FIRST_WITH_HEADER) ? FIRST_WITH_HEADER : version);

// With require, because pkg then also puts the file into the .exe.
export const serverVersion = released((require('../../package.json') as { version: string }).version);

// Which app each member last used, so that officers can see who has to update. In memory only: it isn't
// worth keeping about anyone, and apps repeat it within minutes.
const seen = new Map<string, string | null>();

/** Call when a member's app sends something. Before 2.2 the app didn't say its version, which is saved as null. */
export function noteApp(memberId: string, req: Request): void {
  const version = req.get(VERSION_HEADER) ?? '';
  seen.set(memberId, /^\d{1,4}\.\d{1,4}\.\d{1,4}(-[\w.]{1,20})?$/.test(version) ? released(version) : null);
}

/** For officers. Without `app_version`, this member's app hasn't sent anything since the server started. */
export function appOf(memberId: string): { app_version?: string; app_is_old?: boolean } {
  const version = seen.get(memberId);
  if (version === undefined) return {};
  return version === null
    ? { app_version: '2.1 or older', app_is_old: true }
    : { app_version: version, app_is_old: isLineBefore(version, serverVersion) };
}
