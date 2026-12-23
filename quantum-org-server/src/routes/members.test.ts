import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-members-test-'));
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'shared-token';
  process.env.ADMIN_TOKEN = 'admin-token';

  const { db, initDb } = await import('../db');
  const { requireAuth, requireAdmin } = await import('../middleware/auth');
  await initDb();
  await initDb(); // starting again must not fail

  const app = express().use(express.json(), requireAuth);
  app.use('/upload', (await import('./upload')).default);
  app.use('/members', (await import('./members')).default);
  app.use('/settings', (await import('./settings')).default);
  app.use('/requests', requireAdmin, (await import('./requests')).default);
  app.use('/discord', requireAdmin, (await import('./discord')).default);
  app.use('/ops', (await import('./ops')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));

  const as = (token: string) => async (method: string, url: string, body?: object) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const shared = as('shared-token');
  const admin = as('admin-token');
  const hangar = (username: string, ...ships: string[]) =>
    ({ username, ships: ships.map(name => ({ name, type: 'multi', scu_capacity: 1 })) });
  const member = async (username: string) => (await admin('GET', '/members?status=all')).body.find((m: any) => m.username === username);
  const link = (discordId: string, username: string) =>
    admin('POST', '/discord/links', { discordId, discordName: `user${discordId}`, username });

  // ── Requests and linking ──
  await shared('POST', '/upload/hangar', hangar('Ana', 'Cutlass'));
  await shared('POST', '/upload/hangar', hangar('Eve'));
  assert.equal((await link('1', 'ana')).body.username, 'Ana'); // finds the existing spelling
  assert.equal((await link('9', 'Ana')).body.result, 'requested');
  assert.equal((await link('3', 'Newbie')).body.result, 'requested');
  assert.equal((await shared('GET', '/requests')).status, 403);
  assert.deepEqual((await admin('GET', '/requests')).body.map((r: any) => `${r.kind} ${r.username}`).sort(),
    ['link Ana', 'link Ana', 'link Newbie', 'member Ana', 'member Eve']);
  assert.equal((await admin('GET', '/discord/members/1')).status, 404); // nothing until an officer agrees

  assert.equal((await admin('POST', '/requests/link/1', { approve: true })).status, 200);
  assert.equal((await member('Ana')).status, 'approved');
  assert.deepEqual((await admin('GET', '/discord/members/1')).body.ships, [{ name: 'Cutlass', count: 1 }]);
  assert.equal((await admin('POST', '/requests/link/9', { approve: true })).status, 409); // the rival claim is gone
  assert.equal((await link('9', 'ANA')).body.result, 'taken');
  assert.equal((await link('1', 'Eve')).body.result, 'already_linked');
  await admin('POST', '/requests/link/3', { approve: true });
  assert.equal((await member('Newbie')).status, 'approved'); // linking can come before the first upload

  const eve = await member('Eve');
  assert.equal((await admin('POST', `/requests/member/${eve.id}`, { approve: false })).status, 200);
  assert.equal((await admin('POST', `/requests/member/${eve.id}`, { approve: true })).status, 409);
  assert.equal((await member('Eve')).status, 'rejected');
  assert.equal((await link('4', 'Eve')).body.result, 'rejected');
  assert.deepEqual((await admin('GET', '/requests')).body, []);

  // ── Personal tokens ──
  const ana = await member('Ana');
  assert.equal((await shared('POST', `/members/${ana.id}/token`)).status, 403);
  assert.equal((await admin('POST', `/members/${eve.id}/token`)).status, 404);
  const first = as((await admin('POST', `/members/${ana.id}/token`)).body.token);
  const { token, replaced } = (await admin('POST', `/members/${ana.id}/token`)).body;
  assert.equal(replaced, true);
  const own = as(token);
  assert.equal((await first('GET', '/members')).status, 401); // replaced
  assert.equal((await own('GET', '/members?limit=1')).status, 200); // the app's connection test
  assert.equal((await own('PATCH', '/settings', { clanName: 'x' })).status, 403);
  assert.ok(!JSON.stringify(await db.all('SELECT * FROM member_tokens')).includes(token));

  // It always uploads as Ana, and the shared token no longer can.
  assert.equal((await own('POST', '/upload/hangar', hangar('Newbie', 'Prospector'))).status, 200);
  assert.deepEqual((await own('GET', '/members/Ana')).body.ships.map((s: any) => s.name), ['Prospector']);
  assert.deepEqual((await own('GET', '/members/Newbie')).body.ships, []);
  assert.equal((await shared('POST', '/upload/hangar', hangar('Ana', 'Fake'))).status, 403);
  assert.equal((await shared('POST', '/upload/hangar', hangar('Newbie', 'Aurora'))).status, 200);

  // Officers can stop accepting the shared token altogether.
  await admin('PATCH', '/settings', { personalTokensOnly: true });
  assert.equal((await shared('GET', '/members')).status, 401);
  assert.equal((await own('GET', '/members')).status, 200);

  // Someone new can't upload then, so an officer adds them, which gives them a token right away.
  assert.equal((await shared('POST', '/upload/hangar', hangar('Zed', 'Aurora'))).status, 401);
  assert.equal(await member('Zed'), undefined);
  assert.equal((await own('POST', '/members', { username: 'Zed' })).status, 403);
  assert.equal((await admin('POST', '/members', { username: '  ' })).status, 400);
  const added = await admin('POST', '/members', { username: ' Zed ' });
  assert.equal(added.status, 201);
  assert.equal(added.body.serverId, 'test');
  assert.equal((await as(added.body.token)('POST', '/upload/hangar', hangar('Zed', 'Aurora'))).status, 200);
  assert.equal((await member('Zed')).status, 'approved');
  assert.equal((await member('Zed')).ship_count, 1);
  // Adding an existing name never hands out a token for it.
  for (const name of ['zed', 'Ana', 'Eve']) assert.equal((await admin('POST', '/members', { username: name })).status, 409);
  assert.equal((await own('GET', '/members')).status, 200);
  // A deleted member can be added again.
  await admin('DELETE', `/members/${(await member('Zed')).id}`);
  const again = await admin('POST', '/members', { username: 'Zed' });
  assert.equal(again.status, 201);
  assert.equal((await as(again.body.token)('POST', '/upload/hangar', hangar('Zed'))).status, 200);

  await admin('PATCH', '/settings', { personalTokensOnly: false });
  assert.equal((await shared('GET', '/members')).status, 200);

  // ── Operations ──
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  const plan = { title: 'Ore run', startsAt: inHours(1), endsAt: inHours(3), roles: [{ name: 'Pilot', slots: 1 }, { name: 'Crew', slots: null }] };
  assert.equal((await shared('POST', '/ops', plan)).status, 403);
  assert.equal((await admin('POST', '/ops', { ...plan, endsAt: inHours(0) })).status, 400);
  const op = (await admin('POST', '/ops', plan)).body;
  const signUp = (id: string, role: string) => admin('PUT', `/ops/${op.id}/signups/${id}`, { name: `user${id}`, roleIndex: ['Pilot', 'Crew'].indexOf(role) });
  const both = await Promise.all([signUp('1', 'Pilot'), signUp('5', 'Pilot')]);
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]); // one place, one winner
  await admin('DELETE', `/ops/${op.id}/signups/5`);
  assert.equal((await signUp('1', 'Pilot')).status, 200); // clicking again keeps your own place
  assert.equal((await signUp('5', 'Pilot')).status, 409);
  assert.equal((await signUp('5', 'Crew')).status, 200);
  assert.equal((await signUp('5', 'Cook')).status, 400);
  assert.equal((await admin('PUT', `/ops/${op.id}/signups/1/ship`, { ship: 'Idris' })).status, 400);
  assert.equal((await admin('PUT', `/ops/${op.id}/signups/5/ship`, { ship: 'Prospector' })).status, 400); // not linked
  await admin('PUT', `/ops/${op.id}/signups/1/ship`, { ship: 'Prospector' });
  assert.deepEqual((await shared('GET', '/ops')).body[0].signups.map((s: any) => [s.name, s.role, s.ship]),
    [['Ana', 'Pilot', 'Prospector'], ['user5', 'Crew', null]]);
  assert.equal((await admin('POST', `/ops/${op.id}/cancel`)).body.cancelled, true);
  assert.equal((await signUp('6', 'Crew')).status, 410);
  assert.deepEqual((await shared('GET', '/ops')).body, []);

  // ── Removing someone ends their access at once; restoring them needs a new token ──
  await admin('PATCH', `/members/${ana.id}/status`, { status: 'rejected' });
  assert.equal((await own('GET', '/members')).status, 401);
  assert.equal((await admin('GET', '/discord/members/1')).status, 404);
  await admin('PATCH', `/members/${ana.id}/status`, { status: 'approved' });
  assert.equal((await own('GET', '/members')).status, 401);
  assert.equal((await admin('GET', '/discord/members/1')).body.username, 'Ana');

  console.log('member requests, personal tokens and operations: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
