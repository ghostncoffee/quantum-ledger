import assert from 'node:assert/strict';
import { nextSort, sortRows } from './sort';

const rows = [
  { name: 'Vulture', type: 'salvage', cargo: 12 },
  { name: 'Mystery', type: 'other', cargo: null },
  { name: 'Hull A', type: 'trading', cargo: 64 },
  { name: 'Fortune', type: 'salvage', cargo: 16 },
];
const names = (key: string, descending = false) => sortRows(rows, { key, descending }).map(r => r.name);

assert.deepEqual(names('name'), ['Fortune', 'Hull A', 'Mystery', 'Vulture']);
assert.deepEqual(names('type'), ['Mystery', 'Fortune', 'Vulture', 'Hull A']);
assert.deepEqual(names('type', true), ['Hull A', 'Fortune', 'Vulture', 'Mystery'], 'names stay A to Z within a category');
assert.deepEqual(names('cargo'), ['Vulture', 'Fortune', 'Hull A', 'Mystery']);
assert.deepEqual(names('cargo', true), ['Hull A', 'Fortune', 'Vulture', 'Mystery'], 'unknown amounts stay last');
assert.deepEqual(nextSort({ key: 'name', descending: false }, 'name'), { key: 'name', descending: true });
assert.deepEqual(nextSort({ key: 'name', descending: true }, 'type'), { key: 'type', descending: false });
console.log('sort: ok');
