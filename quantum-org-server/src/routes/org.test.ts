import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-page-test-'));
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'shared-token';
  process.env.ADMIN_TOKEN = 'admin-token';

  const { db, initDb } = await import('../db');
  const { requireAuth } = await import('../middleware/auth');
  const { issueToken } = await import('../lib/memberTokens');
  await initDb();

  const app = express().use(express.json(), requireAuth);
  app.use('/upload', (await import('./upload')).default);
  app.use('/members', (await import('./members')).default);
  app.use('/settings', (await import('./settings')).default);
  app.use('/blueprints', (await import('./blueprints')).default);
  app.use('/org', (await import('./org')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));

  const call = async (token: string, method: string, url: string, body?: object, headers = {}) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers },
      body: body && JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, etag: res.headers.get('etag'), text, body: text ? JSON.parse(text) : null };
  };
  // As the app does it: without this Cache-Control, fetch asks for a full answer.
  const known = (etag: string | null) => ({ 'If-None-Match': etag, 'Cache-Control': 'max-age=0' });
  const org = (token: string, username?: string, headers = {}) =>
    call(token, 'GET', `/org${username === undefined ? '' : `?username=${encodeURIComponent(username)}`}`, undefined, headers);
  const setStatus = (username: string, status: string) => db.run('UPDATE members SET status = ? WHERE username = ?', [status, username]);

  for (const username of ['ana', 'bób', 'eve']) {
    await call('shared-token', 'POST', '/upload/hangar', { username, ships: [{ name: 'Prospector', type: 'mining', nickname: `${username}s own` }] });
    await call('shared-token', 'POST', '/upload/blueprints', { username, blueprints: [{ product_name: `Only ${username}` }, { product_name: 'Shared one' }] });
  }

  // With the shared token, only the name of an approved member gets an answer.
  assert.equal((await org('shared-token', 'ana')).status, 403);
  await setStatus('ana', 'approved');
  await setStatus('bób', 'approved');
  for (const name of [undefined, '', 'eve', 'nobody', 'anonymous#123456789012#']) {
    const refused = await org('shared-token', name);
    assert.equal(refused.status, 403, `${name} is refused`);
    assert.deepEqual(Object.keys(refused.body), ['error']);
  }
  assert.equal((await org('wrong', 'ana')).status, 401);
  assert.equal((await org('shared-token', 'bób')).status, 200);

  // It has what the dashboard shows, and nothing of members who aren't approved.
  const { body, etag, text } = await org('shared-token', 'ana');
  assert.equal(body.fleetIsAnonymous, false);
  assert.equal(body.ships[0].count, 2);
  assert.deepEqual(body.ships[0].owners, [{ username: 'ana', count: 1 }, { username: 'bób', count: 1 }]);
  assert.deepEqual(body.blueprints.map((b: any) => b.product_name), ['Only ana', 'Only bób', 'Shared one']);
  assert.deepEqual(body.ships, (await call('shared-token', 'GET', '/members/ships')).body);
  assert.deepEqual(body.blueprints, (await call('shared-token', 'GET', '/blueprints')).body);
  assert.ok(!text.includes('eve') && !text.includes('s own'), 'no unapproved members or nicknames');

  // Asking again costs nothing until something changes, but still needs approval.
  const again = await org('shared-token', 'ana', known(etag));
  assert.deepEqual([again.status, again.text], [304, '']);
  assert.equal((await org('shared-token', 'eve', known(etag))).status, 403);

  // A personal token speaks for its owner, whatever name comes with it, and only while they are approved.
  const token = await issueToken((await db.get("SELECT id FROM members WHERE username = 'ana'")).id);
  assert.equal((await org(token)).status, 200);
  assert.equal((await org(token, 'eve')).status, 200);
  assert.match((await org('shared-token', 'ana')).body.error, /personal token/);
  await setStatus('ana', 'rejected');
  assert.equal((await org(token)).status, 401);
  await setStatus('ana', 'approved');
  assert.equal((await org('admin-token')).status, 200);

  // Owners disappear with the org's switch, and also when one member's app uses a code.
  const anonymous = async () => {
    const answer = await org(token, undefined, known(etag));
    assert.equal(answer.status, 200, 'an earlier answer with owners is out of date');
    assert.equal(answer.body.fleetIsAnonymous, true);
    assert.ok(answer.body.ships.length && answer.body.ships.every((s: any) => s.owners.length === 0));
    assert.ok(!JSON.stringify(answer.body.ships).includes('ana'));
  };
  await call('admin-token', 'PATCH', '/settings', { anonymousFleet: true });
  await anonymous();
  await call('admin-token', 'PATCH', '/settings', { anonymousFleet: false });
  assert.equal((await org(token)).body.fleetIsAnonymous, false);
  await call('shared-token', 'POST', '/upload/hangar', { username: 'anonymous#123456789012#', ships: [{ name: 'Carrack', type: 'multi' }] });
  await anonymous();

  server.close();
  server.closeAllConnections();
  console.log('org page: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
