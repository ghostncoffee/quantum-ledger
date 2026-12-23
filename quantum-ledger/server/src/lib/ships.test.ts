import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findShip, isOldGuess } from './ships';

const scu = (name: string) => findShip(name)?.scu;

// Names as they are on the RSI website, where hangar imports get them.
assert.equal(scu('Carrack Expedition with Pisces Expedition'), 456);
assert.equal(scu('Constellation Mk V Centaurus'), 240);
assert.equal(scu('Constellation Mk IV Phoenix Emerald'), 80);
assert.equal(scu('600i Exploration Module'), 44);
assert.equal(scu('Dragonfly Star Kitten Edition'), 0);
assert.equal(scu('Hyūn'), 32);
assert.equal(scu('Liberator'), 400);
assert.equal(scu('C8R Pisces'), 0);
assert.equal(scu(' MISC  Freelancer max'), 120); // typed by hand
assert.equal(findShip('Not a ship'), null);
// Without the mark, but only if that doesn't leave a choice.
assert.deepEqual(['Andromeda', 'Aquila', 'Phoenix', 'Taurus'].map(name => scu(`RSI Constellation ${name}`)), [96, 96, 80, 174]);
assert.deepEqual(findShip('F7C Hornet'), { scu: 2, type: 'combat' });
assert.equal(findShip('F7C-R Hornet Tracker'), null);
assert.equal(findShip('Aurora'), null);

const old = (name: string, type: string, scu_capacity: number, crew = [1, 1]) =>
  isOldGuess({ name, type, scu_capacity, crew_min: crew[0], crew_max: crew[1] });
assert.ok(old('Liberator', 'other', 8));
assert.ok(old('Carrack', 'multi', 90, [4, 4]));
assert.ok(old('Carrack Expedition', 'multi', 60, [2, 4]));
assert.ok(!old('Liberator', 'trading', 8));
assert.ok(!old('Liberator', 'other', 8, [1, 2]));
assert.ok(!old('Liberator', 'other', 400));

assert.equal(
  fs.readFileSync(path.join(__dirname, 'ships.ts'), 'utf8'),
  fs.readFileSync(path.join(__dirname, '../../../../quantum-org-server/src/lib/ships.ts'), 'utf8'),
  'ships.ts must be the same in the app and the org server',
);

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-ships-test-'));
  const { db, initDb } = await import('../db');
  const { default: express } = await import('express');
  await initDb();
  const game = await db.get("SELECT id FROM games WHERE name = 'Star Citizen'");
  const add = (name: string, type: string, scuCapacity: number, crew = [1, 1]) => db.run(
    'INSERT INTO vehicles (name, type, scu_capacity, crew_min, crew_max, game_id) VALUES (?, ?, ?, ?, ?, ?)', [name, type, scuCapacity, ...crew, game.id]);

  // ── Ships saved by an earlier version ──
  await db.run("DELETE FROM settings WHERE key = 'cargoGuessesRemoved'");
  await add('Carrack', 'multi', 90, [4, 4]);
  await add('Gladius', 'combat', 10);
  await add('Liberator', 'other', 8);
  await add('Mystery', 'other', 8);
  await add('Railen', 'trading', 500, [1, 4]); // typed in
  await initDb();

  const app = express().use(express.json()).use('/vehicles', (await import('../routes/vehicles')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as any).port}/vehicles`;
  const list = async () => ((await (await fetch(url)).json()) as any[]).map(v => [v.name, v.type, v.scu_capacity]);
  assert.deepEqual(await list(), [
    ['Carrack', 'multi', 456], ['Gladius', 'combat', 0], ['Liberator', 'trading', 400], ['Mystery', 'other', null], ['Railen', 'trading', 500],
  ]);
  assert.ok(await db.get("SELECT 1 FROM settings WHERE key = 'clanHangarPending'"), 'the org gets the new amounts');

  // Only once: later, the same values are what someone typed in.
  await add('Mystery 2', 'other', 8);
  await initDb();
  assert.deepEqual((await list()).find(v => v[0] === 'Mystery 2'), ['Mystery 2', 'other', 8]);

  // ── A new import ──
  await fetch(`${url}/hangar`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gameId: game.id, ships: [{ name: '400i', origin: 'pledge' }, { name: 'Mystery', origin: 'pledge' }] }),
  });
  assert.deepEqual(await list(), [['400i', 'multi', 42], ['Mystery', 'other', null]]);
  server.close();
  console.log('ships: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
