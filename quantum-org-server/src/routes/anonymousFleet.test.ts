import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createClient } from '@libsql/client';
import express from 'express';

async function main(): Promise<void> {
  const dataDir = process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-anonymous-test-'));
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'shared-token';
  process.env.ADMIN_TOKEN = 'admin-token';

  const { db, initDb } = await import('../db');
  const { requireAuth, requireAdmin } = await import('../middleware/auth');
  const { dropOldCodes } = await import('../lib/anonymousFleet');
  await initDb();

  const app = express().use(express.json(), requireAuth);
  app.use('/upload', (await import('./upload')).default);
  app.use('/members', (await import('./members')).default);
  app.use('/settings', (await import('./settings')).default);
  app.use('/wipe', requireAdmin, (await import('./wipe')).default);
  app.use('/discord', requireAdmin, (await import('./discord')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));

  const as = (token: string) => async (method: string, url: string, body?: object) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const shared = as('shared-token');
  const admin = as('admin-token');
  const send = async (username: string, ships: string[], extra = {}) => (await shared('POST', '/upload/hangar', {
    username, ships: ships.map(name => ({ name, type: 'multi', nickname: `${username}s own` })), ...extra,
  }));
  const fleet = async () => Object.fromEntries((await shared('GET', '/members/ships')).body
    .map((s: any) => [s.name, [s.count, ...s.owners.map((o: any) => o.username)]]));
  const settings = async () => {
    const { anonymousFleet, fleetIsAnonymous, anonymousFleetMembers } = (await admin('GET', '/settings')).body;
    return [anonymousFleet, fleetIsAnonymous, anonymousFleetMembers];
  };
  const count = async (table: string) => (await db.get(`SELECT COUNT(*) AS count FROM ${table}`)).count;
  const memberId = async (name: string) => (await db.get('SELECT id FROM members WHERE username = ?', [name])).id;

  assert.equal((await send('ana', ['Cutlass', 'Prospector'])).body.approved, false);
  await db.run("UPDATE members SET status = 'approved', discord_id = '1' WHERE username = 'ana'");
  assert.equal((await send('ana', ['Cutlass', 'Prospector'])).body.approved, true);
  await send('bob', ['Cutlass']);
  await db.run("UPDATE members SET status = 'approved' WHERE username = 'bob'");
  await send('eve', ['Idris']); // not approved
  const backups = ['backup-before-update-3.db', 'backup-before-update-4.db'];
  for (const file of backups) await db.run('VACUUM INTO ?', [path.join(dataDir, file)]);
  const named = { Cutlass: [2, 'ana', 'bob'], Prospector: [1, 'ana'] };
  assert.deepEqual(await fleet(), named);
  assert.deepEqual(await settings(), ['false', false, 0]);

  // ── One member's app sends a code ──
  const code = 'anonymous#123456789012#';
  const membersBefore = await db.all('SELECT * FROM members');
  assert.equal((await send(code, ['Carrack'])).status, 200);
  assert.deepEqual(await db.all('SELECT * FROM members'), membersBefore, 'the code leaves no trace on a member');
  assert.deepEqual(await fleet(), { Cutlass: [2], Prospector: [1], Carrack: [1] });
  assert.deepEqual(await settings(), ['false', true, 1]);
  assert.equal((await shared('GET', '/settings')).body.anonymousFleetMembers, undefined);
  assert.equal(await count('member_ships'), 0);
  assert.deepEqual((await admin('GET', '/members/ana')).body.ships, []);
  const linked = (await admin('GET', '/discord/members/1')).body;
  assert.deepEqual([linked.ships, linked.fleetIsAnonymous], [[], true]);

  // Neither the database file nor the copies from before updates still link them.
  for (const file of ['clan-data-server.db', ...backups]) {
    assert.ok(!fs.readFileSync(path.join(dataDir, file)).includes('anas own'), `${file} still has ana's ships`);
  }
  const copy = createClient({ url: `file:${path.join(dataDir, backups[0])}` });
  assert.equal((await copy.execute('SELECT COUNT(*) AS n FROM members')).rows[0].n, 3, 'the rest of the copy stays');
  copy.close();

  // Every other app sends ships as always. They replace the member's earlier list, without an owner.
  await Promise.all([send('ana', ['Cutlass']), send('bob', ['Cutlass', 'Vulture'])]);
  assert.deepEqual(await fleet(), { Cutlass: [2], Carrack: [1], Vulture: [1] });
  assert.equal(await count('member_ships'), 0);
  const stored = JSON.stringify(await db.all('SELECT * FROM anonymous_ships'));
  for (const trace of ['ana', 'bob', await memberId('ana'), await memberId('bob')]) assert.ok(!stored.includes(`"${trace}`));

  // Approval still decides whose ships count.
  await admin('PATCH', `/members/${await memberId('bob')}/status`, { status: 'rejected' });
  assert.deepEqual(await fleet(), { Carrack: [1], Cutlass: [1] });
  await admin('PATCH', `/members/${await memberId('bob')}/status`, { status: 'approved' });

  // The stored order doesn't follow the order in which apps sent their ships.
  await send('anonymous#000000000001#', ['Idris']);
  assert.deepEqual((await db.all('SELECT code FROM anonymous_codes')).map(c => c.code), ['anonymous#000000000001#', code]);
  const owners = (await db.all('SELECT DISTINCT owner FROM anonymous_ships')).map(s => s.owner);
  assert.deepEqual(owners, [...owners].sort());
  await send('anonymous#000000000001#', [], { stop: true });

  // ── The org's switch ──
  // Turning it off keeps the fleet anonymous while a member still uses a code.
  assert.equal((await shared('PATCH', '/settings', { anonymousFleet: true })).status, 403);
  await admin('PATCH', '/settings', { anonymousFleet: true });
  await send(code, [], { stop: true });
  assert.deepEqual(await settings(), ['true', true, 0]);
  assert.deepEqual(await fleet(), { Cutlass: [2], Vulture: [1] });
  await send(code, []); // without ships it still counts
  await admin('PATCH', '/settings', { anonymousFleet: false });
  assert.deepEqual(await settings(), ['false', true, 1]);
  assert.deepEqual(await fleet(), { Cutlass: [2], Vulture: [1] });

  // Once nobody asks for it, owners come back.
  await send(code, [], { stop: true });
  assert.deepEqual(await fleet(), { Cutlass: [2, 'ana', 'bob'], Vulture: [1, 'bob'] });
  assert.equal(await count('anonymous_ships'), 0);

  // ── Codes that go quiet ──
  await send(code, ['Carrack']);
  await db.run("UPDATE anonymous_codes SET seen_on = date('now', '-30 days')");
  await dropOldCodes();
  assert.equal((await fleet()).Carrack[0], 1);
  await db.run("UPDATE anonymous_codes SET seen_on = date('now', '-31 days')");
  await dropOldCodes();
  assert.deepEqual(await fleet(), { Cutlass: [2, 'ana', 'bob'], Vulture: [1, 'bob'] });

  // ── Other ways to delete ships ──
  await send(code, ['Carrack']);
  await admin('DELETE', `/members/${await memberId('bob')}`);
  assert.deepEqual(await fleet(), { Carrack: [1], Cutlass: [1] });
  assert.equal((await admin('GET', '/wipe')).body.counts.ships, 3); // with eve's
  await admin('POST', '/wipe', { blueprints: false, ships: true });
  assert.deepEqual(await fleet(), {});
  assert.deepEqual(await settings(), ['false', true, 1]);

  // ── What the file and the log give away ──
  // Someone alone in the fleet clears their ships by name and then sends a code.
  await send(code, [], { stop: true });
  await send('ana', ['Secret Ship']);
  const file = () => fs.readFileSync(path.join(dataDir, 'clan-data-server.db'));
  assert.ok(file().includes('anas own'));
  const logged: string[] = [];
  const realLog = console.log;
  console.log = (line: string) => { logged.push(line); };
  await send('ana', []);
  assert.ok(!file().includes('anas own'));
  await send(code, ['Secret Ship']);
  console.log = realLog;
  assert.deepEqual(logged.filter(line => /ana|anonymous#/i.test(line)), []);

  // What an earlier version left behind goes once, at the first start.
  await db.run('PRAGMA secure_delete = OFF');
  await db.run("INSERT INTO server_settings (key, value) VALUES ('x', 'left behind')");
  await db.run("DELETE FROM server_settings WHERE key IN ('x', 'databaseCleaned')");
  assert.ok(file().includes('left behind'));
  await initDb();
  assert.ok(!file().includes('left behind'));

  // ── Names like a code ──
  for (const name of ['anonymous#1245#', 'Anonymous#x']) assert.equal((await send(name, ['Idris'])).status, 400);
  assert.equal((await shared('POST', '/upload/blueprints', { username: code, blueprints: [] })).status, 400);
  assert.equal(await count('members'), 2);

  server.close();
  console.log('anonymous fleet: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
