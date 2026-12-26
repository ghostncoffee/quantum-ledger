#!/usr/bin/env node
// Runs released versions of the app and the org server against this one, in both directions, and checks
// that nothing gets lost and that nobody is told something that isn't true. Members and org leaders
// update at different times, and a released version can't be changed any more.
//
// Every full release from 2.0.0 on is tested, so a new one joins in as soon as it has a tag.
//
// Usage: node scripts/version-test.mjs      (after npm ci in quantum-ledger/server and quantum-org-server)

import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'version-test-'));
const run = promisify(execFile);
const windows = process.platform === 'win32';
const THIS = 'this version';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const released = execFileSync('git', ['tag', '--list', 'v*'], { cwd: root, encoding: 'utf8' }).split('\n')
  .filter(tag => /^v\d+\.\d+\.\d+$/.test(tag) && Number(tag.slice(1).split('.')[0]) >= 2)
  .map(tag => tag.slice(1));
/** Whether a version has what came in `minimum`. */
const has = (version, minimum) => version === THIS || version.localeCompare(minimum, undefined, { numeric: true }) >= 0;

/** Where a version's code is, with its packages installed. */
const folders = { [THIS]: root };
async function prepare(version) {
  const dir = path.join(work, version);
  fs.mkdirSync(dir);
  const tar = path.join(work, `${version}.tar`);
  await run('git', ['archive', '-o', tar, `v${version}`, 'quantum-ledger/server', 'quantum-org-server'], { cwd: root });
  await run('tar', ['-xf', tar, '-C', dir]);
  await Promise.all(['quantum-ledger/server', 'quantum-org-server'].map(part =>
    run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: path.join(dir, part), shell: windows })));
  folders[version] = dir;
}

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer().once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});

const running = new Set();
process.on('exit', () => {
  for (const child of running) child.kill('SIGKILL');
  try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* Windows can still have a file open */ }
});

async function start(version, part, env) {
  const cwd = path.join(folders[version], part);
  let log = '';
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], { cwd, env: { ...process.env, ...env } });
  running.add(child);
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const stopped = new Promise(resolve => child.once('exit', () => { running.delete(child); resolve(); }));
  const url = `http://127.0.0.1:${env.PORT}`;
  await until(`${part} ${version} starts`, async () => (await fetch(`${url}/api/health`)).ok, () => log);
  return { url, log: () => log, stop: () => { child.kill('SIGKILL'); return stopped; } };
}

/** Waits until `check` returns something true, and returns that. */
async function until(what, check, details = () => '', seconds = 20) {
  let last;
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(100)) {
    try { last = await check(); if (last) return last; } catch (err) { last = err; }
  }
  throw new Error(`Didn't happen: ${what}. Last: ${last}\n${details()}`);
}

