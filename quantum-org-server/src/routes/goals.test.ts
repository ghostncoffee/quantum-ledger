import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { DiscordAPIError } from 'discord.js';
import express from 'express';

async function main(): Promise<void> {
  Object.assign(process.env, {
    DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'org-goals-test-')),
    SERVER_ID: 'test', AUTH_TOKEN: 'shared-token', ADMIN_TOKEN: 'admin-token',
    DISCORD_BOT_TOKEN: 'unused', ORG_SERVER_ADMIN_TOKEN: 'admin-token', DISCORD_GUILD_ID: '1', DISCORD_OFFICER_ROLE_ID: '2',
  });
  const { db, initDb } = await import('../db');
  const { requireAuth } = await import('../middleware/auth');
  await initDb();
  await db.run("INSERT INTO members (id, username, status) VALUES ('1', 'ana', 'approved'), ('2', 'bo_b', 'approved'), ('3', 'new', 'pending')");

  let hasGoals = true;
  const app = express().use(express.json(), requireAuth);
  app.use('/api/upload', (await import('./upload')).default);
  app.use('/api/goals', (_req, res, next) => (hasGoals ? next() : res.status(404).end()), (await import('./goals')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ORG_SERVER_URL = url;

  const as = (token: string) => async (method: string, route: string, body?: object) => {
    const res = await fetch(`${url}/api${route}`, {
      method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };
  const member = as('shared-token');
  const officer = as('admin-token');
  const goals = async () => (await member('GET', '/goals')).body as any[];
  const goal = async (id: string) => (await goals()).find(g => g.id === id);
  const set = async (body: object) => (await officer('POST', '/goals', body)).body;
  const FIELDS: Record<string, [string, string]> = { mining: ['ore_lines', 'scu'], salvage: ['lines', 'quantity_scu'], refining: ['outputs', 'quantity'] };
  let second = 0; // apps send the time in milliseconds, so two uploads are never the same
  const log = async (username: string, type: string, lines: [string, unknown][], more: object = {}, at = Date.now() + ++second) => {
    const [list, field] = FIELDS[type];
    const body = {
      username, session_type: type, occurred_at: new Date(at).toISOString(),
      data: { [list]: lines.map(([material, scu]) => ({ material, [field]: scu })), ...more },
    };
    assert.ok((await member('POST', '/upload/session', body)).status < 300);
    return body;
  };

  // ── Only officers set them, and only sensible ones ──
  for (const [method, route] of [['POST', '/goals'], ['POST', '/goals/x/close'], ['PUT', '/goals/x/post'], ['GET', '/goals/posted'], ['GET', '/goals/materials']]) {
    assert.equal((await member(method, route, method === 'GET' ? undefined : {})).status, 403, route);
  }
  for (const wrong of [
    {}, { activity: 'hauling', amount: 5 }, { activity: 'mining', amount: 0 }, { activity: 'mining', amount: '5' },
    { activity: 'mining', amount: 5, endsAt: '2020-01-01T00:00:00.000Z' }, { activity: 'mining', amount: 5, endsAt: 'soon' },
  ]) {
    const { status, body } = await officer('POST', '/goals', wrong);
    assert.equal(status, 400);
    assert.match(body.error, / /);
  }
  await log('ana', 'refining', [['Gold', 1000]], {}, Date.now() - 60_000); // before there was a goal

  const gold = await set({ activity: 'refining', material: 'Gold', amount: 500, note: 'For the Idris' });
  const ore = await set({ activity: 'mining', amount: 1500 });
  const rmc = await set({ activity: 'salvage', material: 'RMC', amount: 10, endsAt: new Date(Date.now() + 3_600_000).toISOString() });
  assert.deepEqual([gold.title, ore.title, rmc.title], ['Refine 500 SCU of Gold', 'Mine 1,500 SCU of any ore', 'Salvage 10 SCU of RMC']);
  assert.deepEqual([gold.progress, gold.members], [0, []]);

  // ── What counts ──
  const sent = await log('ana', 'refining', [['Gold', 100.1], ['gold (Ore)', 0.2], ['Iron', 50], ['Gold', -5], ['Gold', 'x']]);
  await log('bo_b', 'refining', [['Raw Gold', 300]]);
  await log('new', 'refining', [['Gold', 400]]);
  await log('ana', 'mining', [['Gold', 7], ['Iron', 3]]); // ore isn't refined yet, so it only counts as mined
  await log('ana', 'salvage', [['Recycled Material Composite', 4]]);
  assert.deepEqual((await goal(gold.id)).members, [{ username: 'bo_b', amount: 300 }, { username: 'ana', amount: 100.3 }]);
  assert.deepEqual([(await goal(gold.id)).progress, (await goal(ore.id)).progress, (await goal(rmc.id)).progress], [400.3, 10, 4]);
  // An upload that is sent again because the answer got lost doesn't count twice, and nonsense doesn't break anything.
  assert.equal((await member('POST', '/upload/session', sent)).body.duplicate, true);
  for (const data of [{ outputs: 'x' }, { outputs: [null, 5, 'Gold'] }, { outputs: { a: { material: 'Gold', quantity: 5 } } }, {}]) {
    assert.equal((await member('POST', '/upload/session', { username: 'ana', session_type: 'refining', occurred_at: new Date().toISOString(), data })).status, 201);
  }
  assert.equal((await goal(gold.id)).progress, 400.3);

  // Checking the same bag in again replaces it, also when the material was wrong. Other members' bags have the same numbers.
  await log('ana', 'refining', [['Gold', 80]], { entry_id: 'refining:1:x' });
  await log('bo_b', 'refining', [['Gold', 10]], { entry_id: 'refining:1:x' });
  await log('ana', 'refining', [['Gold', 20]], { entry_id: 'refining:1:x' });
  assert.equal((await goal(gold.id)).progress, 430.3);
  await log('ana', 'refining', [['Iron', 20]], { entry_id: 'refining:1:x' });
  assert.equal((await goal(gold.id)).progress, 410.3);
  assert.equal((await goal(gold.id)).isReached, false);

  // Someone who is approved later brings what they logged. Hiding them takes it away again.
  await db.run("UPDATE members SET status = 'approved' WHERE id = '3'");
  assert.deepEqual([(await goal(gold.id)).progress, (await goal(gold.id)).isReached], [810.3, true]);
  await db.run("UPDATE members SET status = 'rejected' WHERE id = '3'");

  // What was logged in time counts, even if it is synced after the end.
  const ends = Date.now() + 1000;
  await db.run('UPDATE goals SET ends_at = ? WHERE id = ?', [new Date(ends).toISOString(), rmc.id]);
  await new Promise(resolve => setTimeout(resolve, 1100));
  assert.equal((await goal(rmc.id)).isOver, true);
  await log('ana', 'salvage', [['RMC', 100]]);
  await log('ana', 'salvage', [['RMC', 3]], {}, ends - 1);
  assert.equal((await goal(rmc.id)).progress, 7);

  // ── It outlives the sessions, but not a member's data ──
  const { cleanup } = await import('../jobs/cleanupOldData');
  await db.run("UPDATE uploaded_sessions SET uploaded_at = '2020-01-01 00:00:00'");
  await cleanup();
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM uploaded_sessions')).n, 0);
  assert.equal((await goal(gold.id)).progress, 410.3);
  const { deleteMember } = await import('../lib/deleteMember');
  await deleteMember('3');
  assert.equal((await db.get("SELECT COUNT(*) AS n FROM goal_contributions WHERE member_id = '3'")).n, 0);

  // ── Suggested names ──
  await log('ana', 'refining', [['gold', 1], ['Savrilium', 1]]);
  const { refining } = (await officer('GET', '/goals/materials')).body;
  assert.ok(refining.includes('Savrilium') && refining.includes('Gold') && !refining.includes('gold'));

  // ── In Discord ──
  const { execute, autocomplete } = await import('../bot/commands/goal');
  const { updateGoalPosts } = await import('../bot/goals');
  const messages = new Map<string, any>();
  const plainPost = (post: any) => ({ title: post.embeds[0].data.title, text: JSON.stringify(post.embeds[0]) });
  let edits = 0;
  let canPost = true;
  let nextId = 100;
  const gone = () => new DiscordAPIError({ code: 10008, message: 'Unknown Message' }, 10008, 404, 'PATCH', '', {});
  const channel = {
    isTextBased: () => true, isSendable: () => canPost,
    send: async (post: any) => {
      assert.deepEqual(post.allowedMentions, { parse: [] });
      const id = String(nextId++);
      messages.set(id, plainPost(post));
      return { id, channelId: '20' };
    },
    messages: {
      edit: async (id: string, post: any) => {
        if (!messages.has(id)) throw gone();
        edits++;
        messages.set(id, plainPost(post));
      },
      delete: async (id: string) => { if (!messages.delete(id)) throw gone(); },
    },
  };
  const client = { channels: { cache: new Map([['20', channel]]) } } as any;
  const use = async (subcommand: string, options: Record<string, unknown> = {}, roles = ['2']): Promise<any> => {
    let answer: any;
    const get = (name: string) => options[name] ?? null;
    await execute({
      guildId: '1', member: { roles }, memberPermissions: null, client, channel,
      options: { getSubcommand: () => subcommand, getString: get, getNumber: get },
      deferReply: async () => {}, reply: async (r: any) => { answer = r.content; }, editReply: async (r: any) => { answer = r; },
    } as any);
    return answer;
  };
  const suggest = async (name: string, value: string, activity: string | null = null) => {
    let choices: any[] = [];
    await autocomplete({ options: { getFocused: () => ({ name, value }), getString: () => activity }, respond: async (c: any[]) => { choices = c; } } as any);
    return choices.map(c => c.name);
  };

  for (const subcommand of ['create', 'post', 'close']) assert.match(await use(subcommand, {}, []), /Only officers/);
  assert.match(await use('create', { activity: 'mining', scu: 200, material: 'Iron', days: 2, note: 'Hulls_' }), /^Posted \*\*Mine 200 SCU of Iron\*\*/);
  const [id] = messages.keys();
  const iron = (await goals())[0];
  assert.equal(iron.messageId, id);
  assert.ok(Math.abs(Date.parse(iron.endsAt) - Date.now() - 2 * 86_400_000) < 10_000);
  await log('bo_b', 'mining', [['Iron (ore)', 50]]);
  await updateGoalPosts(client);
  assert.match(messages.get(id).text, /▰▰▰▱▱▱▱▱▱▱▱▱ \*\*50 \/ 200 SCU\*\* \(25%\)/);
  assert.ok(messages.get(id).text.includes('bo\\\\_b: 50 SCU'));
  edits = 0;
  await updateGoalPosts(client);
  assert.equal(edits, 0, 'only a change is sent to Discord');
  await log('ana', 'mining', [['Iron', 160]]);
  await updateGoalPosts(client);
  assert.equal(messages.get(id).title, '✅ Reached: Mine 200 SCU of Iron');

  // Posting it again moves it. Without the message, the goal goes on.
  assert.match(await use('post', { goal: iron.id }), /^Posted/);
  assert.equal(messages.has(id), false);
  assert.equal(messages.size, 1);
  messages.clear();
  await log('ana', 'mining', [['Iron', 1]]);
  await updateGoalPosts(client);
  assert.deepEqual([(await goal(iron.id)).messageId, (await goal(iron.id)).progress], [null, 211]);
  canPost = false;
  assert.match(await use('post', { goal: gold.id }), /couldn't post/);
  assert.match(await use('create', { activity: 'salvage', scu: 5 }), /is set, but I couldn't post/);
  canPost = true;

  const list = (await use('list', {}, [])).embeds[0].data.description;
  assert.match(list, /\*\*Refine 500 SCU of Gold\*\*\n▰+▱+ \*\*411\.3 \/ 500 SCU\*\* \(82%\)/);
  assert.match(list, /Iron\*\* ✅/);
  assert.deepEqual(await suggest('goal', 'gold'), ['Refine 500 SCU of Gold']);
  assert.deepEqual(await suggest('material', 'rm', 'salvage'), ['RMC']);

  // Closing one in the dashboard also reaches Discord.
  assert.match(await use('post', { goal: gold.id }), /^Posted/);
  assert.equal((await officer('POST', `/goals/${gold.id}/close`)).body.isClosed, true);
  assert.equal(await goal(gold.id), undefined);
  await updateGoalPosts(client);
  assert.equal([...messages.values()].at(-1).title, '🚫 Closed: Refine 500 SCU of Gold');
  await log('ana', 'refining', [['Gold', 50]]);
  assert.match(await use('close', { goal: ore.id }), /^Closed/);
  assert.match(await use('close', { goal: ore.id }), /can't find/);
  assert.equal((await officer('POST', '/goals/none/close')).status, 404);
  await db.run("UPDATE goals SET closed_at = '2020-01-01T00:00:00.000Z' WHERE id = ?", [gold.id]);
  await cleanup();
  assert.equal((await db.get('SELECT COUNT(*) AS n FROM goal_contributions WHERE goal_id = ?', [gold.id])).n, 0);

  // ── A bot that is newer than the server ──
  hasGoals = false;
  await updateGoalPosts(client);
  assert.match((await use('list')).embeds[0].data.description, /need version 2\.3/);
  for (const subcommand of ['create', 'post', 'close']) assert.match(await use(subcommand, { goal: 'x', activity: 'mining', scu: 5 }), /need version 2\.3/);
  assert.deepEqual(await suggest('goal', ''), []);

  console.log('goals: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
