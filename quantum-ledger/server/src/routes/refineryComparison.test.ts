import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  await initDb();
  const app = express().use(express.json())
    .use('/mining', (await import('./mining')).default).use('/sales', (await import('./sales')).default).use('/runs', (await import('./runs')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const finished = () => send('GET', '/mining/refining/finished');
  assert.deepEqual(await finished(), []);

  // A job from the Refining page with two materials, which share its cost by how much went in.
  const { id } = await send('POST', '/mining/refining/sessions', {
    gameId: 1, station: 'ARC-L1', method: 'Cormack', totalCost: 400, durationMinutes: 90,
    lines: [{ inputQuantity: 30, outputMaterial: 'Gold', expectedOutputQty: 20 }, { inputQuantity: 10, outputMaterial: 'Iron' }],
  });
  assert.deepEqual(await finished(), [], 'an expected output is not a result');
  const [gold, iron] = await db.all('SELECT id FROM refining_jobs WHERE session_id = ? ORDER BY id', [id]);
  await send('PUT', `/mining/refining/sessions/${id}/lines/${gold.id}`, { outputQuantity: 18, status: 'done' });
  await send('PUT', `/mining/refining/sessions/${id}/lines/${iron.id}`, { status: 'done' });
  await send('PUT', `/mining/refining/sessions/${id}`, { method: 'Dinyx Solventation', status: 'done' }); // corrected afterwards
  await send('POST', '/sales', { refiningJobId: gold.id, commodity: 'Gold', quantitySold: 4, pricePerUnit: 50 });
  await send('POST', '/sales', { refiningJobId: gold.id, commodity: 'Gold', quantitySold: 6, pricePerUnit: 100 });
  const rows = await finished();
  assert.match(rows[0].day, /^\d{4}-\d\d-\d\d$/);
  assert.deepEqual(rows, [{ // iron has no output yet
    job: `session-${id}`, station: 'ARC-L1', method: 'Dinyx Solventation', material: 'Gold', input: 30, output: 18,
    fee: 300, minutes: 90, day: rows[0].day, sold: 10, revenue: 800,
  }]);

  // A job from a run's Refining tab
  const run = await send('POST', '/runs', { gameId: 1, type: 'mining' });
  const bag = await send('POST', '/mining/bags', { runId: run.id, label: 'A' });
  const job = await send('POST', '/mining/refining', { bagId: bag.id, refineryName: 'CRU-L1', refineryMethod: 'Cormack', inputQuantity: 8, outputMaterial: 'Iron', costToRefine: 40 });
  await send('PUT', `/mining/refining/${job.id}`, { outputQuantity: 5, status: 'done', completedAt: '2026-12-01T12:00:00.000Z' });
  const [own] = await finished();
  assert.deepEqual(own, {
    job: `job-${job.id}`, station: 'CRU-L1', method: 'Cormack', material: 'Iron', input: 8, output: 5, fee: 40, minutes: null, day: '2026-12-01', sold: 0, revenue: 0,
  });

  // What a deleted job leaves behind has lost its cost, so it must not count.
  await send('DELETE', `/mining/refining/sessions/${id}`);
  assert.deepEqual((await finished()).map((r: any) => r.job), [`job-${job.id}`]);

  console.log('refinery comparison: ok');
}

main().then(() => process.exit(0), err => { console.log(err); process.exit(1); });
