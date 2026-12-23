import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-wipe-test-'));
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'shared-token';
  process.env.ADMIN_TOKEN = 'admin-token';
  process.env.DISCORD_BOT_TOKEN = 'unused';
  process.env.ORG_SERVER_ADMIN_TOKEN = 'admin-token';
  process.env.DISCORD_GUILD_ID = '1';
  process.env.DISCORD_OFFICER_ROLE_ID = '2';
  process.env.ORG_TIMEZONE = 'Europe/Amsterdam';

  const { db, initDb } = await import('../db');
  const { requireAuth, requireAdmin } = await import('../middleware/auth');
  const { collectPosts, savePostSettings } = await import('../lib/discordPosts');
  await initDb();
  await db.run("INSERT INTO members (id, username, status) VALUES ('1', 'ana', 'approved'), ('2', 'bo', 'approved')");
  await savePostSettings({ blueprints: { enabled: true, channelId: '5' } });

  const app = express().use(express.json(), requireAuth);
  app.use('/api/upload', (await import('./upload')).default);
  app.use('/api/settings', (await import('./settings')).default);
  app.use('/api/wipe', requireAdmin, (await import('./wipe')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ORG_SERVER_URL = url;

  const as = (token: string) => async (method: string, path: string, body?: object) => {
    const res = await fetch(`${url}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const shared = as('shared-token');
  const admin = as('admin-token');
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const OLD = { product_name: 'Old', discovered_at: ago(100) };
  const NEW = { product_name: 'New', discovered_at: ago(1).slice(0, 19).replace('T', ' ') }; // SQLite's format, in UTC
  const UNDATED = { product_name: 'Undated' };
  const sync = () => shared('POST', '/upload/blueprints', { username: 'ana', blueprints: [OLD, NEW, UNDATED] });
  const hangar = (username: string) => shared('POST', '/upload/hangar', { username, ships: [{ name: 'Cutlass', type: 'multi' }] });
  const blueprints = async () => (await db.all('SELECT product_name FROM member_blueprints ORDER BY id')).map(b => b.product_name);
  const count = async (table: string) => (await db.get(`SELECT COUNT(*) AS n FROM ${table}`)).n;
  const seen = async () => (await shared('GET', '/settings')).body.wipe;

  await sync();
  await hangar('ana');
  await hangar('bo');
  await shared('POST', '/upload/session', { username: 'ana', session_type: 'contract', occurred_at: ago(100), data: { agreed_payout: 5 } });
  assert.equal(await seen(), null);
  const activity = await count('activity_log');
  assert.deepEqual((await collectPosts())[0].items[0].blueprints, ['New']);
  await db.run('DELETE FROM discord_posts');

  // ── Only for admins, and only with something picked ──
  for (const [method, path] of [['GET', '/wipe'], ['POST', '/wipe'], ['POST', '/wipe/undo']]) {
    assert.equal((await shared(method, path, method === 'POST' ? { blueprints: true, ships: true } : undefined)).status, 403);
  }
  assert.equal((await admin('POST', '/wipe', { blueprints: false, ships: false })).status, 400);
  assert.equal((await admin('POST', '/wipe', { blueprints: true, ships: true, wipedAt: 'soon' })).status, 400);
  assert.equal((await admin('POST', '/wipe/undo')).status, 409);
  assert.deepEqual(await blueprints(), ['Old', 'New', 'Undated']);

  // ── A wipe ──
  assert.deepEqual((await admin('GET', `/wipe?wipedAt=${ago(50)}`)).body, { counts: { blueprints: 2, ships: 2 }, last: null });
  assert.deepEqual((await admin('POST', '/wipe', { blueprints: true, ships: true, wipedAt: ago(50) })).body, { blueprints: 2, ships: 2 });
  assert.deepEqual(await blueprints(), ['New']);
  assert.equal(await count('member_ships'), 0);
  assert.equal(await count('uploaded_sessions'), 1);
  assert.equal(await count('activity_log'), activity);
  const first = await seen();
  assert.deepEqual(Object.keys(first).sort(), ['blueprintsBefore', 'id', 'shipsBefore']);

  // An app that still has the old ones can't bring them back. New ones still arrive.
  await sync();
  assert.deepEqual(await blueprints(), ['New']);
  await hangar('ana');
  assert.equal(await count('member_ships'), 1);

  // ── Only ships, now ──
  await admin('POST', '/wipe', { blueprints: false, ships: true, wipedAt: '2999-01-01' });
  const second = await seen();
  assert.notEqual(second.id, first.id);
  assert.equal(second.blueprintsBefore, first.blueprintsBefore);
  assert.ok(second.shipsBefore > first.shipsBefore && second.shipsBefore <= new Date().toISOString());
  assert.deepEqual(await blueprints(), ['New']);
  assert.equal(await count('member_ships'), 0);

  const { last: lastWipe } = (await admin('GET', '/wipe')).body;
  assert.deepEqual([lastWipe.blueprints, lastWipe.ships], [false, true]);

  // ── Undo goes one wipe back, and tells apps to send everything again ──
  assert.deepEqual(await admin('POST', '/wipe/undo'), { status: 200, body: { blueprints: false, ships: true } });
  const undone = await seen();
  assert.ok(![first.id, second.id].includes(undone.id));
  assert.equal(undone.shipsBefore, first.shipsBefore);
  assert.equal(undone.blueprintsBefore, first.blueprintsBefore); // wiped before that, so still out
  assert.equal((await admin('GET', '/wipe')).body.last, null);
  assert.equal((await admin('POST', '/wipe/undo')).status, 409);

  await db.run("DELETE FROM server_settings WHERE key = 'gameWipe'");
  await db.run('DELETE FROM member_blueprints');
  await sync();
  assert.deepEqual(await blueprints(), ['Old', 'New', 'Undated']);
  assert.equal(await count('activity_log'), activity + 1); // only the undated one can't be recognised
  assert.deepEqual(await collectPosts(), []); // New isn't announced twice

  // ── /wipe in Discord ──
  const { execute, handleWipeButton } = await import('../bot/commands/wipe');
  const replies: any[] = [];
  const person = (roles: string[], options: Record<string, string> = {}, customId = '') => ({
    guildId: '1', member: { roles }, memberPermissions: null, customId,
    options: { getSubcommand: () => options.subcommand ?? 'clear', getString: (name: string) => options[name] ?? null },
    deferReply: async () => {}, deferUpdate: async () => {},
    reply: async (r: any) => { replies.push(r); }, editReply: async (r: any) => { replies.push(r); },
  }) as any;
  const last = () => replies[replies.length - 1];

  await execute(person([]));
  assert.match(last().content, /Only officers/);
  await handleWipeButton(person([], {}, 'wipe:confirm:both:1'));
  assert.match(last().content, /Only officers/);
  await execute(person(['2'], { date: 'last week' }));
  assert.match(last(), /can't read/);
  await execute(person(['2'], { date: '2999-01-01' }));
  assert.match(last(), /still to come/);
  await hangar('ana');
  await execute(person(['2'], { date: '2026-01-15', what: 'blueprints' }));
  assert.match(last().content, /1 blueprint\*\*/);
  assert.equal(last().components[0].components[0].data.custom_id, `wipe:confirm:blueprints:${Date.parse('2026-01-14T23:00:00Z')}`);
  await execute(person(['2']));
  assert.match(last().content, /3 blueprints\*\*[^]*1 ship\*\*/);
  const confirm = last().components[0].components[0].data.custom_id;
  assert.equal((await blueprints()).length, 3); // nothing goes before it is confirmed
  await handleWipeButton(person(['2'], {}, 'wipe:cancel'));
  assert.equal((await blueprints()).length, 3);
  await handleWipeButton(person(['2'], {}, confirm));
  assert.match(last().content, /Cleared 3 blueprints and 1 ship\./);
  assert.deepEqual(await blueprints(), []);
  assert.equal(await count('member_ships'), 0);

  // ── /wipe undo ──
  await execute(person([], { subcommand: 'undo' }));
  assert.match(last().content, /Only officers/);
  const wiped = await seen();
  await execute(person(['2'], { subcommand: 'undo' }));
  assert.match(last(), /is undone\. Blueprints and ships come back/);
  assert.notEqual((await seen()).id, wiped.id);
  await sync();
  assert.equal((await blueprints()).length, 3); // accepted again
  await execute(person(['2'], { subcommand: 'undo' }));
  assert.match(last(), /no wipe to undo/);

  // ── Only blueprints ──
  await hangar('ana');
  await execute(person(['2'], { what: 'blueprints' }));
  await handleWipeButton(person(['2'], {}, last().components[0].components[0].data.custom_id));
  assert.match(last().content, /Cleared 3 blueprints\. /);
  assert.equal(await count('member_ships'), 1);
  assert.equal((await seen()).shipsBefore, null);
  await execute(person(['2'], { subcommand: 'undo' }));
  assert.match(last(), /is undone\. Blueprints come back/);

  console.log('game wipe: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
