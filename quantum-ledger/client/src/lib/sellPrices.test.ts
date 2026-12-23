import assert from 'node:assert/strict';
import { findCommodity, isOldPrice, priceAge } from './sellPrices';

const list = ['Gold', 'Gold (Ore)', 'Quantainium', 'Quantainium (Raw)', 'Aluminum', 'Medical Supplies', "E'tam"].map(name => ({ name, offers: [] }));
const find = (name: string) => findCommodity(list, name)?.name ?? null;

assert.equal(find(' gold '), 'Gold');
assert.equal(find('Gold (raw)'), 'Gold (Ore)');
assert.equal(find('gold ore'), 'Gold (Ore)');
assert.equal(find('Quantanium'), 'Quantainium');
assert.equal(find('quantanium (raw)'), 'Quantainium (Raw)');
assert.equal(find('Aluminium'), 'Aluminum');
assert.equal(find('medical-supplies'), 'Medical Supplies');
assert.equal(find('Etam'), "E'tam");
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

console.log('sellPrices: ok');
