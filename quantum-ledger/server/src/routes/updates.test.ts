import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { initDb } = await import('../db');
  await initDb();
  const { isNewer } = await import('../lib/updateCheck');

  assert.equal(isNewer('2.0.1', '2.0.0'), true);
  assert.equal(isNewer('2.10.0', '2.9.9'), true);
  assert.equal(isNewer('3.0.0', '2.9.9'), true);
  assert.equal(isNewer('2.1.0', '2.1.0-test.1'), true);
  assert.equal(isNewer('2.0.0', '2.1.0-test.1'), false);
  assert.equal(isNewer('2.0.0', '2.0.0'), false);
  assert.equal(isNewer('1.9.9', '2.0.0'), false);

  const app = express().use(express.json());
  app.use('/api/updates', (await import('./updates')).default);
  app.use('/api/settings', (await import('./settings')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  // Stands in for GitHub. Requests to the app itself go through.
  const realFetch = globalThis.fetch;
  const requests: { url: string; init: any }[] = [];
  let github: () => Response = () => { throw new TypeError('fetch failed'); };
  globalThis.fetch = async (url: any, init?: any) => {
    if (String(url).startsWith(base)) return realFetch(url, init);
    requests.push({ url: String(url), init });
    return github();
  };
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const updates = async () => (await send('GET', '/updates')).body;
  const release = (tag_name: string, assets: object[] = []) => () => Response.json({ tag_name, assets });
  const idle = { downloadUrl: null, canInstall: false, state: 'idle', percent: 0, activeRun: false };
  const none = { version: null, skipped: false, ...idle };

  const realNow = Date.now;
  let hours = 0;
  Date.now = () => realNow() + hours * 60 * 60 * 1000;

  // Turned off: GitHub isn't contacted.
  assert.equal((await send('PUT', '/settings', { updateCheckEnabled: false })).status, 200);
  assert.deepEqual(await updates(), none);
  assert.equal(requests.length, 0);
  await send('PUT', '/settings', { updateCheckEnabled: true });

  // Offline: no error, and no new attempt until an hour later.
  assert.deepEqual(await updates(), none);
  assert.deepEqual(await updates(), none);
  assert.equal(requests.length, 1);

  // Several pages asking at once make one request, which says nothing about the user.
  hours = 1.1;
  github = release('v99.1.0');
  const found = { version: '99.1.0', skipped: false, ...idle };
  assert.deepEqual(await Promise.all([updates(), updates()]), [found, found]);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url, 'https://api.github.com/repos/ghostncoffee/quantum-ledger/releases/latest');
  assert.deepEqual(requests[1].init.headers, { Accept: 'application/vnd.github+json', 'User-Agent': 'Quantum-Ledger' });
  assert.equal(requests[1].init.body, undefined);

  // Going offline later keeps what was found.
  hours = 26;
  github = () => new Response('busy', { status: 503 });
  assert.deepEqual(await updates(), found);
  assert.equal(requests.length, 3);

  // Skipping hides this version, not the next one.
  assert.equal((await send('POST', '/updates/skip', {})).status, 400);
  await send('POST', '/updates/skip', { version: '99.1.0' });
  assert.deepEqual(await updates(), { version: '99.1.0', skipped: true, ...idle });
  hours = 52;
  github = release('v99.2.0');
  assert.deepEqual(await updates(), { version: '99.2.0', skipped: false, ...idle });

  // Not versions to offer: the rolling build, a test version, an old one, nothing released.
  for (const answer of [release('latest'), release('v99.3.0-beta.1'), release('v0.9.0'), () => new Response('{}', { status: 404 })]) {
    hours += 25;
    github = answer;
    assert.deepEqual(await updates(), none);
  }

  server.close();
  console.log('updates: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
