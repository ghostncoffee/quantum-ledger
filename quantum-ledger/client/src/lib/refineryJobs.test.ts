import assert from 'node:assert/strict';
import { alertKey, describeJob, isReady, readyAt, type RefineryJob } from './refineryJobs';

const start = Date.parse('2026-12-23T10:00:00.000Z');
const job: RefineryJob = {
  id: 7, station: 'ARC-L1', status: 'pending', started_at: '2026-12-23T10:00:00.000Z', duration_minutes: 60,
  lines: [{ output_material: 'Gold' }, { output_material: 'Quantanium' }, { output_material: 'Gold' }],
};
const end = start + 3_600_000;

assert.equal(readyAt(job), end);
assert.equal(isReady(job, end - 1), false);
assert.equal(isReady(job, end), true);

// Completed jobs and jobs without a timer never alert.
assert.equal(isReady({ ...job, status: 'done' }, end), false);
assert.equal(isReady({ ...job, duration_minutes: null }, end), false);
assert.equal(isReady({ ...job, started_at: null }, end), false);

// A longer timer is a new alert; other edits are not.
assert.notEqual(alertKey({ ...job, duration_minutes: 90 }), alertKey(job));
assert.equal(alertKey({ ...job, station: 'CRU-L1' }), alertKey(job));

assert.equal(describeJob(job), 'Gold, Quantanium at ARC-L1');
assert.equal(describeJob({ ...job, station: null }), 'Gold, Quantanium');
assert.equal(describeJob({ ...job, lines: [] }), 'Refinery job at ARC-L1');

console.log('refinery jobs: ok');
