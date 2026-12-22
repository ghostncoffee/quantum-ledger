import assert from 'node:assert/strict';
import { matchOrgMembers, nameSimilarity } from './crewMatch';

assert.equal(nameSimilarity('@Star_Fox', 'starfox'), 1);
assert.ok(nameSimilarity('NXRT_Alpha', 'Alpha') > 0);
assert.ok(nameSimilarity('Nightingale', 'Nightengale') > 0);
assert.equal(nameSimilarity('Pilot01', 'Pilot02'), 0);
assert.equal(nameSimilarity('Bob', 'Rob'), 0);
assert.equal(nameSimilarity('Raven', 'Falcon'), 0);
assert.equal(nameSimilarity('', null), 0);

const crew = [
  { id: 1, name: 'Dana', game_handle: 'NightOwl' },
  { id: 2, name: 'Alpha', game_handle: null },
  { id: 3, name: 'Raven', game_handle: null },
];
const result = matchOrgMembers(['nightowl', 'NXRT_Alpha', 'Alphaa', 'Stranger'], crew)
  .map(r => [r.username, r.suggestion?.name ?? null]);
// NightOwl is already in the crew list, and Alpha is suggested only once.
assert.deepEqual(result, [['NXRT_Alpha', 'Alpha'], ['Alphaa', null], ['Stranger', null]]);

console.log('crewMatch: ok');
