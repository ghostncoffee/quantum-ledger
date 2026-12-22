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
  for (const name of ['crew', 'inventory', 'runs', 'sales', 'vehicles']) {
    app.use(`/api/${name}`, (await import(`./${name}`)).default);
  }
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const send = async (method: string, url: string, body?: object): Promise<{ status: number; body: any }> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const count = async (table: string) => Number((await db.get(`SELECT COUNT(*) AS n FROM ${table}`)).n);
  console.error = () => {}; // the refusals below are logged, as they should be

  const { id: gameId } = await db.get("SELECT id FROM games WHERE name = 'Star Citizen'");

  // A crew row with nobody chosen, or somebody since deleted, is refused without leaving a run behind.
  for (const crewMemberId of [0, '', 999]) {
    const res = await send('POST', '/runs', { gameId, type: 'mining', crew: [{ crewMemberId }] });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /crew/);
  }
  assert.equal(await count('runs'), 0);

  // Records in use say why they can't be deleted, and stay.
  const crew = await send('POST', '/crew', { gameId, name: 'Alpha' });
  const vehicle = await send('POST', '/vehicles', { gameId, name: 'Prospector', type: 'mining' });
  const run = await send('POST', '/runs', {
    gameId, type: 'mining', vehicleId: vehicle.body.id, crew: [{ crewMemberId: crew.body.id }],
  });
  assert.equal(run.status, 201);
  await send('POST', '/sales', { runId: run.body.id, commodity: 'Gold', quantitySold: 1, pricePerUnit: 1 });
  const refused: [string, string, object | undefined, RegExp][] = [
    ['DELETE', `/crew/${crew.body.id}`, undefined, /on a run or contract/],
    ['DELETE', `/vehicles/${vehicle.body.id}`, undefined, /used on a run/],
    ['POST', '/vehicles/hangar', { gameId, ships: [{ name: 'Mole', type: 'mining' }] }, /Nothing was changed/],
    ['DELETE', `/runs/${run.body.id}`, undefined, /sales/],
  ];
  for (const [method, url, body, reason] of refused) {
    const res = await send(method, url, body);
    assert.equal(res.status, 409, `${method} ${url}`);
    assert.match(res.body.error, reason);
  }
  for (const table of ['crew_members', 'vehicles', 'runs']) assert.equal(await count(table), 1, table);

  // Selling more than there is says how much there is.
  const item = await send('POST', '/inventory', { gameId, item: 'Gold', quantity: 5 });
  const sale = await send('POST', `/inventory/${item.body.id}/sell`, { quantity: 6, pricePerUnit: 1 });
  assert.equal(sale.status, 400);
  assert.match(sale.body.error, /only 5 in stock/);

  console.log('refusals: ok');
}

main().then(() => process.exit(0), err => { console.log(err); process.exit(1); });
