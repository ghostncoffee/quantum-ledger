import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// Stand-in org server: records each hangar it accepts and answers with `status`.
let status = 200;
let received: string[][] = [];
let sentFields: string[] = [];
let onRequest: (() => Promise<void>) | null = null;
const org = http.createServer((req, res) => {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', async () => {
    const hook = onRequest;
    onRequest = null;
    await hook?.();
    const { ships } = JSON.parse(body);
    if (ships.length) sentFields = Object.keys(ships[0]).sort();
    if (status === 200) received.push(ships.map((s: any) => s.name));
    res.writeHead(status).end('{}');
  });
});

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  const { queueHangarSync, flushHangar } = await import('./clanSync');
  await initDb();
  await new Promise<void>(resolve => org.listen(0, '127.0.0.1', resolve));

  const game = await db.get("SELECT id FROM games WHERE name = 'Star Citizen'");
  const addShip = (name: string) =>
    db.run("INSERT INTO vehicles (name, type, game_id, origin) VALUES (?, 'cargo', ?, 'pledge')", [name, game.id]);
  const pending = () => db.get("SELECT value FROM settings WHERE key = 'clanHangarPending'");

  // Not configured: nothing is sent or left pending.
  await queueHangarSync(game.id);
  assert.equal(await pending(), null);

  const settings = {
    clanSyncEnabled: 'true', clanHandle: 'me', clanServerId: 'id', clanAuthToken: 'token',
    clanServerUrl: `http://127.0.0.1:${(org.address() as any).port}`,
  };
  for (const [key, value] of Object.entries(settings)) {
    await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, value]);
  }

  // A failed push stays pending, then sends the current list once and clears.
  status = 503;
  await addShip('A');
  await queueHangarSync(game.id);
  assert.ok(await pending());
  await addShip('B');
  status = 200;
  await flushHangar();
  await flushHangar();
  assert.deepEqual(received, [['A', 'B']]);
  assert.equal(await pending(), null);

  // A change that arrives mid-push is sent afterwards, not lost.
  received = [];
  let second: Promise<void> | null = null;
  onRequest = async () => {
    await addShip('C');
    second = queueHangarSync(game.id);
    while ((await pending())?.value === before) await new Promise(r => setTimeout(r, 5));
  };
  let before = '';
  const first = queueHangarSync(game.id);
  while (!before) { before = (await pending())?.value ?? ''; }
  await first;
  await second;
  assert.deepEqual(received, [['A', 'B'], ['A', 'B', 'C']]);
  assert.equal(await pending(), null);

  // Whether a ship was pledged is never sent.
  assert.deepEqual(sentFields, ['name', 'nickname', 'scu_capacity', 'type']);

  // Deleting the last ship while the server is down still empties the org's copy.
  received = [];
  status = 503;
  await db.run('DELETE FROM vehicles');
  await queueHangarSync(game.id);
  status = 200;
  await flushHangar();
  assert.deepEqual(received, [[]]);

  // An invalid list is dropped instead of being resent forever.
  status = 400;
  await queueHangarSync(game.id);
  assert.equal(await pending(), null);

  console.log('clanSync hangar retry: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
