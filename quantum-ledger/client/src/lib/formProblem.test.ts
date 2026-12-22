import assert from 'node:assert/strict';
import { formProblem } from './formProblem';

assert.equal(formProblem({ text: { material: 'Gold' }, amount: { SCU: '2' }, optional: { quality: '' } }), null);
assert.equal(formProblem({ text: { material: ' ' }, amount: { SCU: '2' } }), 'Fill in the material.');
assert.equal(
  formProblem({ text: { commodity: '' }, amount: { quantity: '' }, number: { price: null } }),
  'Fill in the commodity, quantity and price.',
);
assert.equal(formProblem({ amount: { SCU: 'lots' } }), 'SCU must be a number.');
assert.equal(formProblem({ optional: { bonus: 'x', capacity: '6*' } }), 'Bonus and capacity must be numbers.');
assert.equal(formProblem({ amount: { quantity: '0' } }), 'Quantity must be more than 0.');
assert.equal(formProblem({ number: { price: 0 } }), null);

console.log('form problems: ok');
