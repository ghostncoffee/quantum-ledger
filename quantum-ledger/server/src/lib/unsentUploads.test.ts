import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { appVersion, VERSION_HEADER } from './orgVersion';

// Stand-in org server: records the uploads it accepts and answers with `status`.
let status = 200;
let requests: string[] = [];
let received: { url: string; body: any }[] = [];
const org = http.createServer((req, res) => {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    if (req.url === '/api/health') { res.end(JSON.stringify({ ok: true, serverId: 'other' })); return; }
    if (req.method === 'GET') { res.end('{}'); return; }
    requests.push(req.url!);
    if (status === 200) received.push({ url: req.url!, body: JSON.parse(body) });
    res.writeHead(status, { [VERSION_HEADER]: appVersion }).end('{"ok":true}');
  });
});

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  const { syncSession, syncBlueprintsBatch, flushUploads } = await import('./clanSync');
  await initDb();
  await new Promise<void>(resolve => org.listen(0, '127.0.0.1', resolve));
  const orgUrl = `http://127.0.0.1:${(org.address() as AddressInfo).port}`;

  const session = (n: number) => ({ session_type: 'mining', occurred_at: `2026-12-20T10:0${n}:00.000Z`, data: { n } });
  const blueprint = (product_name: string) => ({ product_name, mission_trigger: null, discovered_at: '2026-12-20T10:00:00.000Z' });
  const waiting = async () => Number((await db.get('SELECT COUNT(*) AS n FROM unsent_uploads')).n);
  const reset = (next: number) => { status = next; requests = []; received = []; };

  // Not configured: nothing is sent or kept.
  await syncSession(session(0));
  assert.equal(await waiting(), 0);
  assert.equal(requests.length, 0);

  const settings = { clanSyncEnabled: 'true', clanHandle: 'me', clanServerUrl: orgUrl, clanServerId: 'id', clanAuthToken: 'token' };
  for (const [key, value] of Object.entries(settings)) {
    await db.run('INSERT INTO settings (key, value) VALUES (?, ?)', [key, value]);
  }

  // While the server is away, everything is kept, and each try costs one request however much is waiting.
  reset(503);
  await syncSession(session(1));
  await syncBlueprintsBatch([blueprint('Coil')]);
  await syncBlueprintsBatch([blueprint('Laser')]);
  await syncSession(session(2));
  assert.equal(await waiting(), 4);
  assert.equal(requests.length, 4);

  // Once it is back, each session arrives unchanged and once, and the blueprints share one request.
  reset(200);
  await flushUploads();
  await flushUploads();
  assert.deepEqual(received, [
    { url: '/api/upload/blueprints', body: { username: 'me', blueprints: [blueprint('Coil'), blueprint('Laser')] } },
    { url: '/api/upload/session', body: { username: 'me', ...session(1) } },
    { url: '/api/upload/session', body: { username: 'me', ...session(2) } },
  ]);
  assert.equal(await waiting(), 0);

  // An upload that a server of the same version refuses is dropped, so it can't hold up the rest.
  reset(400);
  await syncSession(session(3));
  assert.equal(await waiting(), 0);

  // A refused token keeps them, because the player can fix that in Settings.
  reset(401);
  await syncSession(session(4));
  assert.equal(await waiting(), 1);

  // Joining another org doesn't send it what the first one missed.
  reset(200);
  const app = express().use(express.json()).use('/settings', (await import('../routes/settings')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const save = async (body: object) => assert.ok((await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/settings`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })).ok);
  await save({ ...settings, clanSyncEnabled: false });
  assert.equal(await waiting(), 1); // only paused
  await save({ ...settings, clanSyncEnabled: true, clanServerId: 'other' });
  await flushUploads();
  assert.equal(await waiting(), 0);
  assert.equal(received.filter(r => r.url === '/api/upload/session').length, 0);

  console.log('unsent uploads: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
