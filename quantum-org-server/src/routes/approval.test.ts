import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

async function main(): Promise<void> {
  // Set before importing anything that reads the config, which would otherwise write a .env.
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-server-test-'));
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'test';
  process.env.ADMIN_TOKEN = 'test-admin';

  const { db, initDb } = await import('../db');
  const { aggregate } = await import('../jobs/aggregateStats');
  await initDb();

  const app = express().use(express.json());
  app.use((_req, res, next) => { res.locals.isAdmin = true; next(); });
  app.use('/upload', (await import('./upload')).default);
  app.use('/members', (await import('./members')).default);
  app.use('/stats', (await import('./stats')).default);
  app.use('/leaderboard', (await import('./leaderboard')).default);
  app.use('/health', (await import('./health')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const get = async (url: string): Promise<any> => {
    const res = await fetch(base + url);
    assert.equal(res.status, 200, `${url} returned ${res.status}`);
    return res.json();
  };
  const upload = async (username: string, session_type: string, data: object, occurred_at = hoursAgo(1)) => {
    const res = await fetch(`${base}/upload/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, session_type, occurred_at, data }),
    });
    assert.equal(res.status, 201);
  };
  const setStatus = async (username: string, status: string) => {
    const { id } = await db.get('SELECT id FROM members WHERE username = ?', [username]);
    const res = await fetch(`${base}/members/${id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    assert.equal(res.status, 200);
  };
  const board = async (metric: string, period = 'week'): Promise<Record<string, unknown>> => {
    const { unit, entries } = await get(`/leaderboard/${metric}?period=${period}`);
    return { unit, ...Object.fromEntries(entries.map((e: any) => [e.username, e.value])) };
  };

  // The same shapes the desktop app uploads.
  await upload('ana', 'hauling', { agreed_payout: 50_000, bonus_payout: 5_000, dropoff_location: 'Area18' });
  await upload('ana', 'contract', { type: 'bounty', agreed_payout: 20_000, bonus_payout: 0 });
  await upload('ana', 'contract', { type: 'bounty', agreed_payout: 7_000, bonus_payout: 0 }, hoursAgo(24 * 40));
  await upload('ben', 'contract', { type: 'bounty', agreed_payout: 30_000, bonus_payout: 0 });
  await upload('ben', 'mining', { ore_lines: [{ material: 'Gold', scu: 12.1, quality: 500 }, { material: 'Iron', scu: 4.2, quality: null }] });
  await upload('ben', 'mining', { ore_lines: ['not a line', { scu: null }, { scu: 1 }] });
  await upload('ben', 'mining', { ore_lines: 'not a list' });
  await upload('ana', 'salvage', { lines: [{ material: 'RMC', quantity_scu: 8 }, { material: 'CMAT', quantity_scu: 3 }] });
  await upload('ana', 'refining', { station: 'ARC-L1', outputs: [{ material: 'Gold', quantity: 6 }] });
  await upload('eve', 'contract', { type: 'bounty', agreed_payout: 999_999, bonus_payout: 0 });
  await upload('eve', 'mining', { ore_lines: [{ material: 'Gold', scu: 999 }] });

  // Nobody is approved yet.
  assert.deepEqual(await get('/stats/activity/recent'), []);
  assert.equal((await get('/stats/clan')).memberCount, 0);

  await setStatus('ana', 'approved');
  await setStatus('ben', 'approved');

  // Every board returns real numbers, and pending eve is on none of them.
  assert.deepEqual(await board('payout'), { unit: 'UEC', ana: 75_000, ben: 30_000 });
  assert.deepEqual(await board('payout', 'all_time'), { unit: 'UEC', ana: 82_000, ben: 30_000 });
  assert.deepEqual(await board('hauling'), { unit: 'UEC', ana: 55_000, ben: 0 });
  assert.deepEqual(await board('contract'), { unit: 'UEC', ana: 20_000, ben: 30_000 });
  assert.deepEqual(await board('mining'), { unit: 'SCU', ana: 0, ben: 17.3 });
  assert.deepEqual(await board('salvage'), { unit: 'SCU', ana: 11, ben: 0 });
  assert.deepEqual(await board('refining'), { unit: 'SCU', ana: 6, ben: 0 });
  assert.deepEqual(await board('sessions'), { unit: 'count', ana: 4, ben: 4 });
  assert.deepEqual(await board('activity'), { unit: 'count', ana: 4, ben: 4 });
  assert.equal((await fetch(`${base}/leaderboard/constructor`)).status, 400);

  // "today" is the last 24 hours, not everything since yesterday began.
  await upload('ben', 'hauling', { agreed_payout: 1_000 }, hoursAgo(24.1));
  assert.deepEqual(await board('hauling', 'today'), { unit: 'UEC', ana: 55_000, ben: 0 });

  // Pending and rejected members stay out of activity, counts and cached stats.
  const assertEveHidden = async () => {
    const activity = await get('/stats/activity/recent');
    assert.deepEqual([...new Set(activity.map((a: any) => a.username))].sort(), ['ana', 'ben']);
    const stats = await get('/stats/clan');
    assert.equal(stats.memberCount, 2);
    assert.equal(stats.activeMembers, 2);
    assert.equal(stats.sessionCount, 9);
    assert.equal((await get('/health')).memberCount, 2);
    assert.equal((await fetch(`${base}/stats/member/eve`)).status, 404);
    await aggregate();
    const cached = JSON.parse((await db.get("SELECT value FROM clan_stats WHERE time_period = 'week'")).value);
    assert.equal(cached.memberCount, 2);
    assert.equal(cached.sessionCount, 9);
    assert.deepEqual(cached.topByActivity.map((m: any) => m.username).sort(), ['ana', 'ben']);
  };
  await assertEveHidden();
  await setStatus('eve', 'rejected');
  await assertEveHidden();

  // Approving brings back what was uploaded before.
  await setStatus('eve', 'approved');
  assert.equal((await get('/stats/clan')).memberCount, 3);
  assert.ok((await get('/stats/activity/recent')).some((a: any) => a.username === 'eve'));
  assert.equal((await board('payout')).eve, 999_999);

  // Old sessions are deleted, but "all time" still counts them. A second cleanup adds nothing.
  const allTime = async () => [
    await board('payout', 'all_time'), await board('mining', 'all_time'), await board('salvage', 'all_time'),
    await board('refining', 'all_time'), await board('sessions', 'all_time'),
    await get('/stats/clan?period=all_time'),
    (await get('/members')).map((m: any) => [m.username, m.session_count]).sort(),
  ];
  const before = await allTime();
  const { cleanup } = await import('../jobs/cleanupOldData');
  await db.run("UPDATE uploaded_sessions SET uploaded_at = datetime('now', '-91 days') WHERE occurred_at < ? OR session_type <> 'contract'", [hoursAgo(24)]);
  await cleanup();
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM uploaded_sessions')).n, 3);
  assert.deepEqual(await allTime(), before);
  await cleanup();
  assert.deepEqual(await allTime(), before);
  assert.deepEqual(await board('mining'), { unit: 'SCU', ana: 0, ben: 0, eve: 0 });

  console.log('leaderboards and member approval: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
