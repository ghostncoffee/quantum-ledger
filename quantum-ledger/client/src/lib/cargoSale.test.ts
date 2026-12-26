import assert from 'node:assert/strict';
import { cargoSale, defaultScuPerBox, maxBoxes, scuLeft, withBoxSize } from './cargoSale';

const form = { boxes: '1', scuPerBox: '4', price: '101200', location: '' };
assert.deepEqual(cargoSale(form), { quantitySold: 4, pricePerUnit: 25300, totalRevenue: 101200 });
assert.equal(cargoSale({ ...form, boxes: '3', scuPerBox: '3', price: '100' }).totalRevenue, 300);

assert.equal(defaultScuPerBox(4, 8), '4');
assert.equal(defaultScuPerBox(4, 3), '3');
assert.equal(defaultScuPerBox(null, 8), '1');
assert.equal(maxBoxes(5, 4), 1);
assert.equal(maxBoxes(5, 0), 0);
assert.equal(scuLeft(0.3, 0.1), 0.2);

// A suggested price follows the box size, and one the player typed stays.
const suggested = { ...form, ...withBoxSize({ ...form, pricePerScu: 25300 }, '4') };
assert.equal(suggested.price, '101200');
assert.equal(withBoxSize(suggested, '2').price, '50600');
assert.deepEqual(withBoxSize(form, '2'), { scuPerBox: '2' });

console.log('cargo sale: ok');
