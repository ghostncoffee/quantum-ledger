import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'org-delete-test-'));
  process.env.DATA_DIR = dataDir;
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'shared-token';
  process.env.ADMIN_TOKEN = 'admin-token';

  const { db, initDb } = await import('../db');
  const { requireAuth, requireAdmin } = await import('../middleware/auth');
  const { collectPosts, savePostSettings } = await import('../lib/discordPosts');
  const { cleanup } = await import('../jobs/cleanupOldData');
  await initDb();
  const backups = [2, 3].map(version => path.join(dataDir, `backup-before-update-${version}.db`));
  for (const backup of backups) fs.writeFileSync(backup, 'still names members');

  const app = express().use(express.json(), requireAuth);
  app.use('/upload', (await import('./upload')).default);
  app.use('/members', (await import('./members')).default);
  app.use('/membership', (await import('./membership')).default);
  app.use('/deleted-members', requireAdmin, (await import('./deletedMembers')).default);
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
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  const session = (username: string, days: number) =>
    shared('POST', '/upload/session', { username, session_type: 'contract', occurred_at: ago(days), data: { agreed_payout: 100 } });
  const hangar = (username: string) => shared('POST', '/upload/hangar', { username, ships: [{ name: 'Cutlass', type: 'multi' }] });
  const find = async (username: string) =>
    (await admin('GET', '/members?status=all')).body.find((m: any) => m.username === username);

  const channel = { enabled: true, channelId: '5' };
  await savePostSettings({ summary: channel, blueprints: channel, approvals: channel });

  // Fills every table that can hold something about a member, for two of them.
  const NAMES = [['Zebulon', '777001'], ['Bystander', '888002']];
  const op = (await admin('POST', '/ops', { title: 'Run', startsAt: ago(-1), endsAt: ago(-2), roles: [{ name: 'Crew', slots: null }] })).body;
  for (const [username, discordId] of NAMES) {
    await session(username, 1);
    await db.run("UPDATE uploaded_sessions SET uploaded_at = '2020-01-01' WHERE member_id = (SELECT id FROM members WHERE username = ?)", [username]);
    await cleanup(); // moves that one into the all-time totals
    await session(username, 0);
    await hangar(username);
    await admin('POST', '/discord/links', { discordId, discordName: `${username}#1`, username });
    await admin('POST', `/requests/link/${discordId}`, { approve: true });
    await shared('POST', '/upload/blueprints', { username, blueprints: [{ product_name: 'Coil', discovered_at: new Date().toISOString() }] });
    await admin('PUT', `/ops/${op.id}/signups/${discordId}`, { name: `${username}#1`, roleIndex: 0 });
  }
  await session('Zebulon', 2).then(r => assert.equal(r.status, 201)); // makes them the week's most active member
  const { id } = await find('Zebulon');
  const own = as((await admin('POST', `/members/${id}/token`)).body.token);
  await admin('POST', `/members/${(await find('Bystander')).id}/token`);
  await db.run("INSERT INTO link_requests (discord_id, discord_name, username) VALUES ('3', 'rival', 'zebulon')");
  await db.run("DELETE FROM server_settings WHERE key = 'discordSummaryFor'");
  const summary = async () => (await collectPosts()).find(p => p.category === 'summary')!.items[0];
  assert.ok(JSON.stringify(await summary()).includes('Zebulon'));

  const tables = (await db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")).map(t => t.name as string);
  const mentions = async (...needles: string[]) => {
    const found: string[] = [];
    for (const table of tables) {
      const rows = JSON.stringify(await db.all(`SELECT * FROM ${table}`));
      if (needles.some(n => rows.includes(n))) found.push(table);
    }
    return found.sort();
  };
  const inFiles = (needle: string) => fs.readdirSync(dataDir).some(f => fs.readFileSync(path.join(dataDir, f)).includes(needle));
  // Fails when a new table starts to hold member data, so that deleting is extended to it too.
  const everywhere = ['activity_log', 'discord_posts', 'link_requests', 'member_blueprints', 'member_ships',
    'member_tokens', 'members', 'op_signups', 'session_totals', 'uploaded_sessions'];
  assert.deepEqual(await mentions(id, 'Zebulon', 'zebulon', '777001'), everywhere);
  const bystander = [(await find('Bystander')).id, 'Bystander', '888002'];
  const before = await mentions(...bystander);

  // ── Deleting ──
  assert.equal((await shared('DELETE', `/members/${id}`)).status, 403);
  assert.equal((await own('DELETE', `/members/${id}`)).status, 403);
  assert.equal((await admin('DELETE', '/members/nobody')).status, 404);
  assert.equal((await admin('DELETE', `/members/${id}`)).status, 200);
  assert.deepEqual(await mentions(id, 'Zebulon', 'zebulon', '777001'), []);
  assert.ok(!inFiles('Zebulon') && !inFiles('777001'), 'nothing is left in the database file');
  assert.ok(inFiles('Bystander'));
  assert.equal((await own('GET', '/members')).status, 401);

  // Everyone else keeps theirs, and the summary is made again without the deleted member.
  const again = JSON.stringify(await summary());
  assert.ok(again.includes('Bystander') && !again.includes('Zebulon'));
  assert.deepEqual(await mentions(...bystander), before);

  // ── An app that is still syncing can't bring it back ──
  for (const res of [await hangar('Zebulon'), await hangar('zebulon'), await session('Zebulon', 0)]) assert.equal(res.status, 403);
  assert.deepEqual(await mentions('Zebulon', 'zebulon'), []);
  assert.equal((await hangar('Bystander')).status, 403); // has a personal token
  assert.equal((await hangar('Someone new')).status, 200);

  // ── An officer can let them back in, and they start from nothing ──
  assert.equal((await shared('GET', '/deleted-members')).status, 403);
  assert.deepEqual((await admin('GET', '/deleted-members')).body, { count: 1 });
  assert.equal((await admin('POST', '/deleted-members/allow', { username: 'Typo' })).status, 404);
  assert.equal((await admin('POST', '/deleted-members/allow', {})).status, 400);
  assert.equal((await admin('POST', '/deleted-members/allow', { username: ' zebulon ' })).status, 200);
  assert.equal((await hangar('Zebulon')).status, 200);
  const back = await find('Zebulon');
  assert.deepEqual([back.status, back.session_count, back.has_discord], ['pending', 0, 0]);

  // Approving a Discord link lets them back in too.
  assert.equal((await admin('DELETE', `/members/${back.id}`)).status, 200); // someone still waiting can be deleted
  await admin('POST', '/discord/links', { discordId: '777001', discordName: 'z', username: 'Zebulon' });
  assert.equal((await hangar('Zebulon')).status, 403); // asking isn't enough
  await admin('POST', '/requests/link/777001', { approve: true });
  assert.equal((await hangar('Zebulon')).status, 200);
  assert.deepEqual((await admin('GET', '/deleted-members')).body, { count: 0 });

  // ── A member can leave by themselves, with their own token only ──
  await admin('PATCH', `/members/${(await find('Zebulon')).id}/status`, { status: 'approved' });
  const leaver = as((await admin('POST', `/members/${(await find('Zebulon')).id}/token`)).body.token);
  assert.deepEqual((await leaver('GET', '/membership')).body, { username: 'Zebulon' });
  for (const other of [shared, admin]) {
    assert.deepEqual((await other('GET', '/membership')).body, { username: null });
    assert.equal((await other('DELETE', '/membership', { username: 'Zebulon' })).status, 403);
  }
  const code = 'anonymous#123456789012#';
  const sendCode = (stop: boolean) => leaver('POST', '/upload/hangar', { username: code, ships: stop ? [] : [{ name: 'Idris', type: 'combat' }], stop });
  await sendCode(false);
  await hangar('Someone new'); // stored without an owner now
  await db.run('VACUUM INTO ?', [backups[0]]); // a copy from before an update, which has the code's ships too
  assert.equal((await sendCode(true)).status, 200);
  assert.equal((await leaver('DELETE', '/membership', { username: 'Bystander' })).status, 200); // a name in the request is ignored
  assert.deepEqual(await mentions('Zebulon', 'zebulon', '777001', code, 'Idris'), []);
  assert.ok(!inFiles('Zebulon') && !inFiles('777001') && !inFiles(code) && !inFiles('Idris'));
  assert.deepEqual(await mentions(...bystander), before);
  assert.equal((await leaver('GET', '/membership')).status, 401);
  assert.equal((await hangar('Zebulon')).status, 403);
  // Joining again goes the usual way.
  const rejoined = await admin('POST', '/members', { username: 'Zebulon' });
  assert.equal(rejoined.status, 201);
  assert.deepEqual((await as(rejoined.body.token)('GET', '/membership')).body, { username: 'Zebulon' });

  assert.deepEqual(backups.filter(fs.existsSync), [], 'the copies from before updates still held their data');
  console.log("deleting a member's data: ok");
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
