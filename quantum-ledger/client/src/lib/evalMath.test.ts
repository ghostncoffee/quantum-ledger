import assert from 'node:assert/strict';
import { evalMath } from './evalMath';

const sums: [string, number | null][] = [
  ['6*57000', 342000], ['6 x 57,000', 342000], ['1000000/4', 250000], ['100+50*2', 200], ['(100+50)*2', 300],
  ['10-2-3', 5], ['100/10/2', 5], ['-5+8', 3], ['2*-3', -6], ['0.1+0.2', 0.3], ['.5*4', 2], ['1,000', 1000],
  ['', null], ['6*', null], ['lots', null], ['(1+2', null], ['1+2)', null], ['1/0', null], ['1 2', 12], ['1..2', null],
];
for (const [expr, result] of sums) assert.equal(evalMath(expr), result, expr);

console.log('sums: ok');
