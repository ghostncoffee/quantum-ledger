import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  await initDb();

  // Stand-in org server that records uploads, next to the real routes.
  const uploads: any[] = [];
  const app = express().use(express.json());
  app.post('/api/upload/session', (req, res) => { uploads.push(req.body); res.json({ ok: true }); });
  app.use('/hauling', (await import('./hauling')).default);
  app.use('/mining', (await import('./mining')).default);
  app.use('/salvage', (await import('./salvage')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const settings = { clanSyncEnabled: 'true', clanHandle: 'me', clanServerUrl: base, clanServerId: 'id', clanAuthToken: 'token' };
  for (const [key, value] of Object.entries(settings)) {
    await db.run('INSERT INTO settings (key, value) VALUES (?, ?)', [key, value]);
  }
  const send = async (method: string, url: string, body: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.ok(res.ok, `${method} ${url} returned ${res.status}`);
    return res.json();
  };
  const settle = () => new Promise(resolve => setTimeout(resolve, 200)); // uploads are fire-and-forget

  const game = await db.get("SELECT id FROM games WHERE name = 'Star Citizen'");
  const { lastInsertRowid: runId } = await db.run("INSERT INTO runs (game_id, type) VALUES (?, 'hauling')", [game.id]);

  // A haul is uploaded once, when its last leg is delivered. Later edits don't repeat it.
  const { id: jobId } = await send('POST', '/hauling', { runId, agreedPayout: 1000, legs: [{ cargoType: 'A' }, { cargoType: 'B' }] });
  const legs = await db.all('SELECT id FROM hauling_legs WHERE job_id = ? ORDER BY id', [jobId]);
  await send('PUT', `/hauling/legs/${legs[0].id}`, { status: 'delivered' });
  await settle();
  assert.equal(uploads.length, 0);
  await send('PUT', `/hauling/legs/${legs[1].id}`, { status: 'delivered' });
  await send('PUT', `/hauling/legs/${legs[1].id}`, { dropoffLocation: 'Area18' });
  await settle();
  assert.equal(uploads.length, 1);
  assert.equal(uploads[0].data.agreed_payout, 1000);

  // Inert material isn't ore, so it isn't uploaded.
  const { id: bagId } = await send('POST', '/mining/bags', { runId, label: 'Bag 1' });
  await send('POST', `/mining/bags/${bagId}/lines`, { runId, material: 'Gold', scu: 5 });
  await send('POST', `/mining/bags/${bagId}/lines`, { runId, material: 'Inert', scu: 20, isInert: true });
  await send('POST', `/mining/bags/${bagId}/commit`, { location: 'ARC-L1' });
  await settle();
  assert.deepEqual(uploads[1].data.ore_lines, [{ material: 'Gold', scu: 5, quality: null }]);

  // Check-in and refinery locations can come from game telemetry, so they are never uploaded.
  const { id: haulId } = await send('POST', '/salvage/hauls', { runId, label: 'Haul 1' });
  await send('POST', `/salvage/hauls/${haulId}/commit`, { location: 'ARC-L1' });
  const { id: refineryId } = await send('POST', '/mining/refining/sessions', {
    station: 'ARC-L1', gameId: game.id, lines: [{ inputQuantity: 5, outputMaterial: 'Gold', expectedOutputQty: 4 }],
  });
  await send('PUT', `/mining/refining/sessions/${refineryId}`, { status: 'done' });
  await settle();
  assert.deepEqual(uploads.slice(1).map(u => u.session_type), ['mining', 'salvage', 'refining']);
  assert.ok(!JSON.stringify(uploads.slice(1)).includes('ARC-L1'));

  // Taking a bag or haul back and checking it in again keeps its id, so that org goals don't count it twice.
  const ids = uploads.slice(1).map(u => u.data.entry_id);
  assert.equal(new Set(ids).size, 3);
  for (const id of ids) assert.match(id, /^(mining|salvage|refining):\d+:\d{4}-/);
  await send('DELETE', `/mining/bags/${bagId}/commit`, {});
  await send('POST', `/mining/bags/${bagId}/commit`, {});
  await send('DELETE', `/salvage/hauls/${haulId}/commit`, {});
  await send('POST', `/salvage/hauls/${haulId}/commit`, {});
  await settle();
  assert.deepEqual(uploads.slice(4).map(u => u.data.entry_id), ids.slice(0, 2));

  // Once a refinery took all its ore, the bag is filled again. That is new ore, so goals count it too.
  const [ore] = await db.all('SELECT id FROM mining_ore_lines WHERE bag_id = ? AND is_inert = 0', [bagId]);
  await send('POST', '/mining/refining/sessions', { gameId: game.id, lines: [{ bagId, inputQuantity: 5, outputMaterial: 'Gold', oreLineIds: [ore.id] }] });
  await send('POST', `/mining/bags/${bagId}/lines`, { runId, material: 'Gold', scu: 7 });
  await send('POST', `/mining/bags/${bagId}/commit`, {});
  await settle();
  assert.equal(uploads.length, 7);
  assert.ok(!ids.includes(uploads[6].data.entry_id));

  console.log('session uploads: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
