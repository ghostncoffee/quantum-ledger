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
  // The same as below, or the test fails when the clock moves on to the next second in between.
  await db.run("UPDATE vehicles SET added_at = (SELECT added_at FROM inventory LIMIT 1)");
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

  // ── Partial wipes: each takes only its own part, and undo brings back exactly that ──
  const TABLES = { blueprints: 'blueprints', items: 'inventory', ships: 'vehicles WHERE wipe_id IS NULL' };
  await ship('Bought again', 'in_game');
  await new Promise(r => setTimeout(r, 1100));
  const sizes = async () => Object.fromEntries(await Promise.all(Object.entries(TABLES)
    .map(async ([part, from]) => [part, (await db.get(`SELECT COUNT(*) AS n FROM ${from}`)).n])));
  const full = await dump();
  const had = await sizes();
  for (const part of ['blueprints', 'items', 'ships'] as const) {
    const only = { blueprints: false, items: false, ships: false, [part]: true };
    const { body } = await send('POST', '/wipe', { gameId, ...only });
    assert.ok(body[part] > 0, part);
    assert.deepEqual(await sizes(), { ...had, [part]: had[part] - body[part] });
    assert.equal(await cutoff() !== undefined, part === 'blueprints'); // logs only leave out blueprints that were wiped
    assert.equal((await send('GET', '/mining/committed')).body.length, part === 'items' ? 0 : 1);
    const { last: undoable } = (await send('GET', `/wipe?gameId=${gameId}`)).body;
    assert.deepEqual([undoable.blueprints, undoable.items, undoable.ships],
      ['blueprints', 'items', 'ships'].map(p => (p === part ? body[part] : null)));
    await send('POST', `/wipe/${undoable.id}/undo`, { gameId });
    assert.equal(await dump(), full, part);
  }

  // Undo still works after the run in an item's history was deleted.
  await send('POST', '/wipe', { gameId, ...all, ships: false });
  assert.equal((await send('DELETE', `/runs/${run}`)).status, 200);
  const again = (await send('GET', `/wipe?gameId=${gameId}`)).body.last;
  assert.equal((await send('POST', `/wipe/${again.id}/undo`, { gameId })).status, 200);
  assert.equal((await db.all('SELECT * FROM inventory_transactions WHERE run_id IS NULL')).length, 2);

  // Without org sync there is no org wipe to ask about.
  const org = async () => (await send('GET', `/wipe/org?gameId=${gameId}`)).body;
  assert.equal(await org(), null);

  // ── The org's wipe: only what it took, and one date at a time ──
  const put = (key: string, value: string) => db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, value]);
  await put('clanSyncEnabled', 'true');
  await put('clanServerUrl', 'http://127.0.0.1:9');
  await put('clanServerId', 'x');
  await put('clanAuthToken', 'x');
  await put('clanHandle', 'x');
  const orgWiped = (blueprintsBefore: string | null, shipsBefore: string | null) =>
    put('clanWipe', JSON.stringify({ id: String(Math.random()), blueprintsBefore, shipsBefore }));
  const [older, newer] = ['2099-01-01T00:00:00.000Z', '2099-02-01T00:00:00.000Z'];
  const has = await sizes();
  const oldShips = (await send('GET', `/wipe?gameId=${gameId}`)).body.counts.ships;
  await orgWiped(older, older);
  assert.deepEqual(await org(), { wipedAt: older, blueprints: has.blueprints, ships: oldShips, everything: true });
  await orgWiped(newer, null);
  assert.deepEqual(await org(), { wipedAt: newer, blueprints: has.blueprints, ships: 0, everything: false });
  await orgWiped(older, newer);
  assert.deepEqual(await org(), { wipedAt: newer, blueprints: 0, ships: oldShips, everything: false });
  await send('POST', '/wipe/org/settle', { gameId });
  assert.deepEqual(await org(), { wipedAt: older, blueprints: has.blueprints, ships: 0, everything: false });
  await send('POST', '/wipe', { gameId, blueprints: true, items: false, ships: false });
  assert.equal(await org(), null);

  console.log('wipe: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
