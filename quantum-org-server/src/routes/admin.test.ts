import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-admin-test-'));
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'member-token';
  process.env.ADMIN_TOKEN = 'admin-token';

  const { db, initDb } = await import('../db');
  const { requireAuth } = await import('../middleware/auth');
  await initDb();
  await db.run("INSERT INTO members (id, username, status) VALUES ('1', 'ana', 'approved'), ('2', 'eve', 'pending')");

  const app = express().use(express.json(), requireAuth);
  app.use('/members', (await import('./members')).default);
  app.use('/settings', (await import('./settings')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));

  const call = (token: string) => async (method: string, url: string, body?: object) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const member = call('member-token');
  const admin = call('admin-token');

  await db.run(`INSERT INTO member_ships (member_id, name, type, scu_capacity) VALUES
    ('1', 'Caterpillar', 'trading', 576), ('1', 'Prospector', 'mining', 32), ('1', 'Prospector', 'mining', NULL),
    ('2', 'Prospector', 'mining', 32)`);

  assert.equal((await call('wrong')('GET', '/members')).status, 401);

  // What the desktop app and an un-updated bot use keeps working with the shared token.
  assert.deepEqual((await member('GET', '/members?limit=1')).body.map((m: any) => m.username), ['ana']);
  assert.equal((await member('GET', '/settings')).status, 200);
  assert.equal((await member('GET', '/members/ana')).status, 200);

  // The shared token can't manage anything or see who is waiting.
  assert.equal((await member('PATCH', '/members/2/status', { status: 'approved' })).status, 403);
  assert.equal((await member('PATCH', '/settings', { clanName: 'Hijacked' })).status, 403);
  assert.equal((await member('GET', '/members?status=all')).status, 403);
  assert.equal((await member('GET', '/members?status=pending')).status, 403);
  assert.equal((await member('GET', '/members/eve')).status, 404);

  assert.equal((await admin('GET', '/members?status=all')).body.length, 2);
  assert.equal((await admin('PATCH', '/settings', { clanName: 'Nine Tails' })).status, 200);
  assert.equal((await member('GET', '/settings')).body.clanName, 'Nine Tails');
  assert.equal((await admin('PATCH', '/members/2/status', { status: 'approved' })).status, 200);
  assert.equal((await member('GET', '/members')).body.length, 2);

  // Each ship lists its owners, including eve's now they are approved.
  assert.deepEqual((await member('GET', '/members/ships')).body, [
    { name: 'Prospector', type: 'mining', scu_capacity: 32, count: 3, owners: [{ username: 'ana', count: 2 }, { username: 'eve', count: 1 }] },
    { name: 'Caterpillar', type: 'trading', scu_capacity: 576, count: 1, owners: [{ username: 'ana', count: 1 }] },
  ]);

  console.log('admin access: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
