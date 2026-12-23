import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-cargo-test-'));
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'shared-token';
  process.env.ADMIN_TOKEN = 'admin-token';
  const { db, initDb } = await import('../db');
  const { requireAuth } = await import('../middleware/auth');
  await initDb();

  // ── Ships an earlier version stored ──
  await db.run("DELETE FROM server_settings WHERE key = 'cargoCorrected'");
  await db.run("INSERT INTO members (id, username, status) VALUES ('1', 'ana', 'approved')");
  await db.run(`INSERT INTO member_ships (member_id, name, type, scu_capacity) VALUES
    ('1', 'Liberator', 'other', 8), ('1', 'Mystery', 'other', 8), ('1', 'Railen', 'trading', 500), ('1', 'Hull A', 'trading', NULL)`);
  await db.run("INSERT INTO anonymous_ships (owner, position, name, type, scu_capacity) VALUES ('x', 0, 'Carrack', 'multi', 90), ('x', 1, 'Pulse', 'combat', 10)");
  await initDb();
  const stored = async (table: string) => (await db.all(`SELECT name, type, scu_capacity FROM ${table}`)).map(s => [s.name, s.type, s.scu_capacity]);
  assert.deepEqual(await stored('member_ships'), [['Liberator', 'trading', 400], ['Mystery', 'other', null], ['Railen', 'trading', 500], ['Hull A', 'trading', 64]]);
  assert.deepEqual(await stored('anonymous_ships'), [['Carrack', 'multi', 456], ['Pulse', 'combat', 0]]);
  await db.run('DELETE FROM anonymous_ships');

  // ── Uploads ──
  const app = express().use(express.json(), requireAuth);
  app.use('/upload', (await import('../routes/upload')).default);
  app.use('/members', (await import('../routes/members')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const call = async (url: string, body?: object) => (await fetch(`http://127.0.0.1:${(server.address() as any).port}${url}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer shared-token' },
    body: body && JSON.stringify(body),
  })).json() as any;
  const fleet = async () => (await call('/members/ships')).map((s: any) => [s.name, s.type, s.scu_capacity]);
  const ships = [{ name: '400i', type: 'other', scu_capacity: 8 }, { name: 'Mystery', type: 'other', scu_capacity: 8 }];
  await call('/upload/hangar', { username: 'ana', ships }); // from an app before 2.1.1
  assert.deepEqual(await fleet(), [['400i', 'multi', 42], ['Mystery', 'other', 0]]);
  await call('/upload/hangar', { username: 'ana', ships, cargo_checked: true }); // someone typed these in
  assert.deepEqual(await fleet(), [['400i', 'multi', 8], ['Mystery', 'other', 8]]); // "other" gives way to a known type

  // Version 2.1.1 of the app has no salvage or racing, and version 2.2 sends them.
  await call('/upload/hangar', { username: 'ana', cargo_checked: true, ships: [
    { name: 'Vulture', type: 'other', scu_capacity: 12 }, { name: 'Mustang Gamma', type: 'combat', scu_capacity: 0 }, { name: 'M50', type: 'racing', scu_capacity: 0 },
  ] });
  assert.deepEqual(await fleet(), [['M50', 'racing', 0], ['Mustang Gamma', 'combat', 0], ['Vulture', 'salvage', 12]]);
  server.close();
  console.log('cargo: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
