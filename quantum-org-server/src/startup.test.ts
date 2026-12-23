import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';

// Runs the real server from a copy of the app folder, so a developer's own .env isn't used.
const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'org-startup-test-'));

function freePort(): Promise<number> {
  return new Promise(resolve => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** Starts a server in a brand new app folder, like a replaced container, and stops it again. */
async function startOnce(name: string, env: Record<string, string>, envFile = '') {
  const app = path.join(tmp, name);
  for (const part of ['src', 'public', 'package.json']) fs.cpSync(path.join(root, part), path.join(app, part), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(app, 'node_modules'), 'junction');
  fs.writeFileSync(path.join(app, '.env'), envFile);

  const port = await freePort();
  const { SERVER_ID, AUTH_TOKEN, ADMIN_TOKEN, DATA_DIR, ...inherited } = process.env;
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(app, 'src/index.ts')], {
    cwd: app,
    env: { ...inherited, SERVER_PORT: String(port), ...env },
  });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  const exited = new Promise(resolve => child.once('exit', resolve));

  const base = `http://127.0.0.1:${port}`;
  try {
    for (let tries = 0; ; tries++) {
      try {
        const health: any = await (await fetch(`${base}/api/health`)).json();
        const page = await fetch(`${base}/`);
        const isAdmin = async (token: string | null) => {
          const res = await fetch(`${base}/api/session`, { headers: { Authorization: `Bearer ${token}` } });
          return ((await res.json()) as any).isAdmin === true;
        };
        const generatedToken = output.match(/Generated AUTH_TOKEN: (\w+)/)?.[1] ?? null;
        const adminToken = output.match(/Generated ADMIN_TOKEN: (\w+)/)?.[1] ?? null;
        const answerTo = async (token: string) => {
          const res = await fetch(`${base}/api/members`, { headers: { Authorization: `Bearer ${token}` } });
          return { status: res.status, error: ((await res.json()) as any).error as string | undefined };
        };
        // A new server knows the shared token, but only accepts personal ones.
        const accepts = async (token: string) => (await answerTo(token)).error !== 'Invalid auth token';
        return {
          serverId: health.serverId as string,
          generatedToken,
          adminToken,
          tokensAreAdmin: [await isAdmin(generatedToken), await isAdmin(adminToken)],
          csp: page.headers.get('content-security-policy') ?? '',
          acceptsConfigured: await accepts('configured'),
          acceptsFirst: first ? await accepts(first) : null,
          sharedToken: await answerTo(first || generatedToken!),
        };
      } catch (err) {
        if (tries >= 100 || child.exitCode !== null) throw new Error(`Server didn't start: ${err}\n${output}`);
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
  } finally {
    child.kill();
    await exited;
  }
}

let first = '';

async function main(): Promise<void> {
  const DATA_DIR = path.join(tmp, 'data');

  const original = await startOnce('first', { DATA_DIR });
  assert.ok(original.generatedToken);
  first = original.generatedToken;

  // The admin token is a separate one, and only it is an admin.
  assert.notEqual(original.adminToken, original.generatedToken);
  assert.deepEqual(original.tokensAreAdmin, [false, true]);

  // A new server starts with personal tokens only.
  assert.equal(original.sharedToken.status, 401);
  assert.match(original.sharedToken.error!, /only accepts personal tokens/);

  // Over plain http, this directive makes browsers request the script over https and fail.
  assert.match(original.csp, /script-src 'self'/);
  assert.doesNotMatch(original.csp, /upgrade-insecure-requests/);

  // Each gets a copy of the data folder, since two servers can't share one database.
  const copyData = (name: string) => {
    const copy = path.join(tmp, `data-${name}`);
    fs.cpSync(DATA_DIR, copy, { recursive: true });
    return copy;
  };
  // An org from before that was the default has a database without the setting.
  const existing = copyData('existing');
  const client = createClient({ url: `file:${path.join(existing, 'clan-data-server.db')}` });
  await client.execute("DELETE FROM server_settings WHERE key = 'personalTokensOnly'");
  client.close();
  const [updated, replaced, blank, configured, fromFile] = await Promise.all([
    startOnce('updated', { DATA_DIR: existing }),
    startOnce('replaced', { DATA_DIR: copyData('replaced') }),
    // Docker passes "AUTH_TOKEN=" from a copied .env.example as a blank variable.
    startOnce('blank', { DATA_DIR: copyData('blank'), SERVER_ID: '', AUTH_TOKEN: '' }),
    // Values the user sets themselves still win, including ones older versions wrote to .env.
    startOnce('configured', { DATA_DIR: copyData('configured'), SERVER_ID: 'mine', AUTH_TOKEN: 'configured' }),
    startOnce('from-file', { DATA_DIR: copyData('from-file'), SERVER_ID: '', AUTH_TOKEN: '' }, 'SERVER_ID=mine\nAUTH_TOKEN=configured\n'),
  ]);
  assert.equal(updated.sharedToken.status, 200); // updating must not cut anyone off
  for (const server of [replaced, blank]) {
    assert.equal(server.sharedToken.status, 401);
    assert.equal(server.generatedToken, null);
    assert.equal(server.serverId, original.serverId);
    assert.equal(server.acceptsFirst, true);
  }
  for (const server of [configured, fromFile]) {
    assert.equal(server.serverId, 'mine');
    assert.equal(server.acceptsConfigured, true);
    assert.equal(server.acceptsFirst, false);
  }

  console.log('startup: ok');
}

main()
  .finally(() => fs.rmSync(tmp, { recursive: true, force: true }))
  .then(() => process.exit(0), err => { console.error(err); process.exit(1); });
