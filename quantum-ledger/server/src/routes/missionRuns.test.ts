import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const guid = (n: number) => `3000996c-aaea-456a-919c-${String(n).padStart(12, '0')}`;
const at = (time: string) => `<2026-07-24T${time}Z> [Notice]`;
const notice = (time: string, text: string, id: number, mission = '00000000-0000-0000-0000-000000000000') =>
  `${at(time)} <SHUDEvent_OnNotification> Added notification "${text}: " [${id}] to queue. New queue size: 3, MissionId: [${mission}], ObjectiveId: []`;
/** A mission that ends ten minutes past the hour, and its payout. */
const played = (hour: string, n: number, amount: number, type = 'Complete') => [
  notice(`${hour}:00:00.000`, `Contract Accepted:  Job ${n}`, n, guid(n)),
  `${at(`${hour}:10:00.000`)} <EndMission> Ending mission for player. MissionId[${guid(n)}] Player[Pilot] PlayerId[1] CompletionType[${type}] Reason[Mission Ended]`,
  ...(type === 'Complete' ? [notice(`${hour}:10:00.100`, `Awarded ${amount} aUEC`, 100 + n)] : []),
];

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  await initDb();
  const app = express().use(express.json());
  for (const name of ['accounting', 'contracts', 'crew', 'expenses', 'missions', 'runs']) {
    app.use(`/api/${name}`, (await import(`./${name}`)).default);
  }
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = (method: string, url: string, body?: object) =>
    fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await call(method, url, body);
    const data = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const gameId = 1;
  const load = (...lines: string[]) => send('POST', '/missions/import-log', {
    gameId, lines: [`${at('00:00:00.000')} [Trace] Environment:   PUB`, ...lines],
  });
  const newRun = async (from: string, to: string | null) => {
    const { id } = await send('POST', '/runs', { gameId, type: 'contract', startedAt: `2026-07-24T${from}:00:00.000Z` });
    if (to) await send('PUT', `/runs/${id}`, { status: 'completed', endedAt: `2026-07-24T${to}:00:00.000Z` });
    return id as number;
  };
  const mission = (n: number) => db.get('SELECT * FROM missions WHERE guid = ?', [guid(n)]);
  const income = async () => (await send('GET', `/accounting/summary?gameId=${gameId}`))[0].total_income;
  /** The run's revenue, which must be the same wherever it is shown. */
  const revenue = async (id: number) => {
    const { revenue, profit, costs } = await send('GET', `/runs/${id}`);
    assert.equal(profit, revenue - costs);
    assert.equal((await send('GET', '/runs')).find((r: any) => r.id === id).total_revenue, revenue);
    assert.equal((await send('GET', '/accounting/runs')).find((r: any) => r.id === id).revenue, revenue);
    return revenue;
  };

  // A mission that ends during one run is linked to it. During two runs, or none, it isn't.
  const run = await newRun('01', '03');
  const early = await newRun('05', '08');
  const late = await newRun('07', '09');
  const log = [...played('01', 1, 1000), ...played('04', 2, 200), ...played('07', 3, 30), ...played('02', 4, 0, 'Fail')];
  await load(...log);
  assert.equal((await mission(1)).run_id, run);
  for (const n of [2, 3, 4]) assert.equal((await mission(n)).run_id, null, `mission ${n}`);
  assert.equal(await income(), 1230);
  assert.equal(await revenue(run), 1000);
  assert.equal((await send('GET', `/accounting?runId=${run}`)).length, 1, 'Accounting shows the run');

  // Linking moves a payout between runs. The totals never change.
  const link = async (n: number, runId: number | null) => send('PUT', `/missions/${(await mission(n)).id}/run`, { runId });
  assert.deepEqual((await send('GET', `/missions/run/${early}`)).during.map((m: any) => m.title), ['Job 3']);
  await link(3, early);
  assert.equal(await revenue(early), 30);
  await link(3, late);
  assert.equal(await revenue(early), 0);
  assert.equal(await revenue(late), 30);
  await link(2, run); // from another time
  assert.equal(await revenue(run), 1200);
  assert.equal(await income(), 1230);

  // An unlinked mission stays unlinked when its log is read again.
  await link(1, null);
  await load(...log);
  assert.equal((await mission(1)).run_id, null);
  assert.equal(await revenue(run), 200);
  await link(1, run);

  // A payout taken out of the income leaves the run too, and comes back with it.
  const first = (await mission(1)).id;
  await send('DELETE', `/missions/${first}/income`);
  assert.equal(await revenue(run), 200);
  await send('POST', `/missions/${first}/income`);
  assert.equal(await revenue(run), 1200);
  assert.equal(await income(), 1230);

  // Logged by hand in the run as well: linked, but not counted until the player adds it.
  const byHand = await newRun('10', '12');
  const contract = await send('POST', '/contracts', { runId: byHand, type: 'combat', agreedPayout: 5000 });
  await send('POST', `/contracts/${contract.id}/complete`);
  await db.run("UPDATE contracts SET completed_at = '2026-07-24 10:10:00' WHERE id = ?", [contract.id]);
  await load(...played('10', 5, 5000));
  assert.equal((await mission(5)).run_id, byHand);
  assert.equal(await revenue(byHand), 5000);
  assert.equal(await income(), 6230);

  // Crew shares leave it out: the game already paid each player their own part.
  const member = await send('POST', '/crew', { gameId, name: 'Alpha' });
  await send('POST', `/runs/${run}/crew`, { crewMemberId: member.id, payoutType: 'percentage', payoutValue: 50 });
  assert.equal((await send('GET', `/crew/${member.id}/history`)).summary.totalOutstanding, 0);

  // The balance check counts a payout that telemetry also saw once.
  const { lastInsertRowid: change } = await db.run(
    "INSERT INTO balance_changes (run_id, amount, balance_after, occurred_at, status, ledger_entry_id) VALUES (?, 1000, 0, '2026-07-24T01:10:01.000Z', 'logged', ?)",
    [run, (await mission(1)).ledger_entry_id]);
  await db.run('UPDATE missions SET balance_change_id = ? WHERE id = ?', [change, first]);
  assert.equal((await send('GET', `/runs/${run}`)).loggedChange, 1200);
  await link(1, null);
  assert.equal((await send('GET', `/runs/${run}`)).loggedChange, 1200, 'unlinked, but recorded in Accounting');
  await link(1, run);

  // A mission removed from the list still counts, so the run still shows it.
  await send('DELETE', `/missions/${first}`);
  assert.equal(await revenue(run), 1200);
  assert.equal((await send('GET', `/missions/run/${run}`)).linked.length, 2);

  // Deleting the run keeps the payouts in the totals, once, and the missions without a run.
  await send('POST', '/expenses', { runId: run, gameId, category: 'fuel', amount: 7 });
  const preview = await send('GET', `/runs/${run}/deletion`);
  assert.deepEqual(preview.missions, { count: 2, total: 1200 });
  assert.equal(preview.totals.income, 0);
  assert.equal(preview.ledgerEntries, 0);
  const before = await income();
  await send('DELETE', `/runs/${run}`);
  assert.equal(await income(), before);
  assert.equal((await mission(1)).run_id, null);
  assert.equal((await mission(2)).run_id, null);
  assert.equal(await revenue(late), 30, 'other runs keep theirs');
  assert.equal((await send('GET', '/missions')).find((m: any) => m.title === 'Job 2').counted, true);

  // Refused: runs that don't exist, or are in another game.
  const { id: elsewhere } = await send('POST', '/runs', { gameId: 2, type: 'trading' });
  const { id: second } = await mission(2);
  for (const runId of [run, elsewhere]) assert.equal((await call('PUT', `/missions/${second}/run`, { runId })).status, 404);
  assert.equal((await call('PUT', `/missions/${second}/run`, {})).status, 400);

  console.log('missionRuns: ok');
}

main().then(() => process.exit(0), err => { console.log(err); process.exit(1); });
