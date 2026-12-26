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
  app.use('/mining', (await import('./mining')).default);
  app.use('/salvage', (await import('./salvage')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    assert.ok(res.ok, `${method} ${url} returned ${res.status}`);
    return res.json();
  };
  const newRun = async (gameId: number) =>
    (await db.run("INSERT INTO runs (game_id, type) VALUES (?, 'mining')", [gameId])).lastInsertRowid;
  const run = await newRun(1);
  const next = await newRun(1);
  const { lastInsertRowid: otherGame } = await db.run("INSERT INTO games (name) VALUES ('Another game')");
  const other = await newRun(Number(otherGame));
  const recent = (kind: string, runId = next) => send('GET', `/${kind}/run/${runId}/recent`);

  assert.deepEqual(await recent('mining'), []);
  assert.deepEqual(await recent('salvage'), []);

  // The six logged last, on any run of the same game, in alphabetical order and once each.
  const { id: bag } = await send('POST', '/mining/bags', { runId: run, label: 'Bag' });
  const mine = (material: string, isInert = false): Promise<{ id: number }> =>
    send('POST', `/mining/bags/${bag}/lines`, { runId: run, material, scu: 1, isInert });
  const lines: { id: number }[] = [];
  for (const ore of ['Iron', 'Beryl', 'gold', 'Quartz', 'Agricium', 'Taranite', 'Gold ', 'Borase']) lines.push(await mine(ore));
  await mine('Inert rock', true);
  const six = ['Agricium', 'Beryl', 'Borase', 'Gold', 'Quartz', 'Taranite'];
  assert.deepEqual(await recent('mining'), six);
  assert.deepEqual(await recent('mining', other), []);

  // A typo that is removed again isn't offered.
  const typo = await mine('Glod');
  assert.ok((await recent('mining')).includes('Glod'));
  await send('DELETE', `/mining/lines/${typo.id}`);
  assert.deepEqual(await recent('mining'), six);

  // Ore that went to a refinery stays, in the same order as when it was logged.
  await send('POST', '/mining/refining/sessions', {
    gameId: 1, lines: [{ inputQuantity: 8, outputMaterial: 'Refined', oreLineIds: lines.map(l => l.id) }],
  });
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM mining_ore_lines WHERE is_inert = 0')).n, 0);
  assert.deepEqual(await recent('mining'), six);
  await mine('Iron');
  assert.deepEqual(await recent('mining'), ['Agricium', 'Borase', 'Gold', 'Iron', 'Quartz', 'Taranite']);

  // Salvage has its own list.
  const { id: haul } = await send('POST', '/salvage/hauls', { runId: run, label: 'Haul' });
  for (const material of ['RMC', 'Construction Materials', 'RMC']) {
    await send('POST', `/salvage/hauls/${haul}/lines`, { runId: run, material, quantityScu: 1 });
  }
  assert.deepEqual(await recent('salvage'), ['Construction Materials', 'RMC']);

  console.log('recent materials: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
