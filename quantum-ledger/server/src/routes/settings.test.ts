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
  const server = express().use(express.json(), (await import('./settings')).default).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const own = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Stand-in for every org server on the internet.
  const realFetch = globalThis.fetch;
  let sent: string[] = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith(own)) return realFetch(url, init);
    sent.push(String(url));
    return Response.json({ ok: true, serverId: 'id' });
  };
  const save = async (clanServerUrl: string, more: object = {}) => {
    sent = [];
    const res = await fetch(own, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clanSyncEnabled: true, clanHandle: 'me', clanServerId: 'id', clanAuthToken: 'token', clanServerUrl, ...more }),
    });
    return { status: res.status, body: await res.json() as any, sent: sent.length };
  };

  // Nothing goes to an unencrypted address on the internet until the player says so.
  const refused = await save('http://org.example.com');
  assert.deepEqual([refused.status, refused.body.unencrypted, refused.sent], [400, true, 0]);
  assert.equal((await save('http://org.example.com', { clanAllowUnencrypted: true })).status, 200);
  // After that it isn't asked again, until the address changes.
  assert.equal((await save('http://org.example.com/', { clanHandle: 'renamed' })).status, 200);
  assert.equal((await save('http://other.example.com')).body.unencrypted, true);
  assert.equal((await save('http://192.168.1.5:3100')).status, 200);
  assert.equal((await save('https://org.example.com')).status, 200);
  assert.equal((await save('http://org.example.com', { clanSyncEnabled: false })).status, 200);
  assert.equal((await save('http://org.example.com')).body.unencrypted, true);

  console.log('settings: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
