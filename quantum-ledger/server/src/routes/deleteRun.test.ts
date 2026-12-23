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
  for (const name of ['accounting', 'contracts', 'crew', 'expenses', 'inventory', 'mining', 'runs', 'sales', 'trading']) {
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
  const { id: gameId } = await db.get("SELECT id FROM games WHERE name = 'Star Citizen'");
  const summary = async () => (await send('GET', `/accounting/summary?gameId=${gameId}`))[0];
  const stock = async () => Object.fromEntries(
    (await send('GET', '/inventory')).map((i: any) => [i.item, [i.quantity, i.unit_cost]]));
  const newRun = async (type = 'trading', crew: object[] = []) => (await send('POST', '/runs', { gameId, type, crew })).id;
  const sell = (runId: number, commodity: string, quantitySold: number, pricePerUnit = 10) =>
    send('POST', '/sales', { runId, commodity, quantitySold, pricePerUnit });
  const buy = (runId: number, commodity: string, quantity: number, price: number) =>
    send('POST', '/trading', { runId, commodity, quantityBought: quantity, buyPricePerUnit: price });

  // Another run and some stock of its own, which must come through untouched.
  const other = await newRun();
  await send('POST', '/inventory', { gameId, item: 'Gold', quantity: 100, unitCost: 5 });
  await send('POST', '/inventory', { gameId, item: 'Agricium', quantity: 10 });
  await sell(other, 'Gold', 20);
  await send('POST', '/expenses', { runId: other, gameId, category: 'fuel', amount: 7 });
  const totalsBefore = await summary();
  const stockBefore = await stock();

  // A run with everything that counts somewhere.
  const member = await send('POST', '/crew', { gameId, name: 'Alpha' });
  const run = await newRun('trading', [{ crewMemberId: member.id }]);
  const crewRow = (await send('GET', `/runs/${run}/crew`))[0];
  await send('PUT', `/runs/${run}/crew/${crewRow.id}`, { payoutSettled: 1, actualPayout: 40 });
  await send('POST', '/expenses', { runId: run, gameId, category: 'fuel', amount: 30 });
  await buy(run, 'Gold', 100, 15);
  await sell(run, 'Gold', 150);
  await sell(run, 'Agricium', 25); // only 10 in stock
  await buy(run, 'Titanium', 8, 3);
  // A job from this run's ore: one sale from the Refining page, one linked to it by the other run.
  const { lastInsertRowid: bag } = await db.run("INSERT INTO mining_bags (run_id, label) VALUES (?, 'A')", [run]);
  const session = await send('POST', '/mining/refining/sessions', {
    gameId, station: 'ARC-L1', lines: [{ bagId: bag, inputQuantity: 5, outputMaterial: 'Quantanium' }],
  });
  const job = await db.get('SELECT id FROM refining_jobs WHERE bag_id = ?', [bag]);
  assert.ok(job);
  await db.run('UPDATE refining_jobs SET output_quantity = 4 WHERE id = ?', [job.id]);
  await send('PUT', `/mining/refining/sessions/${session.id}`, { status: 'done' });
  assert.equal((await stock()).Quantanium[0], 4);
  await send('POST', '/sales', { refiningJobId: job.id, commodity: 'Quantanium', quantitySold: 1, pricePerUnit: 9 });
  await send('POST', '/sales', { runId: other, refiningJobId: job.id, commodity: 'Quantanium', quantitySold: 0, pricePerUnit: 0 });
  // An entry added in Accounting is kept.
  await send('POST', '/accounting', { gameId, runId: run, type: 'income', category: 'tip', amount: 3, description: 'Tip' });

  const totalsWith = await summary();
  const preview = await send('GET', `/runs/${run}/deletion`);
  assert.deepEqual(preview.sales, { count: 3, total: 1759 });
  assert.deepEqual(preview.totals, { income: 1759, expenses: 30 + 1500 + 24, crewPayouts: 40 });
  assert.equal(preview.ledgerEntries, 1);
  assert.deepEqual(preview.stock.map((s: any) => [s.item, s.from, s.to]),
    [['Agricium', 0, 10], ['Gold', 30, 80], ['Quantanium', 4, 0], ['Titanium', 8, 0]]);
  assert.deepEqual(await summary(), totalsWith, 'the preview changes nothing');

  await send('DELETE', `/runs/${run}`);
  const totalsAfter = await summary();
  assert.equal(totalsAfter.total_income, totalsBefore.total_income + 3);
  assert.equal(totalsAfter.total_income, totalsWith.total_income - preview.totals.income);
  assert.equal(totalsAfter.total_expenses, totalsBefore.total_expenses);
  assert.equal(totalsAfter.total_crew_payouts, totalsBefore.total_crew_payouts);
  const stockAfter = await stock();
  assert.deepEqual(stockAfter.Gold, stockBefore.Gold);
  assert.deepEqual(stockAfter.Agricium, stockBefore.Agricium);
  for (const table of ['refining_jobs', 'refinery_sessions', 'trading_entries']) {
    assert.equal(Number((await db.get(`SELECT COUNT(*) AS n FROM ${table}`)).n), 0, table);
  }
  assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM sales')).n), 2, "the other run's sales stay");
  assert.equal((await fetch(`${base}/runs/${run}/deletion`)).status, 404);

  // What was sold elsewhere can't come out of stock that arrived later.
  const mined = await newRun();
  await buy(mined, 'Copper', 100, 2);
  await sell(other, 'Copper', 100);
  await buy(other, 'Copper', 50, 4);
  await send('DELETE', `/runs/${mined}`);
  assert.deepEqual((await stock()).Copper, [50, 4]);

  // A trading entry deleted earlier already took its stock back out.
  const undone = await newRun();
  const entry = await buy(undone, 'Gold', 10, 5);
  await send('DELETE', `/trading/${entry.id}`);
  await send('DELETE', `/runs/${undone}`);
  assert.equal((await stock()).Gold[0], stockBefore.Gold[0]);

  // A refinery fee shared by two runs: deleting one takes only its own part.
  const bagOf = async (runId: number) => (await db.run('INSERT INTO mining_bags (run_id) VALUES (?)', [runId])).lastInsertRowid;
  const shared = await newRun();
  await send('POST', '/mining/refining/sessions', { gameId, totalCost: 100, lines: [
    { bagId: await bagOf(shared), inputQuantity: 30, outputMaterial: 'Iron' }, { bagId: await bagOf(other), inputQuantity: 10, outputMaterial: 'Iron' },
  ] });
  const withFee = (await summary()).total_expenses;
  assert.equal((await send('GET', `/runs/${shared}/deletion`)).totals.expenses, 75);
  await send('DELETE', `/runs/${shared}`);
  assert.equal((await summary()).total_expenses, withFee - 75);
  assert.equal((await send('GET', `/runs/${other}`)).refineryFees, 25);
  assert.equal((await send('GET', `/mining/run/${other}`)).refiningJobs[0].fee, 25);

  console.log('deleteRun: ok');
}

main().then(() => process.exit(0), err => { console.log(err); process.exit(1); });
