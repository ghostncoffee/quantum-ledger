import assert from 'node:assert/strict';
import { axisTicks, hourlyProfit, profitPeriods, rangeStart, type DayTotals } from './profit';

const today = '2026-07-24'; // a Friday
const on = (day: string, income: number, costs = 0): DayTotals => ({ day, income, costs });
const sum = (p: { profit: number }[]) => p.reduce((s, x) => s + x.profit, 0);

// Days: every day of the range is there, also without money, and older money is left out.
let r = profitPeriods([on('2026-06-24', 999), on('2026-06-25', 10), on('2026-07-24', 100, 30)], 'month', today);
assert.equal(r.step, 'day');
assert.equal(r.periods.length, 30);
assert.equal(sum(r.periods), 80);
assert.deepEqual(r.periods.at(-1), { label: '24 Jul', name: 'Fri, 24 Jul 2026', income: 100, costs: 30, profit: 70 });

// Weeks start on Monday, also across the change to summer time.
r = profitPeriods([on('2026-05-03', 1), on('2026-05-04', 2), on('2026-07-19', 4), on('2026-07-20', 8)], 'quarter', today);
assert.equal(r.step, 'week');
assert.deepEqual(r.periods.filter(p => p.profit).map(p => [p.label, p.profit]), [['27 Apr', 1], ['4 May', 2], ['13 Jul', 4], ['20 Jul', 8]]);

// Months, over a new year.
r = profitPeriods([on('2025-07-31', 999), on('2025-08-01', 1), on('2026-01-31', 2), on('2026-02-28', 4)], 'year', today);
assert.equal(rangeStart('year', today), '2025-08-01');
assert.equal(r.step, 'month');
assert.equal(r.periods.length, 12);
assert.deepEqual(r.periods.filter(p => p.profit).map(p => p.name), ['August 2025', 'January 2026', 'February 2026']);

// All time always adds up to everything, whatever the dates say.
r = profitPeriods([on('0202-01-01', 1), on('2026-07-20', 2), on('2027-01-01', 4), on('nonsense', 8)], 'all', today);
assert.equal(r.step, 'day');
assert.equal(sum(r.periods), 15);
r = profitPeriods([on('2019-01-01', 1), on('2026-07-20', 2)], 'all', today);
assert.equal(r.step, 'year');
assert.deepEqual(r.periods.map(p => p.label), ['2019', '2020', '2021', '2022', '2023', '2024', '2025', '2026']);
assert.deepEqual(profitPeriods([], 'all', today).periods, []);
assert.deepEqual(profitPeriods([on('2020-01-01', 5)], 'month', today).periods, []);

// Per hour: total profit over total hours, not the average of each run's rate.
const run = (type: string, profit: number, duration_hours: number | null, ended_at = '2026-07-20T12:00:00Z') => ({ type, profit, duration_hours, ended_at });
const runs = [
  run('mining', 1000, 0.1), run('mining', 0, 9.9), run('hauling', 400, 2), run('salvage', -50, 1),
  run('trading', 500, null), run('trading', 500, 0), run('hauling', 9999, 1, '2020-01-01T12:00:00Z'),
];
assert.deepEqual(hourlyProfit(runs, x => x.type, '2026-07-01').map(g => [g.name, g.perHour, g.runs]),
  [['hauling', 200, 1], ['mining', 100, 2], ['salvage', -50, 1]]);
assert.equal(hourlyProfit(runs, () => null, null).length, 0);

assert.deepEqual(axisTicks([80_000, 390_000]), [0, 100_000, 200_000, 300_000, 400_000]);
assert.deepEqual(axisTicks([-30, 100]), [-50, 0, 50, 100]);
assert.deepEqual(axisTicks([-5, -10]), [-10, -7.5, -5, -2.5, 0]);
for (const values of [[0], [], [1], [123456789, -7]]) assert.ok(axisTicks(values).includes(0) && axisTicks(values).length < 9, String(values));

console.log('profit: ok');