const caller = (url, headers) => async (method, route, body) => {
  const res = await fetch(url + route, {
    method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const ok = async answer => {
  const { status, body } = await answer;
  assert.ok(status < 300, `HTTP ${status}: ${JSON.stringify(body)}`);
  return body;
};


/** The lines the game logs when it gives you a blueprint. */
const blueprintLog = name => [
  "<2026-12-01T10:00:00.000Z> [Trace] Environment: PUB",
  `<2026-12-01T10:00:00.000Z> [Notice] <SHUDEvent_OnNotification> Added notification "Received Blueprint: ${name}: " [12]`,
];

/** One app and one server, from joining the org to leaving it. */
async function check(appVersion, serverVersion) {
  const [appHas, serverHas] = [appVersion, serverVersion].map(version => minimum => has(version, minimum));
  const newFolder = () => fs.mkdtempSync(path.join(work, 'data-'));

  const serverEnv = {
    DATA_DIR: newFolder(), PORT: String(await freePort()), SERVER_PORT: '', ADMIN_TOKEN: 'admin', AUTH_TOKEN: 'shared', SERVER_ID: 'org',
  };
  serverEnv.SERVER_PORT = serverEnv.PORT;
  let server = await start(serverVersion, 'quantum-org-server', serverEnv);
  const app = await start(appVersion, 'quantum-ledger/server', { DATA_DIR: newFolder(), PORT: String(await freePort()) });
  const officer = caller(server.url, { Authorization: 'Bearer admin' });
  const player = caller(app.url, { 'X-Quantum-Ledger': '1' });

  // What the org sees.
  const ships = async () => (await ok(officer('GET', '/api/members/ships'))).map(s => s.name).sort();
  const owners = async () => [...new Set((await ok(officer('GET', '/api/members/ships'))).flatMap(s => s.owners.map(o => o.username)))];
  const blueprints = async () => (await ok(officer('GET', '/api/blueprints'))).map(b => b.product_name).sort();
  const sessions = async type => (await ok(officer('GET', '/api/members/ana'))).sessionCounts.find(s => s.session_type === type)?.count ?? 0;
  const members = async () => (await ok(officer('GET', '/api/members?status=all'))).map(m => m.username).sort();
  const seen = (what, read, expected) => until(`${what} is ${JSON.stringify(expected)}`,
    async () => { const now = await read(); try { assert.deepEqual(now, expected); return true; } catch { throw new Error(JSON.stringify(now)); } },
    () => [app, server].map(program => program.log().split('\n').slice(-15).join('\n')).join('\n---\n'));

  // What the player does.
  const gameId = (await ok(player('GET', '/api/games'))).find(g => g.name === 'Star Citizen').id;
  const { id: runId } = await ok(player('POST', '/api/runs', { gameId, type: 'mining' }));
  const addShip = (name, origin = 'pledge') => ok(player('POST', '/api/vehicles', { name, type: 'other', gameId, origin }));
  const findBlueprint = name => ok(player('POST', '/api/missions/import-log', { gameId, lines: blueprintLog(name) }));
  const mine = async (run = runId) => {
    const { id } = await ok(player('POST', '/api/mining/bags', { runId: run, label: 'Bag' }));
    await ok(player('POST', `/api/mining/bags/${id}/lines`, { runId: run, material: 'Gold', scu: 5 }));
    await ok(player('POST', `/api/mining/bags/${id}/commit`, { location: 'ARC-L1' }));
  };

  // ── Joining ──
  await ok(officer('POST', '/api/upload/hangar', { username: 'ana', ships: [] }));
  const { id } = (await ok(officer('GET', '/api/members?status=all')))[0];
  await ok(officer('PATCH', `/api/members/${id}/status`, { status: 'approved' }));
  const { token } = await ok(officer('POST', `/api/members/${id}/token`));
  const connect = (more = {}) => player('PUT', '/api/settings', {
    clanSyncEnabled: true, clanHandle: 'ana', clanServerUrl: server.url, clanServerId: 'org', clanAuthToken: token, clanAnonymousFleet: false, ...more,
  });
  await ok(connect());
  assert.deepEqual((await ok(player('GET', '/api/clan/members'))).map(m => m.username), ['ana']);

  // ── Every kind of upload, and what it adds to an org goal ──
  const setGoal = (activity, amount) => ok(officer('POST', '/api/goals', { activity, material: 'Gold', amount }));
  if (serverHas('2.3.0')) for (const [activity, amount] of [['mining', 100], ['refining', 4]]) await setGoal(activity, amount);
  await mine();
  const { id: haulId } = await ok(player('POST', '/api/salvage/hauls', { runId, label: 'Haul' }));
  await ok(player('POST', `/api/salvage/hauls/${haulId}/commit`, { location: 'ARC-L1' }));
  const { id: refineryId } = await ok(player('POST', '/api/mining/refining/sessions', {
    station: 'ARC-L1', gameId, lines: [{ inputQuantity: 5, outputMaterial: 'Gold', expectedOutputQty: 4 }],
  }));
  await ok(player('PUT', `/api/mining/refining/sessions/${refineryId}`, { status: 'done' }));
  await ok(player('POST', '/api/hauling', { runId, agreedPayout: 1000, legs: [{ cargoType: 'Gold' }] }));
  const [job] = await ok(player('GET', `/api/hauling/run/${runId}`));
  await ok(player('PUT', `/api/hauling/legs/${job.legs[0].id}`, { status: 'delivered' }));
  const { id: contractId } = await ok(player('POST', '/api/contracts', { gameId, runId, title: 'Bounty', type: 'bounty', agreedPayout: 500 }));
  await ok(player('POST', `/api/contracts/${contractId}/complete`, {}));
  for (const type of ['mining', 'salvage', 'refining', 'hauling', 'contract']) await seen(`${type} sessions`, () => sessions(type), 1);
  if (serverHas('2.3.0')) {
    await seen('goals', async () => (await ok(officer('GET', '/api/goals'))).map(g => `${g.activity} ${g.progress}`).sort(), ['mining 5', 'refining 4']);
  }
  await addShip('Vulture', 'in_game');
  await addShip('Cutlass Black');
  await seen('ships', ships, ['Cutlass Black', 'Vulture']);
  await findBlueprint('Coil');
  await seen('blueprints', blueprints, ['Coil']);
  assert.equal((await ok(player('GET', '/api/clan/blueprints')))[0].members[0], 'ana');

  // ── What the server misses while it is off is sent later ──
  await server.stop();
  await mine();
  await findBlueprint('Laser');
  await addShip('Titan');
  await wait(300);
  server = await start(serverVersion, 'quantum-org-server', serverEnv);
  await mine();
  await addShip('Aurora MR');
  await seen('ships', ships, ['Aurora MR', 'Cutlass Black', 'Titan', 'Vulture']);
  // Version 2.0 of the app only kept ships. That can't be changed any more.
  let mined = appHas('2.1.0') ? 3 : 2;
  await seen('mining sessions', () => sessions('mining'), mined);
  await seen('blueprints', blueprints, appHas('2.1.0') ? ['Coil', 'Laser'] : ['Coil']);

  // ── A run that the player doesn't share, until they do ──
  if (appHas('2.3.0')) {
    const { id: ownRun } = await ok(player('POST', '/api/runs', { gameId, type: 'mining', orgSync: false }));
    await mine(ownRun);
    await wait(500);
    assert.equal(await sessions('mining'), mined, 'a run that is not shared stays in the app');
    await ok(player('PUT', `/api/runs/${ownRun}`, { orgSync: true }));
    await seen('mining sessions once the run is shared', () => sessions('mining'), ++mined);
  }

  // ── A game wipe on the server, and undoing it ──
  await ok(officer('POST', '/api/wipe', { blueprints: true, ships: true }));
  await addShip('Nomad');
  await seen('ships after the wipe', ships, ['Aurora MR', 'Cutlass Black', 'Nomad', 'Titan']);
  await seen('blueprints after the wipe', blueprints, []);
  await ok(officer('POST', '/api/wipe/undo'));
  await addShip('Mule');
  const everything = ['Aurora MR', 'Cutlass Black', 'Mule', 'Nomad', 'Titan', 'Vulture'];
  await seen('ships after undoing the wipe', ships, everything);
  await seen('blueprints after undoing the wipe', blueprints, ['Coil', 'Laser']);

  // ── Hiding who owns which ship ──
  if (serverHas('2.1.0')) { // for the whole org, which works for every app
    await ok(officer('PATCH', '/api/settings', { anonymousFleet: true }));
    await addShip('Prospector', 'in_game');
    everything.push('Prospector');
    everything.sort();
    await seen('ships of a hidden fleet', ships, everything);
    assert.deepEqual(await owners(), []);
    await ok(officer('PATCH', '/api/settings', { anonymousFleet: false }));
    await seen('owners', owners, ['ana']);
  }
  if (appHas('2.1.0')) { // by the player
    const answer = await connect({ clanAnonymousFleet: true });
    if (serverHas('2.1.0')) {
      await ok(answer);
      await seen('owners', owners, []);
      await seen('hidden ships', ships, everything);
      await ok(connect());
      await seen('owners', owners, ['ana']);
    } else {
      assert.match(answer.body.error, /needs version 2\.1/);
    }
    await seen('ships', ships, everything);
    assert.deepEqual(await members(), ['ana'], 'a code never becomes a member');
  }

  // ── An org that doesn't collect something, whether or not the app knows that this exists ──
  if (serverHas('2.3.0')) {
    await ok(officer('PATCH', '/api/settings', { shareActivity: false, shareBlueprints: false, shareShips: false }));
    const nothing = async () => [await sessions('mining'), await blueprints(), await ships()];
    assert.deepEqual(await nothing(), [0, [], []]);
    await mine();
    await findBlueprint('Rifle');
    await addShip('Hornet');
    await wait(500);
    assert.deepEqual(await nothing(), [0, [], []], 'nothing of it is stored');
    await ok(officer('PATCH', '/api/settings', { shareActivity: true, shareBlueprints: true, shareShips: true }));
    await addShip('Idris');
    everything.push('Hornet', 'Idris');
    everything.sort();
    await seen('ships once they are collected again', ships, everything);
    await seen('blueprints once they are collected again', blueprints, ['Coil', 'Laser', 'Rifle']);
    await mine();
    await seen('mining sessions once they are collected again', () => sessions('mining'), 1);
  }

  // ── What came in 2.2: each side knows the other's version, the Org page, and leaving ──
  if (serverHas('2.2.0') && !appHas('2.2.0')) {
    const { app_version, app_is_old } = (await ok(officer('GET', '/api/members')))[0];
    assert.deepEqual([app_version, app_is_old], ['2.1 or older', true]);
  }
  if (appHas('2.2.0')) {
    const notice = await ok(player('GET', '/api/clan/version-notice'));
    const page = await player('GET', '/api/clan/org');
    const left = await player('POST', '/api/clan/leave');
    if (serverHas('2.2.0')) {
      assert.ok(!notice?.blocked);
      assert.deepEqual((await ok(page)).ships.map(s => s.name).sort(), everything);
      await ok(left);
      assert.deepEqual(await members(), []);
    } else {
      assert.equal(notice.blocked, false);
      assert.match(notice.text, new RegExp(`still on version ${serverVersion.replace(/\.\d+$/, '').replace('.', '\\.')} .*the Org page and leaving`));
      assert.match(page.body.error, /needs version 2\.2/);
      assert.match(left.body.error, /needs version 2\.2.*Nothing was deleted/);
      assert.deepEqual(await members(), ['ana']);
      assert.equal((await ok(player('GET', '/api/settings'))).clanSyncEnabled, 'true', 'still connected');
      // Once the server is updated, the app finds out by itself, and so does the server.
      await server.stop();
      server = await start(THIS, 'quantum-org-server', serverEnv);
      await mine();
      await seen('mining sessions after the update', () => sessions('mining'), mined + 1);
      assert.deepEqual([await ships(), await blueprints()], [everything, ['Coil', 'Laser']]);
      assert.equal((await ok(officer('GET', '/api/members')))[0].app_is_old, false);
      assert.equal((await ok(player('GET', '/api/clan/version-notice'))), null);
      await ok(player('GET', '/api/clan/org'));
    }
  }
  await Promise.all([server.stop(), app.stop()]);
}

assert.ok(released.length, 'No released versions found. Get their tags first, with: git fetch --tags');
await Promise.all(released.map(prepare));
const pairs = [[THIS, THIS], ...released.flatMap(version => [[THIS, version], [version, THIS]])];
let failed = false;
const queue = [...pairs];
await Promise.all([1, 2, 3].map(async () => { // each pair is two programs
  for (let pair = queue.shift(); pair; pair = queue.shift()) {
    const name = `app ${pair[0]} with server ${pair[1]}`;
    try {
      await check(...pair);
      console.log(`OK: ${name}`);
    } catch (err) {
      failed = true;
      console.error(`FAILED: ${name}\n${err.stack}`);
    }
  }
}));
process.exit(failed ? 1 : 0);
