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
  for (const name of ['runs', 'trading', 'sales']) app.use(`/api/${name}`, (await import(`./${name}`)).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${JSON.stringify(data)}`);
    return data;
  };

  const { id: runId } = await send('POST', '/runs', { gameId: 1, type: 'trading', startedAt: '2026-12-26T18:05:00.000Z' });
  const buy = async (boxQuantity: number, scuPerBox: number, buyPricePerUnit: number): Promise<number> =>
    (await send('POST', '/trading', { runId, commodity: 'Dymantium', boxQuantity, scuPerBox, buyPricePerUnit })).id;
  const sell = async (tradingEntryId: number, quantitySold: number, pricePerUnit: number, totalRevenue?: number): Promise<number> =>
    (await send('POST', '/sales', { runId, tradingEntryId, commodity: 'Dymantium', quantitySold, pricePerUnit, totalRevenue })).id;
  const entry = async (id: number) => (await send('GET', `/trading/run/${runId}`)).find((e: any) => e.id === id);
  const revenue = async () => (await send('GET', `/runs/${runId}`)).revenue;
  const stock = async () => (await db.get("SELECT quantity FROM inventory WHERE item = 'Dymantium'")).quantity;

  // One box of 4 SCU, sold whole.
  const first = await buy(1, 4, 82110);
  const sale = await sell(first, 4, 25300, 101200);
  assert.deepEqual([(await entry(first)).status, await revenue(), await stock()], ['sold', 101200, 0]);

  // Deleting the sale makes the cargo unsold again.
  await send('DELETE', `/sales/${sale}`);
  assert.deepEqual([(await entry(first)).status, await revenue(), await stock()], ['in_transit', 0, 4]);

  // The total is kept as entered. Without one, as older sales were sent, it is worked out.
  await sell(first, 3, 100 / 3, 100);
  assert.equal(await revenue(), 100);
  await sell(first, 1, 50);
  assert.deepEqual([(await entry(first)).status, await revenue()], ['sold', 150]);

  // Deleting cargo takes its sales along, and leaves other cargo alone.
  const second = await buy(2, 4, 80000);
  await sell(second, 4, 25000, 100000);
  assert.deepEqual([(await entry(second)).status, await revenue(), await stock()], ['partial', 100150, 4]);
  await send('DELETE', `/trading/${first}`);
  assert.deepEqual([await revenue(), await stock()], [100000, 4]);
  await send('DELETE', `/trading/${second}`);
  assert.deepEqual([await revenue(), await stock()], [0, 0]);

  // A sale whose cargo an older version deleted can still be deleted, without bringing the cargo back.
  const third = await buy(1, 4, 82200);
  const lost = await sell(third, 4, 102000);
  await db.run('DELETE FROM trading_entries WHERE id = ?', [third]);
  assert.equal(await revenue(), 408000);
  await send('DELETE', `/sales/${lost}`);
  assert.deepEqual([await revenue(), await stock()], [0, 0]);

  console.log('trading: ok');
}

main().then(() => process.exit(0), err => { console.log(err); process.exit(1); });
