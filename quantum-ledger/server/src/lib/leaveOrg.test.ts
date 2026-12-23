import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

// Stand-in org server.
let serverId = 'id';
let username: string | null = 'Me';
let membershipStatus = 200; // 404 is a server before 2.2
let deleteStatus = 200; // 0 hangs up without an answer
let confirms = true; // false is an answer from something else at this address
let hangarStatus = 200;
let sessionStatus = 200;
let log: string[] = [];
const org = http.createServer((req, res) => {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    const answer = (status: number, json: object = {}) => res.writeHead(status).end(JSON.stringify(json));
    if (req.url === '/api/health') { answer(200, { ok: true, serverId, clanName: 'Nine Tails' }); return; }
    if (req.method === 'GET' && req.url !== '/api/membership') { answer(200, { anonymousFleet: 'false' }); return; }
    const sent = body ? JSON.parse(body) : {};
    log.push([req.method, req.url!.replace('/api/', ''), sent.username, sent.stop && 'stop'].filter(Boolean).join(' '));
    if (req.url === '/api/membership') {
      if (req.method === 'GET') answer(membershipStatus, { username });
      else if (deleteStatus) answer(deleteStatus, { ok: confirms });
      else req.socket.destroy();
    } else answer(req.url === '/api/upload/hangar' ? hangarStatus : sessionStatus, { ok: true, approved: true });
  });
});

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  const { syncSession, queueHangarSync, flushUploads, leaveAnonymousFleet } = await import('./clanSync');
  await initDb();
  const start = (port = 0) => new Promise<void>(resolve => org.listen(port, '127.0.0.1', resolve));
  await start();
  const { port } = org.address() as AddressInfo;

  const app = express().use(express.json());
  app.use('/clan', (await import('../routes/clan')).default);
  app.use('/settings', (await import('../routes/settings')).default);
  const own = app.listen(0, '127.0.0.1');
  await new Promise(resolve => own.once('listening', resolve));
  const call = async (method: string, url: string, body?: object) => {
    const res = await fetch(`http://127.0.0.1:${(own.address() as AddressInfo).port}${url}`, {
      method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };

  const code = 'anonymous#123456789012#';
  const connection = {
    clanSyncEnabled: 'true', clanHandle: 'Me', clanServerUrl: `http://127.0.0.1:${port}`, clanServerId: 'id', clanAuthToken: 'token',
    clanAnonymousFleet: 'true', clanFleetCode: code, clanFleetCodeSent: new Date().toISOString().slice(0, 10),
  };
  const set = (values: Record<string, string>) => db.batch(Object.entries(values).map(([key, value]) =>
    ({ sql: 'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', args: [key, value] })));
  const saved = async () => Object.fromEntries((await db.all("SELECT key, value FROM settings WHERE key LIKE 'clan%'")).map(r => [r.key, r.value]));
  const waiting = async () => Number((await db.get('SELECT COUNT(*) AS n FROM unsent_uploads')).n);
  const session = (n: number) => ({ session_type: 'mining', occurred_at: `2026-12-20T10:0${n}:00.000Z`, data: { n } });
  const game = await db.get("SELECT id FROM games WHERE name = 'Star Citizen'");
  await db.run("INSERT INTO vehicles (name, type, game_id, origin) VALUES ('Cutlass', 'multi', ?, 'pledge')", [game.id]);

  assert.equal((await call('GET', '/clan/membership')).body.canLeave, false); // not connected
  assert.equal((await call('POST', '/clan/leave')).status, 409);

  // An upload that is still waiting to be resent.
  await set(connection);
  sessionStatus = 503;
  await syncSession(session(1));
  assert.equal(await waiting(), 1);

  // ── When it can't be done, it says so and stays connected ──
  const refuses = async (message: RegExp, asked = false) => {
    const before = await saved();
    if (!asked) assert.match((await call('GET', '/clan/membership')).body.error, message);
    log = [];
    const { status, body } = await call('POST', '/clan/leave');
    assert.equal(status, 409);
    assert.match(body.error, message);
    if (!asked) assert.match(body.error, /Nothing was deleted this time/);
    assert.equal(log.includes('DELETE membership'), asked);
    const after = await saved();
    for (const key of ['clanSyncEnabled', 'clanServerUrl', 'clanAuthToken']) assert.equal(after[key], before[key]);
    assert.equal(await waiting(), 1);
  };
  membershipStatus = 404; await refuses(/needs version 2\.2/);
  membershipStatus = 401; await refuses(/doesn't accept your token/);
  membershipStatus = 500; await refuses(/HTTP 500/);
  membershipStatus = 200;
  username = null; await refuses(/isn't only yours/);
  username = 'Me';
  serverId = 'other'; await refuses(/Another server/);
  assert.deepEqual(log, [], 'a different server never gets the token');
  serverId = 'id';
  org.close(); org.closeAllConnections();
  await refuses(/can't be reached/);
  await start(port);
  // The ships under the code go first. If they can't, neither does the rest.
  hangarStatus = 503;
  await call('POST', '/clan/leave').then(r => assert.match(r.body.error, /stopped answering/));
  assert.equal((await saved()).clanFleetCode, code);
  hangarStatus = 200;
  deleteStatus = 500; await refuses(/HTTP 500/, true);
  deleteStatus = 0; await refuses(/didn't confirm/, true);
  deleteStatus = 200;
  confirms = false; await refuses(/didn't confirm/, true);
  confirms = true;

  // ── Leaving ──
  await set(connection);
  assert.deepEqual((await call('GET', '/clan/membership')).body, { canLeave: true, username: 'Me', orgName: 'Nine Tails' });
  sessionStatus = 200;
  log = [];
  const left = call('POST', '/clan/leave');
  assert.equal((await left).status, 200);
  assert.deepEqual(log, ['GET membership', `POST upload/hangar ${code} stop`, 'DELETE membership']);
  assert.deepEqual(await saved(), { clanSyncEnabled: 'false', clanHandle: 'Me', clanAnonymousFleet: 'true' });
  assert.equal(await waiting(), 0);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM vehicles')).n, 1, "the player's own data stays");

  // Nothing is sent afterwards.
  log = [];
  await syncSession(session(2));
  await queueHangarSync(game.id);
  await flushUploads();
  assert.deepEqual([log, await waiting()], [[], 0]);

  // Joining again works, and doesn't send what slipped in while leaving.
  await db.run("INSERT INTO unsent_uploads (kind, payload) VALUES ('session', '{}')");
  assert.equal((await call('PUT', '/settings', {
    clanSyncEnabled: true, clanHandle: 'Me', clanServerUrl: connection.clanServerUrl, clanAuthToken: 'new', clanAnonymousFleet: false,
  })).status, 200);
  while (!log.length) await new Promise(resolve => setTimeout(resolve, 10));
  await flushUploads();
  assert.deepEqual([log, await waiting()], [['POST upload/hangar Me'], 0]);

  // ── With org sync already off ──
  // A code that couldn't be taken back when it was turned off still is when leaving.
  await set({ clanFleetCode: code });
  hangarStatus = 503;
  await leaveAnonymousFleet({ forNewServer: false });
  await set({ clanSyncEnabled: 'false' });
  await flushUploads();
  hangarStatus = 200;
  log = [];
  assert.equal((await call('POST', '/clan/leave')).status, 200);
  assert.deepEqual(log, ['GET membership', `POST upload/hangar ${code} stop`, 'DELETE membership']);

  // ── Only disconnecting ──
  await set(connection);
  log = [];
  assert.equal((await call('POST', '/clan/disconnect')).status, 200);
  assert.deepEqual(log, [`POST upload/hangar ${code} stop`]);
  assert.equal((await saved()).clanAuthToken, undefined);
  await set(connection);
  org.close(); org.closeAllConnections();
  assert.equal((await call('POST', '/clan/disconnect')).status, 200);
  assert.deepEqual(await saved(), { clanSyncEnabled: 'false', clanHandle: 'Me', clanAnonymousFleet: 'true' });

  console.log('leaving the org: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
