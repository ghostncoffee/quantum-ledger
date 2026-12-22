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
  // A database from before ships had an origin: the update adds it and labels nothing.
  await db.run('ALTER TABLE vehicles DROP COLUMN origin');
  const { id: gameId } = await db.get("SELECT id FROM games WHERE name = 'Star Citizen'");
  await db.run("INSERT INTO vehicles (name, type, game_id) VALUES ('Old', 'other', ?)", [gameId]);
  await initDb();

  const app = express().use(express.json()).use('/api/vehicles', (await import('./vehicles')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/vehicles`;
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    assert.ok(res.ok, `${method} ${url}`);
    return res.json();
  };
  const ships = async () => (await send('GET', '')).map((v: any) => [v.name, v.nickname, v.origin]);
  assert.deepEqual(await ships(), [['Old', null, null]]);

  const { id } = await send('POST', '', { gameId, name: 'Bought', nickname: 'Bee', type: 'mining' });
  await send('POST', '', { gameId, name: 'Odd', type: 'mining', origin: 'gift' });
  assert.deepEqual(await ships(), [['Bought', 'Bee', null], ['Odd', null, null], ['Old', null, null]]);

  // Setting the origin leaves the nickname alone, and it can be cleared again.
  await send('PUT', `/${id}`, { origin: 'in_game' });
  assert.deepEqual((await ships())[0], ['Bought', 'Bee', 'in_game']);
  await send('PUT', `/${id}`, { nickname: 'Bea' });
  assert.deepEqual((await ships())[0], ['Bought', 'Bea', 'in_game']);
  await send('PUT', `/${id}`, { origin: null });
  assert.deepEqual((await ships())[0], ['Bought', 'Bea', null]);
  await send('PUT', `/${id}`, { origin: 'in_game' });

  // An import keeps in-game ships and replaces the rest, however often it runs.
  for (let i = 0; i < 2; i++) {
    await send('POST', '/hangar', { gameId, ships: [{ name: 'Pledged', type: 'other', origin: 'pledge' }] });
    assert.deepEqual(await ships(), [['Bought', 'Bea', 'in_game'], ['Pledged', null, 'pledge']]);
  }

  // Crew sizes survive a restart, which runs initDb again.
  const crew = async (name: string) => {
    const v = await db.get('SELECT crew_min, crew_max FROM vehicles WHERE name = ?', [name]);
    return [v.crew_min, v.crew_max];
  };
  await send('POST', '', { gameId, name: 'Crewed', type: 'multi', crew_min: 2, crew_max: 5 });
  await initDb();
  assert.deepEqual(await crew('Crewed'), [2, 5]);

  // A database that has only the older single crew count gets it copied to both, once.
  await db.run('ALTER TABLE vehicles DROP COLUMN crew_min');
  await db.run('ALTER TABLE vehicles DROP COLUMN crew_max');
  await db.run("UPDATE vehicles SET crew_count = 3 WHERE name = 'Crewed'");
  await initDb();
  assert.deepEqual(await crew('Crewed'), [3, 3]);

  console.log('vehicles: ok');
}

main().then(() => process.exit(0), err => { console.log(err); process.exit(1); });
