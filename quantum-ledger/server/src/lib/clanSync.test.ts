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
let wipe: object | undefined;
let sentBlueprints: any[] = [];
let requests = 0;
let uploads: string[] = []; // who sent which ships
let approved = true;
let version = {}; // the header that says it, which servers before 2.2 don't send
const org = http.createServer((req, res) => {
  requests++;
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', async () => {
    if (req.method === 'GET') { res.end(JSON.stringify({ wipe, anonymousFleet: 'false' })); return; }
    if (req.url === '/api/upload/blueprints') {
      if (status === 200) sentBlueprints.push(...JSON.parse(body).blueprints);
      res.writeHead(status, version).end('{"ok":true}');
      return;
    }
    const hook = onRequest;
    onRequest = null;
    await hook?.();
    const { username, ships, stop } = JSON.parse(body);
    if (status === 200) uploads.push(`${username}${stop ? ' stops' : ''}: ${ships.map((s: any) => s.name + (s.nickname ? ` "${s.nickname}"` : '')).join(', ')}`);
    if (ships.length) sentFields = Object.keys(ships[0]).sort();
    if (status === 200) received.push(ships.map((s: any) => s.name));
    res.writeHead(status, version).end(JSON.stringify({ ok: true, ...(username === 'me' && { approved }) }));
  });
});

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  const { queueHangarSync, flushUploads, orgWipe, settleOrgWipe, unsharedShips, startUploadRetry, stopUploadRetry, leaveAnonymousFleet } = await import('./clanSync');
  const { appVersion, VERSION_HEADER } = await import('./orgVersion');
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
  await flushUploads();
  await flushUploads();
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
  await flushUploads();
  assert.deepEqual(received, [[]]);

  // A list that a server of the same version calls invalid is dropped instead of being resent forever.
  status = 400;
  version = { [VERSION_HEADER]: appVersion };
  await queueHangarSync(game.id);
  assert.equal(await pending(), null);
  version = {};

  // ── A wipe on the org server ──
  // Everything is sent again by itself, without in-game ships from before the wipe, and
  // nothing says that they were left out.
  status = 200;
  received = [];
  const add = (name: string, origin: string | null, addedAt: string | null) =>
    db.run("INSERT INTO vehicles (name, type, game_id, origin, added_at) VALUES (?, 'cargo', ?, ?, ?)", [name, game.id, origin, addedAt]);
  await add('Pledged', 'pledge', null);
  await add('Not set', null, null);
  await add('Bought long ago', 'in_game', null);
  await add('Bought before', 'in_game', '2026-12-01 10:00:00');
  await add('Bought after', 'in_game', '2026-12-20 10:00:00');
  await db.run(`INSERT INTO blueprints (game_id, product_name, mission_guid, mission_trigger, discovered_at) VALUES
    (?, 'Coil', 'a', 'accept', '2026-12-01T10:00:00.000Z'), (?, 'Coil', 'b', 'accept', '2026-12-20T10:00:00.000Z')`, [game.id, game.id]);
  wipe = { id: 'w1', blueprintsBefore: '2026-12-18T00:00:00.000Z', shipsBefore: '2026-12-18T00:00:00.000Z' };
  const realNow = Date.now;
  Date.now = () => realNow() + 6 * 60_000; // the next check is due
  status = 503; // the server goes away in the middle
  await flushUploads();
  assert.equal(await orgWipe(), null);
  status = 200;
  await flushUploads();
  assert.deepEqual(received, [['Pledged', 'Bought after']]);
  assert.deepEqual(sentFields, ['name', 'nickname', 'scu_capacity', 'type']);
  assert.deepEqual(sentBlueprints, [{ product_name: 'Coil', mission_trigger: 'accept', discovered_at: '2026-12-20T10:00:00.000Z' }]);
  const { id: _, ...cutoffs } = wipe as any;
  assert.deepEqual(await orgWipe(), cutoffs);

  // Nothing is sent again while nothing changed.
  Date.now = () => realNow() + 20 * 60_000;
  await flushUploads();
  assert.equal(received.length, 1);

  // The player may keep their old ships in the app, but the org doesn't get them back.
  assert.equal(await unsharedShips(game.id), 1);
  await settleOrgWipe({ blueprints: true, ships: true });
  assert.equal(await orgWipe(), null);
  await queueHangarSync(game.id);
  assert.deepEqual(received[1], ['Pledged', 'Bought after']);
  // One without an origin returns once it is marked as pledged.
  await db.run("UPDATE vehicles SET origin = 'pledge' WHERE name = 'Not set'");
  assert.equal(await unsharedShips(game.id), 0);
  await queueHangarSync(game.id);
  assert.deepEqual(received.pop(), ['Pledged', 'Not set', 'Bought after']);

  // A later wipe of only blueprints repeats the time for ships. Those were dealt with, so the app doesn't ask again.
  wipe = { id: 'w1b', blueprintsBefore: '2026-12-19T00:00:00.000Z', shipsBefore: '2026-12-18T00:00:00.000Z' };
  await queueHangarSync(game.id);
  assert.equal(received[2].length, 3);
  assert.deepEqual(await orgWipe(), { blueprintsBefore: '2026-12-19T00:00:00.000Z', shipsBefore: null });
  // Dealing with one part leaves the other open.
  wipe = { id: 'w1c', blueprintsBefore: '2026-12-19T00:00:00.000Z', shipsBefore: '2026-12-19T00:00:00.000Z' };
  await queueHangarSync(game.id);
  assert.equal(received[3].length, 3);
  await settleOrgWipe({ blueprints: true, ships: false });
  assert.deepEqual(await orgWipe(), { blueprintsBefore: null, shipsBefore: '2026-12-19T00:00:00.000Z' });
  // Version 2.0 remembered the wipe by its id.
  await db.run("UPDATE settings SET value = 'w1c' WHERE key = 'clanWipeSettled'");
  assert.equal(await orgWipe(), null);
  received.splice(2);
  sentBlueprints.length = 1;

  // Undoing the org's wipe asks for everything once more.
  wipe = { id: 'w2', blueprintsBefore: null, shipsBefore: null };
  await queueHangarSync(game.id);
  assert.equal(received[2].length, 5);
  assert.equal(sentBlueprints.length, 2);

  // While the server refuses the app, each try waits longer than the one before, up to 15 minutes.
  status = 503;
  let minute = 30;
  Date.now = () => realNow() + minute * 60_000;
  await queueHangarSync(game.id);
  const realInterval = global.setInterval;
  let tick = () => {};
  global.setInterval = ((run: () => void) => { tick = run; return realInterval(() => {}, 1e9); }) as any;
  startUploadRetry();
  global.setInterval = realInterval;
  await flushUploads();
  const triedAt: number[] = [];
  for (let i = 1; i <= 60; i++) {
    minute++;
    const before = requests;
    tick();
    await new Promise(r => setTimeout(r, 15));
    if (requests > before) triedAt.push(i);
  }
  assert.deepEqual(triedAt, [4, 12, 27, 42, 57]); // three tries came before the first minute

  // A change of the player's own doesn't wait, and success brings back the normal pace.
  status = 200;
  received = [];
  await queueHangarSync(game.id);
  assert.equal(received.length, 1);
  assert.equal(await pending(), null);
  stopUploadRetry();
  Date.now = realNow;

  // ── Anonymous fleet ──
  await db.run('DELETE FROM vehicles');
  await db.run("INSERT INTO vehicles (name, nickname, type, game_id) VALUES ('Cutlass', 'My Baby', 'multi', ?)", [game.id]);
  const set = (key: string, value: string) => db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, value]);
  const code = async () => (await db.get("SELECT value FROM settings WHERE key = 'clanFleetCode'"))?.value;
  const sentBy = async (action: () => Promise<unknown>) => { uploads = []; await action(); await flushUploads(); return uploads; };
  const sync = () => queueHangarSync(game.id);

  // Without it, nothing changes, also while the member still waits for approval.
  approved = false;
  assert.deepEqual(await sentBy(sync), ['me: Cutlass "My Baby"']);
  assert.equal(await pending(), null);

  // With it, the ships are only sent once an officer has approved the member.
  await set('clanAnonymousFleet', 'true');
  assert.deepEqual(await sentBy(sync), ['me: ', 'me: ']);
  assert.ok(await pending());
  approved = true;
  await sentBy(sync);
  const firstCode = await code();
  assert.match(firstCode, /^anonymous#\d{12}#$/);
  assert.deepEqual(uploads, ['me: ', `${firstCode}: Cutlass`]);

  // The same code is sent again the next day, and not before.
  assert.deepEqual(await sentBy(async () => {}), []);
  Date.now = () => realNow() + 24 * 3_600_000;
  assert.deepEqual(await sentBy(async () => {}), ['me: ', `${firstCode}: Cutlass`]);
  Date.now = realNow;

  // Turning it off takes the code back before the handle returns, also after a failed try.
  await set('clanAnonymousFleet', 'false');
  status = 503;
  await sync();
  status = 200;
  assert.deepEqual(await sentBy(async () => {}), [`${firstCode} stops: `, 'me: Cutlass "My Baby"']);
  assert.equal(await code(), undefined);

  // A member who is removed, or who turns org sync off, takes their ships along.
  await set('clanAnonymousFleet', 'true');
  await sync();
  const secondCode = await code();
  assert.notEqual(secondCode, firstCode);
  approved = false;
  assert.deepEqual((await sentBy(sync)).slice(0, 2), ['me: ', `${secondCode} stops: `]);
  approved = true;
  await sync();
  const thirdCode = await code();
  uploads = [];
  await leaveAnonymousFleet({ forNewServer: false });
  await set('clanSyncEnabled', 'false');
  await flushUploads();
  assert.deepEqual(uploads, [`${thirdCode} stops: `]);
  assert.equal(await code(), undefined);

  console.log('clanSync hangar retry: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
