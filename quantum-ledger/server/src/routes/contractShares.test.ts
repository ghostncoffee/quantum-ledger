import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

// The game splits contract payments between the players, so the crew gets no share of them in a run.
async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  await initDb();
  const app = express().use(express.json());
  for (const name of ['contracts', 'crew', 'expenses', 'runs']) {
    app.use(`/api/${name}`, (await import(`./${name}`)).default);
  }
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const gameId = 1;
  const { id: member } = await send('POST', '/crew', { gameId, name: 'Alpha' });
  const { id: run } = await send('POST', '/runs', {
    gameId, type: 'contract', crew: [{ crewMemberId: member, payoutType: 'percentage', payoutValue: 25 }],
  });
  /** Checks the run's profit, the part that is shared, and what the crew member is owed. */
  const check = async (profit: number, shared: number) => {
    const r = await send('GET', `/runs/${run}`);
    assert.deepEqual([r.profit, r.sharedProfit], [profit, shared]);
    const { summary } = await send('GET', `/crew/${member}/history`);
    assert.equal(summary.totalOutstanding, shared / 4);
  };
  const contract = async (body: object) => {
    const { id } = await send('POST', '/contracts', { runId: run, type: 'combat', ...body });
    await send('POST', `/contracts/${id}/complete`);
    return id as number;
  };
  const cost = (amount: number) => send('POST', '/expenses', { runId: run, gameId, category: 'fuel', amount });

  const first = await contract({ agreedPayout: 40_000, bonusPayout: 2_000 });
  await check(42_000, 0);
  await contract({ agreedPayout: 30_000, isShared: true, sharedPlayerCount: 3 }); // 10,000 is the player's
  await db.run("INSERT INTO hauling_jobs (run_id, agreed_payout, bonus_payout, status) VALUES (?, 7000, 1000, 'delivered')", [run]);
  await check(60_000, 0);

  // Costs of a run with only contracts are the player's own, and never leave the crew owing money.
  await cost(5_000);
  await check(55_000, 0);

  // Other income is shared as before, after costs.
  await db.run("INSERT INTO sales (run_id, commodity, quantity_sold, price_per_unit, total_revenue) VALUES (?, 'Gold', 1, 25000, 25000)", [run]);
  await check(80_000, 20_000);

  // A run that lost money as a whole is still shared as a loss.
  await cost(90_000);
  await check(-10_000, -10_000);

  // What was settled on a contract in an earlier version still shows as paid.
  const [row] = await send('GET', `/contracts/${first}/crew`);
  await send('PUT', `/contracts/${first}/crew/${row.id}`, { payoutSettled: true, actualPayout: 500 });
  assert.equal((await send('GET', `/crew/${member}/history`)).summary.totalSettled, 500);

  console.log('contractShares: ok');
}

main().then(() => process.exit(0), err => { console.log(err); process.exit(1); });
