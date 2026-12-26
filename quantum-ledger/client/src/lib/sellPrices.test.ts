import assert from 'node:assert/strict';
import { findCommodity, isOldPrice, placeName, priceAge, valueStock, type SellOffer } from './sellPrices';

const list = ['Gold', 'Gold (Ore)', 'Quantainium', 'Quantainium (Raw)', 'Aluminum', 'Medical Supplies', "E'tam", 'Recycled Material Composite'].map(name => ({ name, offers: [] }));
const find = (name: string) => findCommodity(list, name)?.name ?? null;

assert.equal(find(' gold '), 'Gold');
assert.equal(find('Gold (raw)'), 'Gold (Ore)');
assert.equal(find('gold ore'), 'Gold (Ore)');
assert.equal(find('Quantanium'), 'Quantainium');
assert.equal(find('quantanium (raw)'), 'Quantainium (Raw)');
assert.equal(find('Aluminium'), 'Aluminum');
assert.equal(find('medical-supplies'), 'Medical Supplies');
assert.equal(find('Etam'), "E'tam");
assert.equal(find('RMC'), 'Recycled Material Composite');
// Never the price of something else.
assert.equal(find('Aluminum (Ore)'), null);
assert.equal(find('Gol'), null);
assert.equal(find('Ore'), null);
assert.equal(find(''), null);
assert.equal(find(' - '), null);

const hour = 60 * 60 * 1000;
const now = 1_000 * hour;
assert.equal(priceAge(now - hour / 2, now), 'less than an hour ago');
assert.equal(priceAge(now + hour, now), 'less than an hour ago');
assert.equal(priceAge(now - hour, now), '1 hour ago');
assert.equal(priceAge(now - 47 * hour, now), '47 hours ago');
assert.equal(priceAge(now - 48 * hour, now), '2 days ago');
assert.equal(isOldPrice(now - 6 * 24 * hour, now), false);
assert.equal(isOldPrice(now - 7 * 24 * hour, now), true);

assert.equal(placeName({ terminal: 'TDD Area 18', system: 'Stanton' }), 'TDD Area 18 (Stanton)');
assert.equal(placeName({ terminal: 'Terra Gateway (Stanton)', system: 'Stanton' }), 'Terra Gateway (Stanton)');
assert.equal(placeName({ terminal: 'TDD Area 18', system: null }), 'TDD Area 18');

// What the inventory would sell for.
const day = 24 * hour;
const later = 100 * day;
const offer = (terminal: string, price: number, days = 1): SellOffer => ({ terminal, system: 'Stanton', price, reportedAt: later - days * day });
const priceList = [
  { name: 'Gold', offers: [offer('A', 100), offer('B', 90, 3), offer('Old', 999, 60)] },
  { name: 'Iron', offers: [offer('B', 20, 2), offer('C', 5)] },
  { name: 'Iron (Ore)', offers: [offer('B', 4, 50), offer('B', 3, 40)] }, // two desks, and only old prices
  { name: 'Hadanite', offers: [offer('A', 600_000)] },
];
const value = valueStock([
  { id: 1, item: 'gold', quantity: 10 },
  { id: 2, item: 'Gold', quantity: 5 }, // at another location
  { id: 3, item: 'Iron', quantity: 100 },
  { id: 4, item: 'Iron (raw)', quantity: 10 },
  { id: 5, item: 'Hadanite', quantity: 40 },
  { id: 6, item: 'P4-AR Rifle', quantity: 1 },
  { id: 7, item: 'Iron', quantity: 0 },
], priceList, later);
assert.equal(value.items.get(1)?.value, 1000);
assert.equal(value.items.get(3)?.offer?.terminal, 'B');
// Pieces are never multiplied by a price for one SCU.
assert.deepEqual(value.items.get(5), { offer: null, value: 0, inPieces: true });
assert.deepEqual(value.items.get(6), { offer: null, value: 0, inPieces: false });
assert.equal(value.items.has(7), false);
assert.deepEqual(value.priced, ['Gold', 'Iron', 'Iron (Ore)']);
assert.equal(value.total, 1500 + 2000 + 40);
// A has the best price for gold, but B buys everything. The old price for gold doesn't count.
assert.deepEqual(value.places.map(p => [p.terminal, p.total, p.notBought]), [
  ['B', 1350 + 2000 + 40, []],
  ['A', 1500, ['Iron', 'Iron (Ore)']],
  ['C', 500, ['Gold', 'Iron (Ore)']],
]);
assert.equal(value.places[0].oldestReport, later - 50 * day);
assert.deepEqual(valueStock([], priceList, later).places, []);

console.log('sellPrices: ok');
