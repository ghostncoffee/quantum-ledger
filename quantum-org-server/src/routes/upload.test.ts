import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'org-upload-test-'));
  process.env.DATA_DIR = dataDir;
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'member-token';
  process.env.ADMIN_TOKEN = 'admin-token';

  const { db, initDb } = await import('../db');
  const { getLeaderboard } = await import('../lib/leaderboard');
  const { plain } = await import('../bot/lib/format');
  await initDb();
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.join(dataDir, 'clan-data-server.db')).mode & 0o077, 0, 'only the server may read the database');
  }
  await db.run("INSERT INTO members (id, username, status) VALUES ('1', 'ana', 'approved'), ('2', 'bo', 'approved')");

  const app = express().use(express.json(), (await import('./upload')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const upload = async (username: string, session_type: string, data: object, occurred_at = new Date().toISOString()) =>
    (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, session_type, occurred_at, data }),
    })).status;

  // Dates: only real ones, and none from far ahead.
  assert.equal(await upload('ana', 'salvage', {}, '<b>now</b>'), 400);
  assert.equal(await upload('ana', 'salvage', {}, '2026-01-02 03:04:05'), 201);
  assert.equal(await upload('ana', 'salvage', {}, '2026-01-02T03:04:05.000Z'), 201);
  assert.equal(await upload('ana', 'salvage', {}, '9999-12-31T00:00:00.000Z'), 201);
  const { latest } = await db.get('SELECT MAX(occurred_at) AS latest FROM activity_log');
  assert.ok(Date.parse(latest) <= Date.now());

  // An absurd amount neither fails the upload nor breaks the board for others.
  assert.equal(await upload('ana', 'contract', { agreed_payout: 1e308, bonus_payout: 1e308 }), 201);
  assert.equal(await upload('ana', 'contract', { agreed_payout: '1e308', bonus_payout: 'x' }), 201);
  assert.equal(await upload('ana', 'mining', { total_value_estimate: 'x', ore_lines: [{ scu: 1e308 }, { scu: 1e308 }] }), 201);
  assert.equal(await upload('bo', 'contract', { agreed_payout: 5000, bonus_payout: 250 }), 201);
  assert.equal(await upload('bo', 'mining', { ore_lines: [{ scu: 1.5 }, { scu: 2 }] }), 201);
  const value = async (metric: string, name: string) =>
    (await getLeaderboard(metric, 'week', 10)).entries.find(e => e.username === name)?.value;
  assert.equal(await value('payout', 'bo'), 5250);
  assert.equal(await value('mining', 'bo'), 3.5);
  assert.ok(Number.isFinite(await value('payout', 'ana')));
  assert.ok(Number.isFinite(await value('mining', 'ana')));

  // Names can't hide a link behind other words in Discord.
  assert.equal(plain('[Prize](https://example.com)'), '\\[Prize](https://example.com)');

  server.close();
  console.log('uploads: ok');
}

main().catch(err => { console.error(err); process.exit(1); });
