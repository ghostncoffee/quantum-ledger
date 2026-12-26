import assert from 'node:assert/strict';
import { compareRefining, oresIn, ownPrices, refinedName, withMarketPrices, type FinishedOre } from './refineryComparison';

let jobs = 0;
const ore = (method: string | null, material: string, input: number, output: number, fee: number, more: Partial<FinishedOre> = {}): FinishedOre =>
  ({ job: `job-${++jobs}`, station: 'ARC-L1', method, material, input, output, fee, minutes: null, day: '2026-12-01', sold: 0, revenue: 0, ...more });
const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

assert.deepEqual(['Gold (Ore)', 'gold ore', 'Quantainium (Raw)', 'Gold', 'Ore', 'Borase'].map(refinedName), ['Gold', 'gold', 'Quantainium', 'Gold', 'Ore', 'Borase']);
assert.deepEqual(oresIn([ore('x', 'Gold (Ore)', 1, 1, 1), ore('x', 'gold', 1, 1, 1), ore('x', 'Quantanium', 1, 1, 1), ore('x', 'Quantainium (raw)', 1, 1, 1)]).map(o => o.name), ['Gold', 'Quantanium']);

// The player's own price goes before the one on UEX, and never the price of unrefined ore.
const sold = [ore('x', 'Gold (Ore)', 10, 5, 1, { sold: 1, revenue: 100 }), ore('x', 'Gold', 10, 5, 1, { sold: 3, revenue: 900 }), ore('x', 'Iron (Ore)', 1, 1, 1), ore('x', 'Mystery', 1, 1, 1)];
const offer = (price: number) => [{ terminal: 'T', system: null, price, reportedAt: 0 }];
const prices = withMarketPrices(ownPrices(sold), sold, [
  { name: 'Gold', offers: offer(999) }, { name: 'Iron', offers: offer(40) }, { name: 'Iron (Ore)', offers: offer(7) }, { name: 'Mystery', offers: [] },
]);
assert.deepEqual(Object.fromEntries(prices), { gold: 250, iron: 40 });

// A method used for valuable ore doesn't win by that: Cormack earns more, but Dinyx did better with both ores.
const market = new Map([['quantainium', 1000], ['iron', 10]]);
const mixed = [
  ore('Cormack', 'Quantainium', 90, 45, 900), ore('Dinyx', 'Quantainium', 10, 6, 100),
  ore('cormack ', 'Iron', 10, 5, 10), ore('dinyx  solventation', 'Iron', 90, 54, 90),
];
const [first, second] = compareRefining(mixed, 'method', market);
assert.equal(first.name, 'Dinyx Solventation');
assert.equal(second.name, 'Cormack');
assert.ok(first.change! > 0 && second.change! < 0);
assert.ok(first.profitPerScu! < second.profitPerScu!);
near(first.yield, 0.6);
near(first.costPerScu, 1.9);
assert.equal(first.jobs, 2);

// Against the average: 40 and 60 per SCU, equally much of each.
const even = compareRefining([ore('A', 'Iron', 10, 50, 100), ore('B', 'Iron', 10, 70, 100)], 'method', market);
near(even[0].change, 0.2);
near(even[1].change, -0.2);

// An ore that was only refined one way says nothing about that way.
const alone = compareRefining([ore('A', 'Iron', 10, 5, 1), ore('B', 'Quantainium', 10, 5, 1)], 'method', market);
assert.deepEqual(alone.map(r => r.change), [null, null]);

// Without a cost or a price a job counts for the yield, but can't win or change the average.
const free = compareRefining([...mixed, ore('XCR Reaction', 'Iron', 10, 8, 0), ore('Ferron', 'Mystery', 10, 9, 5)], 'method', market);
assert.deepEqual(free.map(r => r.name), ['Dinyx Solventation', 'Cormack', 'Ferron Exchange', 'XCR Reaction']);
assert.equal(free[0].change, first.change);
assert.equal(free[3].change, null);
assert.equal(free[3].costPerScu, null);
near(free[3].yield, 0.8);

// Materials refined together are one job, with one time.
const together = { job: 'session-1', minutes: 120 };
const times = compareRefining([ore('A', 'Iron', 1, 1, 1, together), ore('A', 'Quantainium', 1, 1, 1, together), ore('A', 'Iron', 1, 1, 1, { minutes: 60 })], 'method', market);
assert.equal(times[0].jobs, 2);
assert.equal(times[0].minutes, 90);

// By station, and both. A job that misses either name is left out.
const places = [ore('A', 'Iron', 1, 1, 1), ore('A', 'Iron', 1, 1, 1, { station: 'arc-l1 ' }), ore('A', 'Iron', 1, 1, 1, { station: null }), ore(null, 'Iron', 1, 1, 1)];
assert.deepEqual(compareRefining(places, 'station', market).map(r => [r.name, r.jobs]), [['ARC-L1', 3]]);
assert.deepEqual(compareRefining(places, 'both', market).map(r => [r.name, r.jobs]), [['A at ARC-L1', 2]]);
assert.deepEqual(compareRefining(places, 'method', market).map(r => [r.name, r.jobs]), [['A', 3]]);
assert.deepEqual(compareRefining([], 'method', market), []);

console.log('refinery comparison: ok');
