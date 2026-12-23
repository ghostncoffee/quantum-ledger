import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { MessageFlags } from 'discord.js';

// /servername and /token, against a stand-in org server.
async function main(): Promise<void> {
  let serverUrl: string | null = null;
  let linked = true;
  let connectionStatus = 200;
  let tokensMade = 0;
  const org = http.createServer((req, res) => {
    const answer = (status: number, body: object) => res.writeHead(status).end(JSON.stringify(body));
    if (req.url === '/api/connection') return answer(connectionStatus, { serverUrl });
    if (req.url === '/api/health') return answer(200, { ok: true, serverId: 'the-id' });
    if (req.url === '/api/discord/members/42') return linked ? answer(200, { id: 'm1', username: 'Some_Body' }) : answer(404, {});
    if (req.url === '/api/members/m1/token') { tokensMade++; return answer(200, { token: 'secret-token', replaced: false }); }
    return answer(500, {});
  });
  await new Promise<void>(resolve => org.listen(0, '127.0.0.1', resolve));
  Object.assign(process.env, {
    DISCORD_BOT_TOKEN: 'x', DISCORD_GUILD_ID: 'home', ORG_SERVER_ADMIN_TOKEN: 'admin',
    ORG_SERVER_URL: `http://127.0.0.1:${(org.address() as AddressInfo).port}`,
  });
  const servername = await import('./servername');
  const token = await import('./token');

  const use = async (command: { execute: (i: any) => Promise<void> }, guildId = 'home'): Promise<string> => {
    let text = '';
    const onlyToThem = (options: any) => assert.equal(options.flags, MessageFlags.Ephemeral);
    await command.execute({
      guildId, user: { id: '42' },
      reply: async (options: any) => { onlyToThem(options); text = options.content; },
      deferReply: async (options: any) => onlyToThem(options),
      editReply: async (content: string) => { text = content; },
    });
    assert.ok(text.length <= 2000, 'fits in a Discord message');
    return text;
  };

  // No address yet: /servername says who can fix that, and /token still works.
  assert.match(await use(servername), /Ask an officer/);
  assert.match(await use(token), /```\nYour handle: Some_Body\nServer ID: the-id\nAuth token: secret-token\n```/);

  serverUrl = `https://203.0.113.7:3100#${'ab'.repeat(32)}`;
  const reply = await use(servername);
  assert.ok(reply.includes(`Server URL: ${serverUrl}\nServer ID: the-id\n`));
  assert.ok(!reply.includes('secret-token'));
  assert.ok((await use(token)).includes(`Your handle: Some_Body\nServer URL: ${serverUrl}\nServer ID: the-id\nAuth token: secret-token\n`));

  // In someone else's Discord server, or without a link, there is nothing to see.
  assert.ok(!(await use(servername, 'elsewhere')).includes('203.0.113.7'));
  const before = tokensMade;
  linked = false;
  assert.match(await use(token), /\/link/);
  // If the details can't be read, the member keeps the token they have.
  linked = true;
  connectionStatus = 500;
  await assert.rejects(use(token));
  assert.equal(tokensMade, before);

  org.close();
  org.closeAllConnections();
  console.log('setup commands: ok');
}

void main();
