import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-payouts-'));
process.env.DATA_DIR = dir; // read when ../db loads, so the imports below must stay dynamic

const at = (time: string) => `<2026-07-24T${time}Z> [Notice]`;
const guid = (n: number) => `3000996c-aaea-456a-919c-${String(n).padStart(12, '0')}`;
const notice = (time: string, text: string, id: number, mission = '00000000-0000-0000-0000-000000000000') =>
  `${at(time)} <SHUDEvent_OnNotification> Added notification "${text}: " [${id}] to queue. New queue size: 3, MissionId: [${mission}], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`;
const accept = (time: string, n: number) => notice(time, `Contract Accepted:  Job ${n}`, n, guid(n));
const end = (time: string, n: number, type = 'Complete') =>
  `${at(time)} <EndMission> Ending mission for player. MissionId[${guid(n)}] Player[Pilot] PlayerId[1] CompletionType[${type}] Reason[Mission Ended] [Team_MissionFeatures][Missions]`;
const award = (time: string, amount: string, id: number) => notice(time, `Awarded ${amount} aUEC`, id);
const header = (environment: string) => [
  `${at('00:00:00.000')} [Trace] Environment:   ${environment}`,
  `${at('00:00:01.000')}    [Cmdline* ] --envtag='${environment}'`,
];

