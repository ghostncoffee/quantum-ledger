import fs from 'fs';
import path from 'path';

// Next to server-dist in the packaged app, and next to src or dist in development.
export const { version: ownVersion } = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf-8'),
) as { version: string };

/** Whether released version a (2.10.0) comes after version b, which can be a test build of it (2.10.0-test.1). */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map(v => v.split('-')[0].split('.').map(Number));
  const i = x.findIndex((n, k) => n !== y[k]);
  return i === -1 ? b.includes('-') : x[i] > y[i];
}

/** "2.2.1" is "2.2" for a player: the last number never changes what the app and the org server can do together. */
export const shortVersion = (version: string) => version.split('.').slice(0, 2).join('.');
