import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const listen = async (server: http.Server) => {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { initDb } = await import('../db');
  await initDb();

  // Stand-in org server.
  let refusal = 'Invalid auth token';
  let health: object = { ok: true, serverId: 'the-id', clanName: 'Nine Tails' };
  const org = http.createServer((req, res) => {
    if (req.url === '/api/health') { res.end(JSON.stringify(health)); return; }
    if (req.headers.authorization !== 'Bearer good-token') { res.writeHead(401).end(JSON.stringify({ error: refusal })); return; }
    res.end('[]');
  });
  const orgUrl = await listen(org);

  const app = express().use(express.json());
  app.use('/settings', (await import('./settings')).default);
  const own = http.createServer(app);
  const base = await listen(own);
  const settings = async () => (await fetch(`${base}/settings`)).json() as Promise<any>;
  const save = async (changes: object = {}) => {
    const res = await fetch(`${base}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clanSyncEnabled: true, clanHandle: 'Me', clanServerUrl: orgUrl, clanAuthToken: 'good-token', ...changes }),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const refused = async (changes: object, message: RegExp) => {
    const { status, body } = await save(changes);
    assert.equal(status, 400);
    assert.match(body.error, message);
    assert.notEqual((await settings()).clanSyncEnabled, 'true');
  };

  // Each mistake gets its own explanation, and nothing is turned on.
  await refused({ clanHandle: ' ', clanAuthToken: '' }, /^Still missing: the Auth token, your handle$/);
  await refused({ clanServerUrl: 'org.example.com' }, /has to start with https:\/\/ or http:\/\//);
  await refused({ clanServerUrl: 'http://127.0.0.1:1' }, /Nothing answers/);
  await refused({ clanAuthToken: 'typo' }, /doesn't know this Auth token/);
  refusal = 'This server only accepts personal tokens. Ask an officer for yours.';
  await refused({ clanAuthToken: 'shared' }, /only accepts personal tokens/);
  health = { hello: 'world' };
  await refused({}, /isn't an org server/);
  health = { ok: true, serverId: 'the-id', clanName: 'Nine Tails' };

  // The app finds the server's ID by itself.
  const { status, body } = await save({ clanServerUrl: `${orgUrl}/` });
  assert.equal(status, 200);
  assert.equal(body.orgName, 'Nine Tails');
  assert.equal(body.clanServerUrl, orgUrl);
  assert.equal((await settings()).clanServerId, 'the-id');

  // A blank token keeps the saved one, and turning it off works without the server.
  assert.equal((await save({ clanAuthToken: '' })).status, 200);
  org.close();
  org.closeAllConnections();
  assert.equal((await save({ clanSyncEnabled: false, clanAuthToken: '' })).status, 200);
  assert.equal((await settings()).clanServerId, 'the-id');

  own.close();
  own.closeAllConnections();
  console.log('org connection: ok');
}

void main();