async function main() {
  const { db, initDb } = await import('../db');
  const { importLogLines } = await import('./logMonitor');
  const { matchPayouts, unclearPayouts, settlePayout, addMissionIncome, removeMissionIncome, withPayoutState } = await import('./payouts');
  const load = (lines: string[], environment = 'PUB') => importLogLines(1, [...header(environment), ...lines]);
  const mission = (n: number) => db.get('SELECT * FROM missions WHERE guid = ?', [guid(n)]);
  const state = async (n: number) => (await withPayoutState([await mission(n)]))[0];
  const entries = () => db.all('SELECT * FROM ledger_entries ORDER BY id');
  await initDb();

  // One mission, one payout: income, once.
  const clear = [accept('01:00:00.000', 1), end('01:10:00.000', 1), award('01:10:00.120', '28,375', 75)];
  assert.deepEqual((await load(clear)).payouts, { added: 1, held: 0 });
  const [entry] = await entries();
  assert.deepEqual([entry.type, entry.category, entry.amount, entry.description, entry.run_id], ['income', 'contract', 28375, 'Job 1', null]);
  assert.equal((await state(1)).counted, true);
  assert.equal((await state(1)).also_logged, null); // its own entry is not a duplicate
  assert.deepEqual((await load(clear)).payouts, { added: 0, held: 0 });
  assert.equal((await entries()).length, 1);

  // Taken out of income, it stays out when the log is read again, and can be put back once.
  await removeMissionIncome((await mission(1)).id);
  await load(clear);
  assert.equal((await entries()).length, 0);
  assert.equal(await addMissionIncome((await mission(1)).id), true);
  assert.equal(await addMissionIncome((await mission(1)).id), false);
  assert.equal((await entries()).length, 1);

  // Two missions ending together, a payout with no mission, and one after a failed mission are all unclear.
  const unclear = [
    accept('02:00:00.000', 2), accept('02:00:01.000', 3),
    end('02:10:00.000', 2), award('02:10:00.100', '5000', 80), end('02:10:00.200', 3), award('02:10:00.300', '6000', 81),
    award('02:30:00.000', '700', 82),
    accept('02:40:00.000', 4), end('02:45:00.000', 4, 'Fail'), award('02:45:00.100', '800', 83),
  ];
  assert.deepEqual((await load(unclear)).payouts, { added: 0, held: 0 });
  assert.equal((await mission(2)).payout, null);
  const open = await unclearPayouts(1);
  assert.deepEqual(open.map(p => p.amount), [800, 700, 6000, 5000]);
  assert.equal(await settlePayout(open[0].id, false), true);
  assert.equal(await settlePayout(open[1].id, true), true);
  assert.equal(await settlePayout(open[1].id, true), false);
  await load(unclear);
  assert.deepEqual((await unclearPayouts(1)).map(p => p.amount), [6000, 5000]);
  assert.deepEqual((await entries()).map(e => e.amount), [28375, 700]);

  // Logged by hand already, as an entry or as a contract with a bonus: shown, but not counted.
  await db.run("INSERT INTO ledger_entries (game_id, type, category, amount, description, date) VALUES (1, 'income', 'other', 9000, 'Job 5', '2026-07-24')");
  const { lastInsertRowid: run } = await db.run(
    "INSERT INTO runs (game_id, type, title, started_at, ended_at) VALUES (1, 'contract', 'Evening', '2026-07-24T04:00:00.000Z', '2026-07-24T05:00:00.000Z')");
  await db.run(
    "INSERT INTO contracts (run_id, type, agreed_payout, bonus_payout, status, completed_at) VALUES (?, 'bounty', 10000, 500, 'complete', '2026-07-24 04:30:00')", [run]);
  const held = await load([
    accept('03:00:00.000', 5), end('03:10:00.000', 5), award('03:10:00.100', '9000', 90),
    accept('03:20:00.000', 6), end('03:30:00.000', 6), award('03:30:00.100', '10500', 91), // same amount, before the run
    accept('04:20:00.000', 7), end('04:30:00.000', 7), award('04:30:00.100', '12345', 92), // other amount, during it
    accept('06:00:00.000', 8), end('06:10:00.000', 8), award('06:10:00.100', '777', 93), // neither
  ]);
  assert.deepEqual(held.payouts, { added: 1, held: 3 });
  assert.deepEqual((await state(5)).also_logged, { where: 'Accounting', run_id: null });
  assert.deepEqual((await state(6)).also_logged, { where: 'Evening', run_id: run });
  assert.equal((await state(7)).counted, false);
  assert.equal((await state(8)).counted, true);

  // Test versions and what is from before a wipe don't count.
  const total = (await entries()).length;
  const later = [accept('07:00:00.000', 9), end('07:10:00.000', 9), award('07:10:00.100', '4321', 95)];
  assert.deepEqual((await load(later, 'PTU')).payouts, { added: 0, held: 0 });
  const { undoWipe, wipe } = await import('./wipe');
  await wipe(1, '2026-07-24T08:00:00.000Z', { blueprints: true, items: true, ships: true });
  const wiped = await load(later);
  assert.equal(wiped.payoutsBeforeWipe, 1);
  assert.deepEqual(wiped.payouts, { added: 0, held: 0 });
  assert.equal((await entries()).length, total);
  const { id: fullWipe } = await db.get('SELECT MAX(id) AS id FROM wipes');
  await undoWipe(1, fullWipe);
  // Money outlives a wipe that didn't take everything.
  await wipe(1, '2026-07-24T08:00:00.000Z', { blueprints: true, items: false, ships: false });
  const kept = await load(later);
  assert.equal(kept.payoutsBeforeWipe, 0);
  assert.equal(kept.payouts.added + kept.payouts.held, 1);
  await undoWipe(1, fullWipe + 1);

  // Without a payout in the log, a balance that rose once right after a mission is its payout.
  const now = Date.parse('2026-07-25T12:00:00.000Z');
  const ended = (n: number, seconds: number) => {
    const time = new Date(now + seconds * 1000).toISOString();
    return db.run(
      "INSERT INTO missions (game_id, guid, title, accepted_at, ended_at, last_event_at, status) VALUES (1, ?, ?, ?, ?, ?, 'complete')",
      [guid(n), `Job ${n}`, time, time, time]);
  };
  const rise = async (amount: number, seconds: number, once = true) => {
    const time = new Date(now + seconds * 1000).toISOString();
    return (await db.run('INSERT INTO balance_changes (amount, balance_after, occurred_at, changed_at) VALUES (?, 0, ?, ?)',
      [amount, time, once ? time : null])).lastInsertRowid;
  };
  const change = (id: number) => db.get('SELECT * FROM balance_changes WHERE id = ?', [id]);
  await ended(20, -600);
  const paid = await rise(50_000, -598);
  await ended(21, -500); // the rise is a mix of several
  const mixed = await rise(60_000, -497, false);
  await ended(22, -400); // two missions, one rise
  await ended(23, -399);
  const shared = await rise(70_000, -398);
  await ended(24, -300); // two rises
  await rise(100, -299);
  await rise(200, -296);
  await ended(25, -5);   // too recent to be sure
  const recent = await rise(300, -4);
  assert.deepEqual(await matchPayouts(1, now), { added: 1, held: 0 });
  const matched = await mission(20);
  assert.deepEqual([matched.payout, matched.payout_source, matched.balance_change_id], [50_000, 'balance', paid]);
  assert.deepEqual([(await change(paid)).status, (await change(paid)).ledger_entry_id], ['logged', matched.ledger_entry_id]);
  for (const id of [mixed, shared, recent]) assert.equal((await change(id)).status, 'pending');
  for (const n of [21, 22, 23, 24, 25]) assert.equal((await mission(n)).payout, null);
  assert.deepEqual(await matchPayouts(1, now), { added: 0, held: 0 });

  // Both sources for one mission: counted once, and Add Entry no longer offers the change.
  await ended(26, -200);
  await db.run('INSERT INTO log_payouts (game_id, occurred_at, notice_id, amount) VALUES (1, ?, 99, 80000)',
    [new Date(now - 199_900).toISOString()]);
  const both = await rise(80_000, -198);
  assert.deepEqual(await matchPayouts(1, now), { added: 1, held: 0 });
  assert.equal((await mission(26)).payout_source, 'log');
  assert.equal((await change(both)).status, 'logged');
  assert.equal((await entries()).filter(e => e.amount === 80_000).length, 1);

  console.log('payouts: ok');
}

main()
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* the open database keeps it on Windows */ } });
