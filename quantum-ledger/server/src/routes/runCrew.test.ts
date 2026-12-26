import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const at = (hour: number) => `2026-12-26T${String(hour).padStart(2, '0')}:00:00.000Z`;

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  await initDb();
  const app = express().use(express.json());
  for (const name of ['contracts', 'crew', 'runs']) app.use(`/api/${name}`, (await import(`./${name}`)).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const call = (method: string, url: string, body?: object) =>
    fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await call(method, url, body);
    const data = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${JSON.stringify(data)}`);
    return data;
  };

  const alpha = (await send('POST', '/crew', { gameId: 1, name: 'Alpha' })).id;
  const bravo = (await send('POST', '/crew', { gameId: 1, name: 'Bravo' })).id;
  const { id: run } = await send('POST', '/runs', {
    gameId: 1, type: 'mining', startedAt: at(10), crew: [{ crewMemberId: alpha, payoutValue: 20 }],
  });
  await db.run('INSERT INTO sales (run_id, commodity, quantity_sold, price_per_unit, total_revenue) VALUES (?, ?, 1, 1000, 1000)', [run, 'Gold']);
  const crew = async () => (await send('GET', `/runs/${run}`)).crew;
  const amounts = async () => (await crew()).map((c: any) => c.calculated_payout);

  // Bravo joins after an hour, and Alpha leaves after three of the four.
  const { id: row } = await send('POST', `/runs/${run}/crew`, { crewMemberId: bravo, payoutValue: 20, joinedAt: at(11) });
  const [first] = await crew();
  await send('PUT', `/runs/${run}/crew/${first.id}`, { leftAt: at(13) });
  // A contract from after that is only for who is still there.
  const contract = await send('POST', '/contracts', { runId: run, type: 'combat', agreedPayout: 5 });
  assert.deepEqual((await send('GET', `/contracts/${contract.id}/crew`)).map((c: any) => c.member_name), ['Bravo']);
  await send('PUT', `/runs/${run}`, { status: 'completed', endedAt: at(14) });
  assert.deepEqual(await amounts(), [150, 150]);
  assert.equal((await send('GET', `/crew/${bravo}/history`)).runCrew[0].calculated_payout, 150, 'the same on the Crew page');

  // The share can be made whole again. Other changes leave the times alone.
  await send('PUT', `/runs/${run}/crew/${row}`, { fullShare: true });
  assert.deepEqual(await amounts(), [150, 200]);
  await send('PUT', `/runs/${run}/crew/${row}`, { fullShare: false, payoutValue: 40 });
  assert.deepEqual(await amounts(), [150, 300]);
  await send('PUT', `/runs/${run}/crew/${row}`, { joinedAt: null });
  assert.deepEqual(await amounts(), [150, 400]);

  // Nobody is aboard twice, but someone can come back.
  const refused = async (method: string, url: string, body: object) => {
    const res = await call(method, url, body);
    assert.equal(res.status, 400);
    return (await res.json() as any).error;
  };
  assert.match(await refused('POST', `/runs/${run}/crew`, { crewMemberId: bravo }), /Bravo is already/);
  assert.match(await refused('POST', `/runs/${run}/crew`, { crewMemberId: alpha }), /on this run before/);
  assert.match(await refused('PUT', `/runs/${run}/crew/${row}`, { joinedAt: at(13), leftAt: at(12) }), /after the time they joined/);
  assert.match(await refused('PUT', `/runs/${run}/crew/${row}`, { joinedAt: 'soon' }), /valid/);
  const { id: back } = await send('POST', `/runs/${run}/crew`, { crewMemberId: alpha, payoutValue: 20, joinedAt: at(13) });
  assert.deepEqual(await amounts(), [150, 400, 50]);
  await refused('PUT', `/runs/${run}/crew/${first.id}`, { leftAt: null });
  assert.equal((await send('GET', '/runs'))[0].crew_count, 2);

  // Taking someone off the run removes their share.
  await send('DELETE', `/runs/${run}/crew/${back}`);
  assert.deepEqual(await amounts(), [150, 400]);
  assert.equal((await call('PUT', `/runs/${run}/crew/${back}`, { role: 'Pilot' })).status, 404);

  console.log('runCrew: ok');
}

main().then(() => process.exit(0), err => { console.log(err); process.exit(1); });
