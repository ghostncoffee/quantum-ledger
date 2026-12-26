import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { ButtonStyle, Client, Events, MessageFlags } from 'discord.js';

// The messages with buttons, through the real discord.js, against a stand-in for Discord and for the org server.
async function main(): Promise<void> {
  const ship = (name: string, type: string, count = 1) => ({ name, type, scu_capacity: 0, count, owners: [{ username: 'secret_owner', count }] });
  let ships = [
    ...Array.from({ length: 32 }, (_, i) => ship(`Miner ${i + 1}`, 'mining')),
    ship('Cutlass_Black', 'multi', 3), ship('Odd', 'constructor'), ship('Idris', 'combat'),
  ];
  const blueprints = [
    { product_name: 'Helmet', category: 'armour', members: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] },
    { product_name: 'Cannon', category: 'ship_weapon', members: ['a'] },
  ];
  const org = http.createServer((req, res) => {
    const answers: Record<string, unknown> = {
      '/api/members/ships': ships,
      '/api/blueprints': blueprints,
      '/api/settings': { clanName: 'Test Org' },
      '/api/leaderboard/mining?period=month&limit=10': { unit: 'SCU', entries: [{ rank: 1, username: 'digger', value: 1200 }] },
      '/api/leaderboard/sessions?period=week&limit=10': { unit: 'count', entries: [] },
      '/api/goals': [],
      '/api/ops': [{ id: 'o', title: 'Raid', startsAt: '2026-12-27T20:00:00Z', signups: [], channelId: '5', messageId: '6' }],
    };
    const answer = answers[req.url!];
    res.writeHead(answer ? 200 : 500).end(JSON.stringify(answer ?? {}));
  });

  const sent: { method: string; url: string; body: any }[] = [];
  const discord = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    sent.push({ method: req.method!, url: req.url!, body: body && JSON.parse(body) });
    if (req.url!.includes('/callback')) { res.writeHead(204).end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ id: '900', channel_id: '20', author: bot, content: '', timestamp: new Date().toISOString() }));
  });
  const address = (server: http.Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const server of [org, discord]) await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));

  Object.assign(process.env, {
    DISCORD_BOT_TOKEN: 'x', DISCORD_GUILD_ID: '10', ORG_SERVER_ADMIN_TOKEN: 'admin', ORG_SERVER_URL: address(org),
  });
  const { handleInteraction } = await import('./interactions');
  const { registerCommands } = await import('./register');

  const bot = { id: '1', username: 'bot', discriminator: '0', avatar: null, bot: true };
  const user = (id: string) => ({ id, username: `user${id}`, discriminator: '0', avatar: null });
  const client = new Client({ intents: [], rest: { api: address(discord) } }) as any;
  client.rest.setToken('x');
  client.guilds._add({ id: '10', name: 'Org', channels: [{ id: '20', type: 0, name: 'general' }], roles: [], members: [], emojis: [], stickers: [] });

  let handled: Promise<void>;
  client.on(Events.InteractionCreate, (interaction: any) => { handled = handleInteraction(interaction); });
  let nextId = 100;
  const receive = async (data: object, { by = '42', guild = '10', permissions = '0' } = {}) => {
    sent.length = 0;
    client.actions.InteractionCreate.handle({
      id: String(nextId++), token: 'token', application_id: '1', version: 1, guild_id: guild, channel_id: '20', channel: { id: '20', type: 0 },
      member: { user: user(by), roles: [], permissions, joined_at: new Date().toISOString(), flags: 0 },
      entitlements: [], app_permissions: '0', locale: 'en-US', authorizing_integration_owners: {}, attachment_size_limit: 1, ...data,
    });
    await handled;
    return [...sent];
  };

  /** Checks what Discord would refuse. */
  const check = (body: any) => {
    assert.ok(body.embeds[0].description.length <= 4096);
    assert.ok(body.components.length <= 5);
    const buttons = body.components.flatMap((row: any) => {
      assert.ok(row.components.length >= 1 && row.components.length <= 5);
      return row.components;
    });
    const ids = buttons.map((b: any) => b.custom_id);
    assert.equal(new Set(ids).size, ids.length, 'every id is different');
    assert.ok(ids.every((id: string) => id.length <= 100));
    assert.ok(!JSON.stringify(body).includes('secret_owner'), 'no owners');
    return { body, embed: body.embeds[0], buttons, lines: body.embeds[0].description.split('\n') as string[] };
  };
  const command = async (name: string, options: object[] = [], as = {}) =>
    receive({ type: 2, data: { id: '7', name, type: 1, options } }, as);
  const messageFrom = (askedBy: string | null, flags = 0) => ({
    id: String(nextId++), channel_id: '20', author: bot, content: '', timestamp: new Date().toISOString(), flags, embeds: [], components: [],
    ...(askedBy && { interaction_metadata: { id: '3', type: 2, user: user(askedBy), authorizing_integration_owners: {} } }),
  });
  const DEFER_REPLY = 5;
  const DEFER_UPDATE = 6;
  const click = async (customId: string, message: object = messageFrom('42'), as = {}) => {
    const [ack, edit] = await receive({ type: 3, message, data: { custom_id: customId, component_type: 2 } }, as);
    return { ack: ack.body, ...check(edit.body) };
  };
  const labels = (buttons: any[]) => buttons.map(b => b.label);
  const labelled = (buttons: any[], label: string) => buttons.find(b => b.label === label);

  // ── Categories and pages ──
  const fleet = check((await command('fleet'))[1].body);
  assert.deepEqual(labels(fleet.buttons), ['All', 'Combat', 'Mining', 'Multi', 'Other', 'Previous', 'Next']);
  assert.equal(fleet.lines.length, 15);
  assert.equal(fleet.embed.footer.text, '37 ships, 35 models • Page 1 of 3');
  assert.equal(labelled(fleet.buttons, 'Previous').disabled, true);
  const second = await click(labelled(fleet.buttons, 'Next').custom_id);
  assert.equal(second.ack.type, DEFER_UPDATE);
  assert.match(second.embed.footer.text, /Page 2 of 3/);
  const mining = await click(labelled(second.buttons, 'Mining').custom_id);
  assert.equal(mining.embed.title, '🚀 Org Fleet — Mining');
  assert.equal(mining.embed.footer.text, '32 ships, 32 models • Page 1 of 3');
  assert.equal(labelled(mining.buttons, 'Mining').style, ButtonStyle.Primary);
  const last = await click(labelled((await click(labelled(mining.buttons, 'Next').custom_id)).buttons, 'Next').custom_id);
  assert.equal(last.lines.length, 2);
  assert.equal(labelled(last.buttons, 'Next').disabled, true);
  assert.match((await click('view:fleet:other:0:category')).lines[0], /Odd/); // a type we don't have
  assert.match((await click('view:fleet:multi:0:category')).lines[0], /\*\*3×\*\* Cutlass\\_Black/);

  const unlocked = check((await command('blueprint'))[1].body);
  assert.deepEqual(labels(unlocked.buttons), ['All', 'Armour', 'Ship weapon']);
  assert.match(unlocked.lines[0], /a, b, c, d, e and 2 more$/);
  assert.deepEqual((await click('view:blueprints:ship_weapon:0:category')).lines.length, 1);

  const board = await click('view:leaderboard:mining:month:board');
  assert.match(board.embed.description, /🥇 digger — 1,200 SCU/);
  assert.equal(labelled(board.buttons, 'Mining').style, ButtonStyle.Primary);
  assert.equal(labelled(board.buttons, 'Payout').custom_id, 'view:leaderboard:payout:month:board'); // keeps the period

  // ── Old messages ──
  // Nothing is remembered, so an id from before a restart is enough, even if the list has changed since.
  ships = ships.slice(0, 20);
  assert.match((await click('view:fleet:mining:9:next')).embed.footer.text, /Page 2 of 2/);
  assert.equal((await click('view:fleet:racing:0:category')).embed.description, 'Nothing in this category.');
  assert.match((await click('view:fleet:gone:x:category')).embed.title, /^🚀 Org Fleet$/);
  ships = [];
  const empty = await click('view:fleet:mining:1:next');
  assert.equal(empty.embed.description, 'No ships registered yet.');
  assert.ok(labelled(empty.buttons, 'All')); // so it works again once there are ships
  ships = [ship('Prospector', 'mining')];

  // ── Who sees it ──
  const others = await click('view:fleet:mining:0:category', messageFrom('42'), { by: '43' });
  assert.deepEqual([others.ack.type, others.ack.data.flags], [DEFER_REPLY, MessageFlags.Ephemeral]);
  const own = await click('view:fleet:mining:0:category', messageFrom(null, MessageFlags.Ephemeral), { by: '43' });
  assert.equal(own.ack.type, DEFER_UPDATE);
  const [elsewhere, ...more] = await receive(
    { type: 3, message: messageFrom('42'), data: { custom_id: 'view:fleet:all:0', component_type: 2 } }, { guild: '11' });
  assert.match(elsewhere.body.data.content, /org's own Discord server/);
  assert.equal(more.length, 0);

  // ── The panel ──
  const [refused, ...posted] = await command('panel');
  assert.match(refused.body.data.content, /Only officers/);
  assert.equal(posted.length, 0);
  const manageGuild = { permissions: String(1 << 5) };
  const [ack, post, reply] = await command('panel', [], manageGuild);
  assert.equal(ack.body.data.flags, MessageFlags.Ephemeral);
  assert.equal(post.url, '/v10/channels/20/messages');
  assert.match(reply.body.content, /^Posted/);
  const panel = check(post.body);
  assert.match(panel.embed.title, /Test Org/);
  assert.deepEqual(labels(panel.buttons), ['Fleet', 'Blueprints', 'Leaderboard', 'Operations', 'Goals']);
  for (const { custom_id } of panel.buttons) {
    const opened = await click(custom_id, messageFrom(null));
    assert.deepEqual([opened.ack.type, opened.ack.data.flags], [DEFER_REPLY, MessageFlags.Ephemeral], custom_id);
  }
  assert.match((await click('view:operations', messageFrom(null))).embed.description, /\[Raid\]\(https:\/\/discord.com\/channels\/10\/5\/6\)/);

  // Discord accepts at most 100 commands, with descriptions of at most 100 characters.
  client.application = { commands: { set: async (all: any[]) => assert.ok(all.some(c => c.name === 'panel')), fetch: async () => new Map() } };
  assert.equal(await registerCommands(client, '10'), null);

  await client.destroy();
  for (const server of [org, discord]) { server.close(); server.closeAllConnections(); }
  console.log('views: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
