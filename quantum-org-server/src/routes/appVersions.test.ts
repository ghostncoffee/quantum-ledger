import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-versions-test-'));
  Object.assign(process.env, { AUTH_TOKEN: 'shared', ADMIN_TOKEN: 'admin', SERVER_ID: 'test' });
  const { db, initDb } = await import('../db');
  const { requireAuth } = await import('../middleware/auth');
  const { serverVersion, VERSION_HEADER } = await import('../lib/appVersions');
  await initDb();

  const app = express().use(requireAuth, express.json());
  app.use('/members', (await import('./members')).default);
  app.use('/settings', (await import('./settings')).default);
  app.use('/upload', (await import('./upload')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const call = async (token: string, method: string, url: string, { body, version }: { body?: object; version?: string } = {}) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(version && { [VERSION_HEADER]: version }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, version: res.headers.get(VERSION_HEADER), body: await res.json() as any };
  };
  const ana = (await call('admin', 'POST', '/members', { body: { username: 'ana' } })).body.token;
  const member = async (token = 'admin') => (await call(token, 'GET', '/members')).body.find((m: any) => m.username === 'ana');
  const hangar = (token: string, version?: string, more = {}) =>
    call(token, 'POST', '/upload/hangar', { version, body: { username: 'ana', ships: [], ...more } });

  // A browser with a member's token isn't an old app.
  await call(ana, 'GET', '/settings');
  assert.equal('app_version' in await member(), false);

  // The server says its version to members, and with a refusal too, but not to strangers.
  assert.match(serverVersion, /^\d+\.\d+\.\d+/);
  assert.equal((await call(ana, 'GET', '/settings')).version, serverVersion);
  const refused = await call(ana, 'POST', '/upload/session', { body: { username: 'ana' } });
  assert.deepEqual([refused.status, refused.version], [400, serverVersion]);
  assert.equal((await call('wrong', 'GET', '/settings')).version, null);

  // An app before 2.2 doesn't say its version. It is noticed when it uploads.
  await hangar(ana);
  assert.deepEqual([(await member()).app_version, (await member()).app_is_old], ['2.1 or older', true]);
  // A newer one is noticed right away, also when all it does is look at the settings.
  await call(ana, 'GET', '/settings', { version: serverVersion });
  assert.deepEqual([(await member()).app_version, (await member()).app_is_old], [serverVersion, false]);
  const [major, minor] = serverVersion.split('.').map(Number);
  await hangar(ana, `${major}.${minor + 1}.0`);
  assert.equal((await member()).app_is_old, false);
  await hangar(ana, '<img src=x>');
  assert.equal((await member()).app_version, '2.1 or older');

  // Only officers see it, and it isn't stored.
  assert.equal('app_version' in await member(ana), false);
  assert.ok(!JSON.stringify(await db.all('SELECT * FROM members')).includes('older'));

  // Fields from a newer app are ignored.
  assert.equal((await hangar(ana, '9.0.0', { insurance: true, ships: [{ name: 'Cutlass Black', type: 'exploration', paint: 'red' }] })).status, 200);
  assert.equal((await call(ana, 'POST', '/upload/blueprints', { body: { username: 'ana', blueprints: [{ product_name: 'Coil', tier: 3 }] } })).status, 200);
  // A kind of session that this server doesn't know yet is kept.
  assert.equal((await call(ana, 'POST', '/upload/session', {
    body: { username: 'ana', session_type: 'racing', occurred_at: '2026-12-20T10:00:00.000Z', data: { laps: 3 }, weather: 'rain' },
  })).status, 201);

  console.log('app versions: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
