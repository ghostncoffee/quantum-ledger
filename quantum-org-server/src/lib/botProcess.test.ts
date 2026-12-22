import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-bot-test-'));
  process.env.SERVER_ID = 'test';
  process.env.AUTH_TOKEN = 'member-token';
  process.env.ADMIN_TOKEN = 'admin-token';
  const { BotProcess } = await import('./botProcess');

  // Stands in for the bot: each token is the code it runs.
  const pids: number[] = [];
  const bot = new BotProcess(({ token }) => {
    const child = spawn(process.execPath, ['-e', token!], { stdio: 'ignore' });
    pids.push(child.pid!);
    return child;
  }, 100);
  const isAlive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const run = (token: string | null, enabled = true) =>
    bot.apply({ enabled, token, guildId: null, officerRoleId: null, timeZone: 'UTC' });
  const forever = 'setInterval(() => {}, 1000)';

  // Off, or without a token, nothing runs.
  await run(null);
  await run(forever, false);
  assert.equal(pids.length, 0);
  assert.equal(bot.state, 'stopped');

  // Changing something replaces the running bot, so there are never two.
  await run(forever);
  await run(forever);
  assert.equal(bot.state, 'running');
  assert.deepEqual(pids.map(isAlive), [false, true]);

  // Turning it off stops it, and it stays off.
  await run(forever, false);
  await sleep(300);
  assert.deepEqual(pids.map(isAlive), [false, false]);
  assert.equal(pids.length, 2);

  // A crash doesn't reach this process, and the bot is started again.
  await run('throw new Error("crash")');
  for (let i = 0; i < 100 && pids.length < 4; i++) await sleep(50);
  assert.ok(pids.length >= 4);
  assert.notEqual(bot.state, 'stopped');

  // A rejected token isn't tried again, since that can't help.
  await run('process.exit(78)');
  const starts = pids.length;
  await sleep(800);
  assert.equal(bot.state, 'bad_token');
  assert.equal(pids.length, starts);

  // A new token gets it going again.
  await run(forever);
  assert.equal(bot.state, 'running');
  await run(null);

  console.log('bot process: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
