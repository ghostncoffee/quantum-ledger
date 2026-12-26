import assert from 'node:assert/strict';
import { crewPayout, staysOverlap, timeAboard, type CrewRow } from './crewShare';

const at = (hour: number) => `2026-12-26T${String(hour).padStart(2, '0')}:00:00.000Z`;
const run = { started_at: at(10), ended_at: at(14) };
const row = (r: Partial<CrewRow> = {}): CrewRow =>
  ({ payout_type: 'percentage', payout_value: 20, joined_at: null, left_at: null, full_share: 0, ...r });

assert.equal(timeAboard(row(), run), 1);
assert.equal(timeAboard(row({ joined_at: at(13) }), run), 0.25);
assert.equal(timeAboard(row({ left_at: at(13) }), run), 0.75);
assert.equal(timeAboard(row({ joined_at: at(11), left_at: at(13) }), run), 0.5);
// Times outside the run don't count, and a run without usable times gives everyone everything.
assert.equal(timeAboard(row({ joined_at: at(8), left_at: at(20) }), run), 1);
assert.equal(timeAboard(row({ joined_at: at(15) }), run), 0);
assert.equal(timeAboard(row({ joined_at: at(11) }), { started_at: null, ended_at: null }), 1);
assert.equal(timeAboard(row({ joined_at: at(11) }), { started_at: at(10), ended_at: at(10) }), 1);
// While the run goes on, it counts until now.
assert.equal(timeAboard(row({ left_at: at(11) }), { ...run, ended_at: null }, Date.parse(at(12))), 0.5);

assert.equal(crewPayout(row(), run, 1000), 200);
assert.equal(crewPayout(row({ joined_at: at(12) }), run, 1000), 100);
assert.equal(crewPayout(row({ joined_at: at(12), full_share: 1 }), run, 1000), 200);
assert.equal(crewPayout(row({ joined_at: at(12), payout_type: 'fixed', payout_value: 500 }), run, 1000), 500);

assert.equal(staysOverlap(row(), row({ joined_at: at(12) })), true);
assert.equal(staysOverlap(row({ left_at: at(11) }), row({ joined_at: at(12) })), false);
assert.equal(staysOverlap(row({ left_at: at(12) }), row({ joined_at: at(12) })), false);

console.log('crewShare: ok');
