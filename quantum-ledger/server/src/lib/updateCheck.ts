import fs from 'fs';
import path from 'path';
import { db } from '../db';

// GitHub leaves pre-releases and drafts out of this, so the rolling "latest"
// development build never counts as a new version.
const NEWEST_RELEASE_URL = 'https://api.github.com/repos/ghostncoffee/quantum-ledger/releases/latest';
const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
const RETRY_AFTER_MS = 60 * 60 * 1000;

// Next to server-dist in the packaged app, and next to src or dist in development.
const { version: ownVersion } = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf-8'),
) as { version: string };

let newest: string | null = null;
let nextCheckAt = 0;
let running: Promise<void> | null = null;

/** Whether version a comes after version b. Both look like 2.10.0. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map(v => v.split('-')[0].split('.').map(Number));
  const i = x.findIndex((n, k) => n !== y[k]);
  return i !== -1 && x[i] > y[i];
}

async function check(): Promise<void> {
  try {
    const res = await fetch(NEWEST_RELEASE_URL, {
      // GitHub requires a name. It says nothing about the user or their version.
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Quantum-Ledger' },
      signal: AbortSignal.timeout(10_000),
    });
    // 404 means that no version has been released yet.
    if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
    const tag = res.ok ? ((await res.json()) as any)?.tag_name : null;
    newest = /^v(\d+\.\d+\.\d+)$/.exec(String(tag))?.[1] ?? null;
    nextCheckAt = Date.now() + CHECK_EVERY_MS;
  } catch {
    // Offline, or GitHub is busy. Not worth telling the user about, so just try again later.
    nextCheckAt = Date.now() + RETRY_AFTER_MS;
  }
}

/** The newest released version if it is newer than this app. Null if not, or if the user turned the check off. */
export async function availableUpdate(): Promise<string | null> {
  const setting = await db.get("SELECT value FROM settings WHERE key = 'updateCheckEnabled'");
  if (setting?.value === 'false') return null;
  if (Date.now() >= nextCheckAt) {
    running ??= check().finally(() => { running = null; });
    await running;
  }
  return newest && isNewer(newest, ownVersion) ? newest : null;
}
