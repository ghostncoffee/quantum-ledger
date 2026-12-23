import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { formatFor, parseRegional, toCsv } from '../lib/csv';

process.env.TZ = 'Europe/Amsterdam';

const dutch = { separator: ';', decimal: ',' } as const;
const english = { separator: ',', decimal: '.' } as const;

// ─── CSV ─────────────────────────────────────────────────────────────────────

assert.equal(toCsv([['Naam', 1234.5, -2, null, 0.1 + 0.2]], dutch), '\uFEFFNaam;1234,5;-2;;0,3\r\n');
assert.equal(toCsv([['a,b', 'say "hi"', 'two\nlines', 'a;b']], english), '\uFEFF"a,b","say ""hi""","two\nlines","a;b"\r\n');
for (const text of ['=1+1', '+1', '-1', '@SUM(A1)', '  =1+1', '\t=1', '＝1+1']) {
  assert.match(toCsv([[text]], dutch), /^\uFEFF"?'/, text);
}
assert.equal(toCsv([['Yela - Quantanium (50%)', '2026-07-24']], dutch), '\uFEFFYela - Quantanium (50%);2026-07-24\r\n');

const regional = (decimal: string, list: string) =>
  `\r\nHKEY_CURRENT_USER\\Control Panel\\International\r\n    LocaleName    REG_SZ    en-US\r\n    sDecimal    REG_SZ    ${decimal}\r\n    sList    REG_SZ    ${list}\r\n    sMonDecimalSep    REG_SZ    ,\r\n`;
assert.deepEqual(parseRegional(regional(',', ';')), dutch);
assert.deepEqual(parseRegional(regional('.', ',')), english);
assert.deepEqual(parseRegional(regional('.', ';')), { separator: ';', decimal: '.' }, 'Dutch, with the decimal sign changed');
assert.equal(parseRegional('ERROR: not found'), null);
assert.deepEqual(formatFor('nl-NL'), dutch);
assert.deepEqual(formatFor('en-US'), english);
assert.deepEqual(formatFor('not a locale'), english);

// ─── The totals, the days and the exports agree ──────────────────────────────

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  await initDb();
  const app = express().use('/api/runs', (await import('./runs')).default).use('/api/crew', (await import('./crew')).default)
    .use('/', (await import('./accounting')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const get = async (url: string) => (await fetch(base + url)).json() as Promise<any>;
  const csv = async (what: string) => {
    const res = await fetch(`${base}/export/${what}?gameId=1&separator=%3B&decimal=%2C`);
    assert.equal(res.status, 200);
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await res.arrayBuffer());
    assert.ok(text.startsWith('\uFEFF'));
    return text.slice(1).trimEnd().split('\r\n').map(l => l.split(';'));
  };
  const add = async (sql: string, ...args: unknown[]) => (await db.run(sql, args)).lastInsertRowid;

  const ship = await add("INSERT INTO vehicles (name, type, game_id) VALUES ('Prospector', 'mining', 1)");
  const run = await add(`INSERT INTO runs (game_id, vehicle_id, type, status, title, started_at, ended_at)
    VALUES (1, ?, 'mining', 'completed', '=HYPERLINK("x")', '2026-07-24T18:00:00.000Z', '2026-07-24T20:30:00.000Z')`, ship);
  // Just past midnight in the Netherlands, so on the next day there.
  await add("INSERT INTO sales (run_id, commodity, quantity_sold, price_per_unit, total_revenue, sold_at) VALUES (?, 'Quantanium', 1, 1, 100000, '2026-07-24T22:30:00.000Z')", run);
  await add("INSERT INTO sales (commodity, quantity_sold, price_per_unit, total_revenue) VALUES ('Sold from inventory', 1, 1, 777)"); // counted by its ledger entry
  await add("INSERT INTO hauling_jobs (run_id, agreed_payout, bonus_payout, status) VALUES (?, 2000, 500, 'delivered'), (?, 9999, 0, 'pending')", run, run);
  await add(`INSERT INTO contracts (run_id, type, agreed_payout, status, is_shared, shared_player_count, completed_at)
    VALUES (?, 'combat', 1000, 'complete', 1, 3, '2026-07-24 19:00:00'), (?, 'combat', 9999, 'active', 0, NULL, NULL)`, run, run);
  await add("INSERT INTO expenses (run_id, category, item_name, amount, date) VALUES (?, 'fuel', 'Hydrogen', 5000, '2026-07-24')", run);
  await add("INSERT INTO expenses (game_id, category, amount, date) VALUES (1, 'repairs', 300, '2026-07-20')");
  await add("INSERT INTO expenses (game_id, category, amount, date) VALUES (2, 'repairs', 9999, '2026-07-20')"); // another game
  const mate = await add("INSERT INTO crew_members (name, game_id) VALUES ('Zoë', 1)");
  await add('INSERT INTO run_crew (run_id, crew_member_id, payout_settled, actual_payout) VALUES (?, ?, 1, 10000), (?, ?, 0, 9999)', run, mate, run, mate);
  const ledger = (type: string, amount: number, day: string, runId: number | null = null) =>
    add('INSERT INTO ledger_entries (game_id, run_id, type, category, amount, description, date) VALUES (1, ?, ?, ?, ?, ?, ?)', runId, type, 'other', amount, type, day);
  await ledger('investment', 40000, '2026-07-01');
  await ledger('expense', 50, '2026-07-01');
  await ledger('income', 777, '2026-07-02');
  // A mission payout, linked to the run
  const payout = await ledger('income', 6000, '2026-07-24', run);
  await add(`INSERT INTO missions (game_id, guid, accepted_at, last_event_at, status, payout, ledger_entry_id, run_id)
    VALUES (1, 'a', '', '', 'complete', 6000, ?, ?)`, payout, run);

  // Cargo that was bought to trade is a cost.
  await add("INSERT INTO trading_entries (run_id, commodity, quantity_bought, buy_price_per_unit, total_cost) VALUES (?, 'Gold', 1, 1, 7000)", run);
  // Ore of this run, sold on the Refining page the next day, and a job that came from no run
  const bag = await add("INSERT INTO mining_bags (run_id) VALUES (?)", run);
  const job = await add("INSERT INTO refining_jobs (bag_id, input_quantity, output_material) VALUES (?, 1, 'Gold')", bag);
  const session = await add("INSERT INTO refinery_sessions (game_id, total_cost, started_at) VALUES (1, 400, '2026-07-24T21:00:00.000Z')");
  // One fee of 400 for this run's 3 SCU and 1 SCU from no run, and a job with a fee of its own
  await db.run('UPDATE refining_jobs SET session_id = ?, input_quantity = 3, cost_to_refine = 50 WHERE id = ?', [session, job]);
  await add('INSERT INTO refinery_sessions (game_id, total_cost, started_at) VALUES (1, 5, \'2026-07-24T21:00:00.000Z\')'); // its jobs were removed
  const loose = await add("INSERT INTO refining_jobs (session_id, input_quantity, output_material) VALUES (?, 1, 'Gold')", session);
  for (const [id, amount] of [[job, 800], [loose, 90]]) {
    await add("INSERT INTO sales (refining_job_id, commodity, quantity_sold, price_per_unit, total_revenue, sold_at) VALUES (?, 'Gold', 1, 1, ?, '2026-07-25T10:00:00.000Z')", id, amount);
  }

  const [summary] = await get('/summary?gameId=1');
  const close = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 0.01, `${what}: ${a} is not ${b}`);
  const runIncome = 100000 + 2500 + 1000 / 3 + 6000 + 800;
  close(summary.total_income, runIncome + 777 + 90, 'income');
  assert.equal(summary.total_expenses, 12350 + 455);
  assert.equal(summary.total_investment, 40000);
  assert.equal(summary.total_crew_payouts, 10000);
  close(summary.net, runIncome + 777 + 90 - 12805 - 40000 - 10000, 'net');

  const days = await get('/days?gameId=1');
  assert.deepEqual(days.map((d: any) => d.day), ['2026-07-01', '2026-07-02', '2026-07-20', '2026-07-24', '2026-07-25']);
  assert.deepEqual(days.at(-1), { day: '2026-07-25', income: 100890, costs: 0 });
  close(days.reduce((s: number, d: any) => s + d.income - d.costs, 0), summary.net, 'days');

  const [report] = await get('/runs?gameId=1');
  close(report.revenue, runIncome, 'run revenue');
  assert.equal(report.crew_payouts, 10000, 'what the crew was paid comes off the run, as it does in the totals');
  close(report.profit, runIncome - 5000 - 7000 - 350 - 10000, 'run profit');
  assert.equal(report.profitPerHour, Math.round(report.profit / 2.5));

  // The run's own page, the list and the crew shares say the same.
  const detail = await get(`/api/runs/${run}`);
  close(detail.revenue, runIncome, 'run page revenue');
  assert.equal(detail.costs, 12350);
  assert.equal(detail.refineryFees, 350);
  assert.equal(detail.cargoCost, 7000);
  close(detail.profit, runIncome - 12350, 'run page profit');
  const inGame = detail.profit - 800 + 350;
  close(detail.loggedChange, inGame, 'the balance check leaves out what was refined and sold after the run, and counts cargo once');
  const [listed] = await get('/api/runs?gameId=1');
  close(listed.total_revenue - listed.total_expenses, detail.profit, 'run list');

  const money = await csv('accounting');
  const amounts = money.slice(1).map(r => Number(r[6].replace(',', '.')));
  close(amounts.reduce((a, b) => a + b, 0), summary.net, 'accounting export');
  assert.ok(money.some(r => r[6] === '333,33'));
  assert.ok(money.some(r => r[1] === 'Crew payout' && r[3] === 'Zoë' && r[6] === '-10000'));

  const [header, row] = await csv('runs');
  const cell = (name: string) => row[header.indexOf(name)];
  assert.equal(row.length, header.length);
  assert.equal(cell('Title'), `"'=HYPERLINK(""x"")"`);
  assert.equal(cell('Started'), '2026-07-24 20:00');
  assert.equal(cell('Duration (minutes)'), '150');
  assert.equal(cell('Ship'), 'Prospector');
  close(Number(cell('Profit').replace(',', '.')), report.profit, 'runs export');

  assert.equal((await fetch(`${base}/export/other?gameId=1&separator=,&decimal=.`)).status, 404);
  assert.equal((await fetch(`${base}/export/runs?gameId=1&separator=,&decimal=,`)).status, 400);
  const detected = await get('/export');
  assert.ok(detected.separator && detected.decimal);

  // Crew shares are worked out from the same profit.
  await db.run('UPDATE contracts SET is_shared = 0');
  close((await get(`/api/crew/${mate}/history`)).runCrew[0].run_profit, (await get(`/api/runs/${run}`)).profit, 'crew history');

  console.log('accounting: ok');
}

main().then(() => process.exit(0), err => { console.log(err); process.exit(1); });
