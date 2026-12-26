import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  const dataDir = process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-sharing-test-'));
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'shared-token';
  process.env.ADMIN_TOKEN = 'admin-token';

  const { db, initDb } = await import('../db');
  const { requireAuth, requireAdmin } = await import('../middleware/auth');
  await initDb();

  const app = express().use(express.json(), requireAuth);
  for (const name of ['upload', 'members', 'settings', 'org', 'goals', 'blueprints']) {
    app.use(`/${name}`, (await import(`./${name}`)).default);
  }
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
  const member = as('shared-token');
  const admin = as('admin-token');
  const count = async (table: string, where = '1') => (await db.get(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)).n;
  const areas = async () => {
    const { shareActivity, shareBlueprints, shareShips } = (await member('GET', '/settings')).body;
    return [shareActivity, shareBlueprints, shareShips];
  };
  const set = (body: object) => admin('PATCH', '/settings', body);

  // These are what version 2.2.1 of the app sends too.
  const mine = (scu: number, at = '2026-12-20T10:00:00.000Z') => member('POST', '/upload/session', {
    username: 'ana', session_type: 'mining', occurred_at: at,
    data: { entry_id: `mining:${scu}:x`, committed_location: 'secret-place', total_value_estimate: 100, ore_lines: [{ material: 'Gold', scu }] },
  });
  const unlock = (name: string) => member('POST', '/upload/blueprints', { username: 'ana', blueprints: [{ product_name: name, discovered_at: '2026-12-20T10:00:00.000Z' }] });
  const own = (name: string) => member('POST', '/upload/hangar', { username: 'ana', ships: [{ name, type: 'multi', nickname: 'secret-ship' }] });

  await own('Cutlass Black');
  await db.run("UPDATE members SET status = 'approved'");
  assert.deepEqual(await areas(), ['true', 'true', 'true'], 'collected unless the org says otherwise');

  const goal = { activity: 'mining', material: 'Gold', amount: 100 };
  await admin('POST', '/goals', goal);
  const at = new Date(Date.now() + 60_000).toISOString(); // goals count from when they are set
  assert.equal((await mine(5, at)).status, 201);
  await unlock('secret-blueprint');
  await own('Cutlass Black');
  assert.equal((await member('GET', '/goals')).body[0].progress, 5);
  await db.run('VACUUM INTO ?', [path.join(dataDir, 'backup-before-update-4.db')]);
  const files = ['clan-data-server.db', 'backup-before-update-4.db'];
  const isStored = (text: string) => files.filter(file => fs.readFileSync(path.join(dataDir, file)).includes(text));

  // ── Who can change it, and with what ──
  assert.equal((await member('PATCH', '/settings', { shareActivity: false })).status, 403);
  for (const wrong of ['false', 0, null]) assert.equal((await set({ shareActivity: wrong })).status, 400);
  assert.deepEqual(await areas(), ['true', 'true', 'true']);
  assert.equal(await count('uploaded_sessions'), 1);

  // ── Runs ──
  assert.equal((await set({ shareActivity: false })).status, 200);
  assert.deepEqual(await areas(), ['false', 'true', 'true']);
  assert.deepEqual([await count('uploaded_sessions'), await count('goal_contributions'), await count('activity_log', "activity_type = 'mining'")], [0, 0, 0]);
  assert.deepEqual(isStored('secret-place'), [], 'gone from the database file and the copies too');
  assert.deepEqual([await count('member_blueprints'), await count('member_ships'), await count('activity_log')], [1, 1, 1], 'the rest stays');
  assert.deepEqual((await mine(6, at)).body, { ok: true, collected: false }, 'an older app must not keep trying');
  assert.equal(await count('uploaded_sessions'), 0);
  assert.deepEqual((await member('GET', '/goals')).body, []);
  const refused = await admin('POST', '/goals', goal);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /doesn't collect runs/);
  assert.deepEqual((await admin('GET', '/org')).body.sharing, { activity: false, blueprints: true, ships: true });

  // Turned on again, goals start from zero.
  const wipeId = (await member('GET', '/settings')).body.wipe?.id;
  await set({ shareActivity: true });
  assert.equal((await member('GET', '/goals')).body[0].progress, 0);
  assert.equal((await member('GET', '/settings')).body.wipe?.id, wipeId, 'runs are not sent again');
  await mine(7, at);
  assert.equal((await member('GET', '/goals')).body[0].progress, 7);

  // ── Blueprints and ships ──
  await set({ shareBlueprints: false, shareShips: false });
  assert.deepEqual([await count('member_blueprints'), await count('member_ships'), await count('activity_log', "activity_type = 'blueprint'")], [0, 0, 0]);
  assert.deepEqual([...isStored('secret-blueprint'), ...isStored('secret-ship')], []);
  assert.deepEqual((await unlock('Coil')).body, { ok: true, collected: false });
  assert.deepEqual((await own('Titan')).body, { ok: true, collected: false, approved: true });
  assert.deepEqual([await count('member_blueprints'), await count('member_ships'), await count('uploaded_sessions')], [0, 0, 1]);
  const newcomer = await member('POST', '/upload/hangar', { username: 'bob', ships: [] });
  assert.equal(newcomer.body.approved, false);
  assert.equal(await count('members', "username = 'bob' AND status = 'pending'"), 1, 'officers still see new members');
  // A member who wants to be anonymous still is once ships are back.
  await member('POST', '/upload/hangar', { username: 'anonymous#123456789012#', ships: [{ name: 'Idris', type: 'multi' }] });
  assert.equal(await count('anonymous_ships'), 0);

  // Turned on again, apps get to know that they have to send everything again. Saving it twice doesn't repeat that.
  await set({ shareBlueprints: true, shareShips: true });
  const { wipe, fleetIsAnonymous } = (await member('GET', '/settings')).body;
  assert.ok(wipe.id && wipe.id !== wipeId);
  assert.equal(fleetIsAnonymous, true);
  await set({ shareBlueprints: true, shareShips: true });
  assert.equal((await member('GET', '/settings')).body.wipe.id, wipe.id);
  await unlock('Coil');
  assert.equal((await unlock('Coil')).body.inserted, 0);
  assert.equal(await count('member_blueprints'), 1, 'not taken for something from before a wipe');

  // ── Uploads that arrive while an area is turned off ──
  await Promise.all([...Array.from({ length: 10 }, (_, i) => mine(10 + i, at)), set({ shareActivity: false }), ...Array.from({ length: 10 }, (_, i) => mine(20 + i, at))]);
  assert.deepEqual([await count('uploaded_sessions'), await count('goal_contributions'), await count('activity_log', "activity_type = 'mining'")], [0, 0, 0]);

  console.log('sharing: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
