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

  const app = express().use(express.json());
  for (const name of ['accounting', 'inventory', 'locations', 'mining', 'runs', 'vehicles', 'wipe']) {
    app.use(`/api/${name}`, (await import(`./${name}`)).default);
  }
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const { id: gameId } = await db.get("SELECT id FROM games WHERE name = 'Star Citizen'");
  const { id: otherGame } = await db.get("SELECT id FROM games WHERE name = 'EVE Online'");
  const all = { blueprints: true, items: true, ships: true };
  const names = async () => (await send('GET', '/vehicles')).body.map((v: any) => v.name);
  const cutoff = async () => (await db.get("SELECT value FROM settings WHERE key = 'lastWipeAt'"))?.value;
  const dump = async () => JSON.stringify(await Promise.all(
    ['blueprints', 'inventory', 'inventory_transactions', 'vehicles', 'runs', 'ledger_entries', 'sales', 'mining_bags']
      .map(t => db.all(`SELECT * FROM ${t} ORDER BY id`))));

  // One ship of each origin, one of them flown on a run that also has ore at a station and a sale.
  const ship = async (name: string, origin: string | null) =>
    (await send('POST', '/vehicles', { gameId, name, type: 'mining', origin })).body.id;
  const flown = await ship('Bought', 'in_game');
  await ship('Pledged', 'pledge');
  await ship('Unknown', null);
  const run = (await send('POST', '/runs', { gameId, type: 'mining', vehicleId: flown })).body.id;
  const bag = (await send('POST', '/mining/bags', { runId: run, label: 'Bag' })).body.id;
  await send('POST', `/mining/bags/${bag}/commit`, { location: 'Lorville' });
  const gold = (await send('POST', '/inventory', { gameId, item: 'Gold', quantity: 5 })).body.id;
  await send('POST', `/inventory/${gold}/adjust`, { type: 'in', quantity: 1, runId: run });
  await send('POST', `/inventory/${gold}/sell`, { quantity: 1, pricePerUnit: 10 });
  await send('POST', '/inventory', { gameId: otherGame, item: 'Tritanium', quantity: 5 });
  await db.run(`INSERT INTO blueprints (game_id, product_name, discovered_at) VALUES
    (?, 'Before', '2026-01-01T00:00:00.000Z'), (?, 'After', '2026-02-01 00:00:00')`, [gameId, gameId]);
  const original = await dump();

  // ── What would go ──
  const preview = (await send('GET', `/wipe?gameId=${gameId}&wipedAt=2026-01-15T00:00:00Z`)).body;
  assert.deepEqual(preview, { counts: { blueprints: 1, items: 0, ships: 0, shipsNotSet: 1 }, last: null });
  // Records from before dates were kept count as old.
  await db.run('UPDATE vehicles SET added_at = NULL');
  assert.equal((await send('GET', `/wipe?gameId=${gameId}&wipedAt=2026-01-15T00:00:00Z`)).body.counts.ships, 1);
  await db.run("UPDATE vehicles SET added_at = (SELECT added_at FROM inventory LIMIT 1)");

  // ── Refusals ──
  assert.equal((await send('POST', '/wipe', { gameId, blueprints: false, items: false, ships: false })).status, 400);
  assert.equal((await send('POST', '/wipe', { gameId, ...all, wipedAt: 'yesterday' })).status, 400);
  assert.equal((await send('POST', '/wipe', { gameId })).status, 400);
  assert.equal(await dump(), original);

  // ── A wipe in the past keeps what came after it ──
  await send('POST', '/wipe', { gameId, ...all, wipedAt: '2026-01-15T00:00:00Z' });
  assert.deepEqual((await db.all('SELECT product_name AS n FROM blueprints')).map(b => b.n), ['After']);
  assert.equal(await cutoff(), '2026-01-15T00:00:00.000Z');
  assert.equal((await names()).length, 3);

  // ── A wipe now ──
  await new Promise(r => setTimeout(r, 1100)); // dates are kept to the second
  const cleared = await send('POST', '/wipe', { gameId, ...all });
  assert.deepEqual(cleared.body, { blueprints: 1, items: 1, ships: 1 });
  assert.deepEqual(await names(), ['Pledged', 'Unknown']);
  assert.deepEqual((await send('GET', '/inventory')).body.map((i: any) => i.item), ['Tritanium']);
  assert.deepEqual((await send('GET', '/mining/committed')).body, []);
  assert.deepEqual((await send('GET', '/locations')).body.filter((l: any) => l.committedBagsCount), []);
  assert.ok((await cutoff()) > '2026-12');
  // The run is as it was, with its ship, and the money stays.
  assert.equal((await send('GET', `/runs/${run}`)).body.vehicle_name, 'Bought');
  assert.equal((await db.all('SELECT * FROM ledger_entries')).length, 1);
  assert.equal((await db.all('SELECT * FROM mining_bags')).length, 1);
  // A hangar import doesn't trip over the ship that is still on a run.
  assert.equal((await send('POST', '/vehicles/hangar', { gameId, ships: [{ name: 'Mole', type: 'mining' }] })).status, 201);
  assert.deepEqual(await names(), ['Mole']);
  await db.run("DELETE FROM vehicles WHERE name = 'Mole'");

  // ── Undo, latest first, back to exactly what there was ──
  const last = (await send('GET', `/wipe?gameId=${gameId}`)).body.last;
  assert.deepEqual([last.blueprints, last.items, last.ships], [1, 1, 1]);
  assert.equal((await send('POST', `/wipe/${last.id - 1}/undo`, { gameId })).status, 409);
  assert.equal((await send('POST', `/wipe/${last.id}/undo`, { gameId })).status, 200);
  assert.equal((await send('POST', `/wipe/${last.id}/undo`, { gameId })).status, 409);
  assert.equal(await cutoff(), '2026-01-15T00:00:00.000Z');
  assert.deepEqual(await names(), ['Bought']); // the import replaced the other two
  assert.equal((await send('GET', '/mining/committed')).body.length, 1);
  await send('POST', `/wipe/${last.id - 1}/undo`, { gameId });
  assert.equal(await cutoff(), undefined);
  assert.equal(JSON.stringify(JSON.parse(await dump()).filter((_: any, i: number) => i !== 3)),
    JSON.stringify(JSON.parse(original).filter((_: any, i: number) => i !== 3)));

  // Undo still works after the run in an item's history was deleted.
  await send('POST', '/wipe', { gameId, ...all, ships: false });
  assert.equal((await send('DELETE', `/runs/${run}`)).status, 200);
  const again = (await send('GET', `/wipe?gameId=${gameId}`)).body.last;
  assert.equal((await send('POST', `/wipe/${again.id}/undo`, { gameId })).status, 200);
  assert.equal((await db.all('SELECT * FROM inventory_transactions WHERE run_id IS NULL')).length, 2);

  // Without org sync there is no org wipe to ask about.
  assert.equal((await send('GET', `/wipe/org?gameId=${gameId}`)).body, null);

  console.log('wipe: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
