import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  const { flushUploads, queueHangarSync } = await import('../lib/clanSync');
  await initDb();

  // Stand-in org server that records uploads, next to the real routes.
  let uploads: any[] = [];
  let collects: Record<string, string> = {};
  const app = express().use(express.json());
  app.get('/api/settings', (_req, res) => { res.json({ clanName: 'Org', wipe: null, ...collects }); });
  app.post('/api/upload/:kind', (req, res) => { uploads.push({ kind: req.params.kind, ...req.body }); res.json({ ok: true, approved: true }); });
  for (const name of ['clan', 'contracts', 'hauling', 'mining', 'missions', 'runs', 'salvage', 'settings', 'vehicles']) {
    app.use(`/${name}`, (await import(`./${name}`)).default);
  }
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const settle = () => new Promise(resolve => setTimeout(resolve, 250)); // uploads are fire-and-forget
  /** The sessions that arrived since the last call. */
  const sessions = async () => {
    await settle();
    const arrived = uploads.filter(u => u.kind === 'session');
    uploads = [];
    return arrived;
  };
  const materials = async () => (await sessions()).map(s => s.data.ore_lines[0].material);

  const { id: gameId } = await db.get("SELECT id FROM games WHERE name = 'Star Citizen'");
  const newRun = async (more = {}) => (await send('POST', '/runs', { gameId, type: 'mining', ...more })).id;
  const held = async (run: number) => (await send('GET', `/runs/${run}`)).heldUploads;
  const mine = async (runId: number, material: string) => {
    const { id } = await send('POST', '/mining/bags', { runId, label: material });
    await send('POST', `/mining/bags/${id}/lines`, { runId, material, scu: 10 });
    await send('POST', `/mining/bags/${id}/commit`, { location: 'ARC-L1' });
    return id;
  };

  // Without org sync there is nothing to hold back.
  assert.equal(await send('GET', '/clan/sharing'), null);
  const early = await newRun({ orgSync: false });
  await mine(early, 'Early');
  assert.equal(await held(early), 0);
  const settings = { clanSyncEnabled: 'true', clanHandle: 'me', clanServerUrl: base, clanServerId: 'id', clanAuthToken: 'token' };
  for (const [key, value] of Object.entries(settings)) await db.run('INSERT INTO settings (key, value) VALUES (?, ?)', [key, value]);

  // ── A run is shared unless the player says otherwise ──
  const shared = await newRun();
  const own = await newRun({ orgSync: false });
  assert.deepEqual([(await send('GET', `/runs/${shared}`)).org_sync, (await send('GET', `/runs/${own}`)).org_sync], [1, 0]);
  await mine(shared, 'Gold');
  await mine(own, 'Quantanium');
  assert.deepEqual(await materials(), ['Gold']);
  assert.equal(await held(own), 1);
  await send('PUT', `/runs/${own}`, { title: 'Mine' });
  assert.equal((await send('GET', `/runs/${own}`)).org_sync, 0, 'another change leaves the switch alone');

  // Corrected, taken back and deleted entries don't come along later.
  const corrected = await mine(own, 'Corrected');
  await send('DELETE', `/mining/bags/${corrected}/commit`);
  assert.equal(await held(own), 1);
  await send('POST', `/mining/bags/${corrected}/commit`, {});
  await send('POST', `/mining/bags/${corrected}/commit`, {});
  assert.equal(await held(own), 2);
  const deleted = await mine(own, 'Deleted');
  await send('DELETE', `/mining/bags/${deleted}`);
  const { id: haul } = await send('POST', '/salvage/hauls', { runId: own, label: 'Haul' });
  await send('POST', `/salvage/hauls/${haul}/commit`, {});
  await send('DELETE', `/salvage/hauls/${haul}/commit`);
  const { id: contract } = await send('POST', '/contracts', { gameId, runId: own, title: 'B', type: 'bounty', agreedPayout: 5 });
  await send('POST', `/contracts/${contract}/complete`, {});
  assert.equal(await held(own), 3);
  await send('DELETE', `/contracts/${contract}`);
  await send('POST', '/hauling', { runId: own, agreedPayout: 1000, legs: [{ cargoType: 'A' }] });
  const [job] = await send('GET', `/hauling/run/${own}`);
  await send('PUT', `/hauling/legs/${job.legs[0].id}`, { status: 'delivered' });
  await settle();
  assert.equal(await held(own), 3);
  await send('DELETE', `/hauling/${job.id}`);
  assert.equal(await held(own), 2);
  assert.deepEqual(await sessions(), []);

  // Sharing the run sends what was held back, once, with the time it happened.
  const [{ payload }] = await db.all('SELECT payload FROM unsent_uploads ORDER BY id');
  await send('PUT', `/runs/${own}`, { orgSync: true });
  const late = await sessions();
  assert.deepEqual(late.map(s => s.data.ore_lines[0].material), ['Quantanium', 'Corrected']);
  assert.equal(late[0].occurred_at, JSON.parse(payload).occurred_at);
  assert.ok(!JSON.stringify(late).includes('ARC-L1'), 'a check-in location can come from telemetry');
  assert.equal(await held(own), 0);
  await flushUploads();
  assert.deepEqual(await sessions(), []);

  // Turned off again, only what comes after that is held back. It goes when the run is deleted.
  await send('PUT', `/runs/${own}`, { orgSync: false });
  await mine(own, 'Bexalite');
  assert.deepEqual(await sessions(), []);
  await send('DELETE', `/runs/${own}`);
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM unsent_uploads')).n, 0);

  // ── A refinery session with ore from both kinds of runs ──
  const secret = await newRun({ orgSync: false });
  const bags = [await mine(shared, 'Iron'), await mine(secret, 'Taranite')];
  await sessions();
  const { id: refinery } = await send('POST', '/mining/refining/sessions', {
    gameId, station: 'ARC-L1', totalCost: 100,
    lines: [
      { bagId: bags[0], inputQuantity: 10, outputMaterial: 'Iron', expectedOutputQty: 8 },
      { bagId: bags[1], inputQuantity: 10, outputMaterial: 'Taranite', expectedOutputQty: 6 },
    ],
  });
  await send('PUT', `/mining/refining/sessions/${refinery}`, { status: 'done' });
  const [part, ...others] = await sessions();
  assert.equal(others.length, 0);
  assert.deepEqual(part.data.outputs, [{ material: 'Iron', quantity: 8 }]);
  assert.ok(!JSON.stringify(part).includes('Taranite'));
  assert.equal(await held(secret), 2);
  await send('PUT', `/runs/${secret}`, { orgSync: true });
  const rest = (await sessions()).find(s => s.session_type === 'refining');
  assert.deepEqual(rest.data.outputs, [{ material: 'Taranite', quantity: 6 }]);
  assert.equal(part.data.total_cost + rest.data.total_cost, 100);
  assert.notEqual(rest.data.entry_id, part.data.entry_id);

  // ── What the org doesn't collect isn't sent ──
  const ship = (name: string) => send('POST', '/vehicles', { name, type: 'other', gameId, origin: 'pledge' });
  const findBlueprint = (name: string) => send('POST', '/missions/import-log', { gameId, lines: [
    '<2026-12-01T10:00:00.000Z> [Trace] Environment: PUB',
    `<2026-12-01T10:00:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Received Blueprint: ${name}: " [12]`,
  ] });
  await ship('Titan');
  await findBlueprint('Coil');
  await settle();
  assert.ok(uploads.some(u => u.kind === 'hangar' && u.ships.length) && uploads.some(u => u.kind === 'blueprints'));

  collects = { shareActivity: 'false', shareBlueprints: 'false', shareShips: 'false' };
  await queueHangarSync(gameId);
  assert.deepEqual(await send('GET', '/clan/sharing'), { activity: false, blueprints: false, ships: false });
  uploads = [];
  await mine(shared, 'Gold');
  await findBlueprint('Laser');
  await ship('Aurora MR');
  await settle();
  assert.deepEqual(uploads.map(u => [u.kind, u.ships]).filter(([, ships]) => ships?.length !== 0), [], 'only an empty ship list');
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM unsent_uploads')).n, 0);
  assert.equal((await db.get("SELECT COUNT(*) AS n FROM vehicles WHERE name IN ('Titan', 'Aurora MR')")).n, 2, 'the player keeps everything');

  // Once the org collects runs again, the app notices by itself.
  collects = {};
  uploads = [];
  await mine(shared, 'Gold');
  assert.deepEqual(await materials(), ['Gold']);
  assert.deepEqual(await send('GET', '/clan/sharing'), { activity: true, blueprints: true, ships: true });

  console.log('run sharing: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
