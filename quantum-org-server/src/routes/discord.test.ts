import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-discord-test-'));
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'member-token';
  process.env.ADMIN_TOKEN = 'admin-token';
  process.env.DISCORD_BOT_TOKEN = 'unused';
  process.env.ORG_SERVER_ADMIN_TOKEN = 'admin-token';
  process.env.DISCORD_GUILD_ID = '1';
  process.env.DISCORD_OFFICER_ROLE_ID = '2';

  const { db, initDb } = await import('../db');
  const { lastSummaryTime } = await import('../lib/discordPosts');
  const { requireAuth, requireAdmin } = await import('../middleware/auth');
  await initDb();

  const app = express().use(express.json(), requireAuth);
  app.use('/upload', (await import('./upload')).default);
  app.use('/settings', (await import('./settings')).default);
  app.use('/ops', (await import('./ops')).default);
  app.use('/discord', requireAdmin, (await import('./discord')).default);
  const server = express().use('/api', app).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ORG_SERVER_URL = url;

  const call = async (method: string, path: string, body?: object, token = 'admin-token') => {
    const res = await fetch(`${url}/api${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const channels = [{ id: '11', name: 'news', canPost: true }, { id: '22', name: 'officers', canPost: true }];
  const report = { channels, guilds: [{ id: '1', name: 'Org', roles: [] }], inviteUrl: 'https://discord.com/x', problem: null };
  const poll = async () => (await call('POST', '/discord/poll', report)).body.posts;
  const now = () => new Date().toISOString();
  const blueprints = (username: string, ...names: [string, string | null][]) =>
    call('POST', '/upload/blueprints', { username, blueprints: names.map(([product_name, discovered_at]) => ({ product_name, discovered_at })) });
  const approve = (username: string) => db.run("UPDATE members SET status = 'approved' WHERE username = ?", [username]);

  // Mondays 09:00 UTC, also on the day itself.
  const last = (iso: string) => lastSummaryTime(new Date(iso)).toISOString();
  assert.equal(last('2026-12-22T13:00:00Z'), '2026-12-21T09:00:00.000Z');
  assert.equal(last('2026-12-21T09:00:00Z'), '2026-12-21T09:00:00.000Z');
  assert.equal(last('2026-12-21T08:59:59Z'), '2026-12-14T09:00:00.000Z');
  assert.equal(last('2026-12-20T23:00:00Z'), '2026-12-14T09:00:00.000Z');

  // Only an admin can see or change any of this.
  assert.equal((await call('GET', '/discord', undefined, 'member-token')).status, 403);
  assert.equal((await call('POST', '/discord/poll', report, 'member-token')).status, 403);

  // Everything is off to begin with, and nothing from before is posted once it's switched on.
  await call('POST', '/upload/hangar', { username: 'ana', ships: [] });
  assert.deepEqual(await poll(), []);
  assert.equal((await call('PATCH', '/discord', { summary: { enabled: true, channelId: null } })).status, 400);
  assert.equal((await call('PATCH', '/discord', { approvals: { enabled: true, channelId: '22' } })).status, 200);
  assert.deepEqual(await poll(), []);

  // One switch doesn't affect the others, and each goes to its own channel.
  await approve('ana');
  await blueprints('ana', ['Gadget', now()]);
  await call('POST', '/upload/hangar', { username: 'eve', ships: [] });
  await call('POST', '/upload/hangar', { username: 'bob', ships: [] });
  await blueprints('eve', ['Gizmo', now()]);
  let posts = await poll();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].channelId, '22');
  assert.deepEqual(posts[0].items.map((i: any) => [i.kind, i.username]), [['member', 'eve'], ['member', 'bob']]);

  // Unconfirmed posts are offered again. Someone already dealt with is dropped.
  await approve('eve');
  posts = await poll();
  assert.deepEqual(posts[0].items.map((i: any) => i.username), ['bob']);
  await call('POST', '/discord/posted', { ids: posts[0].ids });
  assert.deepEqual(await poll(), []);

  // Only new unlocks by approved members, not the history an app sends when it first connects.
  await call('PATCH', '/discord', { blueprints: { enabled: true, channelId: '11' } });
  const sqliteNow = (await db.get("SELECT datetime('now') AS t")).t;
  await blueprints('ana', ['Old', '2026-01-01T00:00:00Z'], ['Undated', null], ['New', now()], ['Newer', sqliteNow], ['Gadget', now()]);
  await blueprints('bob', ['Secret', now()]);
  posts = await poll();
  assert.deepEqual(posts.map((p: any) => [p.category, p.channelId, p.items]), [
    ['blueprints', '11', [{ username: 'ana', blueprints: ['New', 'Newer'] }]],
  ]);

  // Switching a category off drops what it had waiting.
  await call('PATCH', '/discord', { blueprints: { enabled: false, channelId: '11' } });
  await call('PATCH', '/discord', { blueprints: { enabled: true, channelId: '11' } });
  assert.deepEqual(await poll(), []);

  // The weekly summary waits for the next Monday, then comes once.
  await call('POST', '/upload/session', { username: 'ana', session_type: 'hauling', occurred_at: now(), data: { agreed_payout: 5000 } });
  await call('PATCH', '/discord', { summary: { enabled: true, channelId: '11' } });
  assert.deepEqual(await poll(), []);
  await db.run(`UPDATE server_settings SET value = '"2026-01-05T09:00:00.000Z"' WHERE key = 'discordSummaryFor'`);
  posts = await poll();
  assert.equal(posts[0].category, 'summary');
  assert.equal(posts[0].items[0].sessionCount, 1);
  assert.equal(posts[0].items[0].blueprintCount, 4);
  assert.deepEqual(posts[0].items[0].leaders, [
    { metric: 'sessions', unit: 'count', username: 'ana', value: 1 },
    { metric: 'payout', unit: 'UEC', username: 'ana', value: 5000 },
  ]);
  await call('POST', '/discord/posted', { ids: posts[0].ids });
  assert.deepEqual(await poll(), []);

  // Everyone who signed up for an operation is reminded once, half an hour before, with every other post off.
  for (const category of ['summary', 'blueprints', 'approvals']) await call('PATCH', '/discord', { [category]: { enabled: false, channelId: null } });
  const plan = async (minutes: number, ...signups: string[]) => {
    const at = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
    const { id } = (await call('POST', '/ops', { title: 'Ore run', startsAt: at(minutes), endsAt: at(minutes + 60), roles: [{ name: 'Crew', slots: null }] })).body;
    await call('PATCH', `/ops/${id}`, { channelId: '33', messageId: '44', eventId: null });
    for (const user of signups) await signUp(id, user);
    return id as string;
  };
  const signUp = (id: string, user: string) => call('PUT', `/ops/${id}/signups/${user}`, { name: `user${user}`, roleIndex: 0 });
  const startIn = (id: string, minutes: number) =>
    db.run('UPDATE ops SET starts_at = ? WHERE id = ?', [new Date(Date.now() + minutes * 60_000).toISOString(), id]);

  const op = await plan(60, '5', '6');
  await plan(20, '5'); // planned too late for a reminder
  await startIn(op, 31);
  assert.deepEqual(await poll(), []);
  await startIn(op, 29);
  posts = await poll();
  assert.deepEqual(posts.map((p: any) => [p.category, p.channelId, p.items[0].signups.map((s: any) => s.discordId)]), [['reminders', '33', ['5', '6']]]);
  await call('DELETE', `/ops/${op}/signups/6`);
  posts = await poll(); // not confirmed yet, so it's offered again, without who left
  assert.deepEqual(posts[0].items[0].signups.map((s: any) => s.discordId), ['5']);
  await call('POST', '/discord/posted', { ids: posts[0].ids });
  assert.deepEqual(await poll(), []);

  const [cancelled, started, empty] = [await plan(60, '5'), await plan(60, '5'), await plan(60)];
  for (const id of [cancelled, started, empty]) await startIn(id, 29);
  assert.equal((await poll()).length, 2); // nobody signed up for the third
  await call('POST', `/ops/${cancelled}/cancel`);
  await startIn(started, -1); // the bot was offline until after the start
  await signUp(empty, '5');
  assert.deepEqual(await poll(), []);

  // The dashboard gets the bot's channels. Members don't see any of it in the org settings.
  const state = (await call('GET', '/discord')).body;
  assert.deepEqual(state.channels, channels);
  assert.equal(state.bot.state, 'separate'); // it reports in, but this server didn't start it
  assert.equal(state.bot.guilds[0].name, 'Org');

  // ── /settings in Discord ──
  await call('PATCH', '/discord', { approvals: { enabled: true, channelId: '22' } });
  const { execute } = await import('../bot/commands/settings');
  const { PermissionsBitField, ChannelType } = await import('discord.js');
  const settings = async (options: Record<string, string>, changes: object = {}) => {
    let reply: any;
    const answer = async (r: any) => { reply = r; };
    await execute({
      guildId: '1', member: { roles: ['2'] }, memberPermissions: null,
      channelId: '33', channel: { type: ChannelType.GuildText }, appPermissions: new PermissionsBitField(PermissionsBitField.All),
      options: { getSubcommand: () => options.subcommand, getString: (name: string) => options[name] },
      deferReply: async () => {}, reply: answer, editReply: answer, ...changes,
    } as any);
    return reply;
  };
  const savedPosts = async () => (await call('GET', '/discord')).body.posts;
  const before = await savedPosts();
  const turnOn = { subcommand: 'posts', post: 'blueprints', switch: 'on' };
  assert.match((await settings(turnOn, { member: { roles: [] } })).content, /Only officers/);
  assert.match((await settings({ subcommand: 'show' }, { guildId: '9' })).content, /own Discord server/);
  assert.match(await settings(turnOn, { appPermissions: new PermissionsBitField() }), /can't post in this channel/);
  assert.match(await settings(turnOn, { channel: { type: ChannelType.PublicThread } }), /ordinary text channels/);
  assert.deepEqual(await savedPosts(), before);
  assert.match(await settings(turnOn), /Blueprint unlocks\*\* is on/);
  assert.deepEqual(await savedPosts(), { ...before, blueprints: { enabled: true, channelId: '33' } });
  assert.match(await settings({ ...turnOn, post: 'summary' }), /first one comes <t:\d+:F>/);
  assert.match(await settings({ ...turnOn, post: 'summary', switch: 'off' }), /is off/);
  assert.deepEqual((await savedPosts()).summary, { enabled: false, channelId: '33' });
  const shown = JSON.stringify((await settings({ subcommand: 'show' })).embeds[0]);
  assert.match(shown, /Weekly summary: off\\nBlueprint unlocks: on, in <#33>\\nApproval requests: on, in <#22>/);
  assert.match(shown, /Officer role: <@&2>/);

  // Hiding ship owners asks first, and showing them doesn't.
  const { handleSettingsButton } = await import('../bot/commands/settings');
  const press = async (customId: string, roles = ['2']) => {
    let reply: any;
    const answer = async (r: any) => { reply = r; };
    await handleSettingsButton({
      guildId: '1', member: { roles }, memberPermissions: null, customId, deferUpdate: async () => {}, reply: answer, editReply: answer,
    } as any);
    return reply.content;
  };
  const anonymous = async () => (await call('GET', '/settings')).body.anonymousFleet;
  const hide = { subcommand: 'anonymous-fleet', switch: 'on' };
  const confirm = (await settings(hide)).components[0].components[0].data.custom_id;
  assert.match(await press(confirm, []), /Only officers/);
  assert.match(await press('settings:cancel'), /Nothing was changed/);
  assert.equal(await anonymous(), 'false');
  assert.match(await press(confirm), /is on/);
  assert.equal(await anonymous(), 'true');
  assert.match(await settings(hide), /already on/);
  assert.match(await settings({ ...hide, switch: 'off' }), /show their owners/);
  assert.equal(await anonymous(), 'false');
  await call('POST', '/upload/hangar', { username: 'anonymous#123456789012#', ships: [] }); // a member asks for it too
  assert.match(await settings({ ...hide, switch: 'off' }), /stay hidden because 1 member has/);
  await db.run('DELETE FROM anonymous_codes');

  // The bot's own settings are checked, and its token is never sent back.
  assert.equal((await call('PATCH', '/discord/bot', { token: 'nonsense' })).status, 400);
  assert.equal((await call('PATCH', '/discord/bot', { timeZone: 'Mars/Olympus' })).status, 400);
  const saved = await call('PATCH', '/discord/bot', { token: 'aa.bb.cc', enabled: false, timeZone: 'Europe/Amsterdam' });
  assert.equal(saved.body.hasToken, true);
  assert.ok(!JSON.stringify([saved.body, (await call('GET', '/discord')).body]).includes('aa.bb.cc'));
  assert.equal((await call('PATCH', '/discord/bot', { enabled: false }, 'member-token')).status, 403);
  assert.deepEqual((await call('GET', '/settings', undefined, 'member-token')).body, { clanName: 'Quantum Org Server', personalTokensOnly: 'false', anonymousFleet: 'false', fleetIsAnonymous: false, shareActivity: 'true', shareBlueprints: 'true', shareShips: 'true', wipe: null });

  console.log('discord posts: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
