import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// Stand-in org server of any version. How this app does with the real ones is tested by scripts/version-test.mjs.
let version: string | null = null; // servers before 2.2 don't say it
let settings: Record<string, unknown> = {};
let refuses: Record<string, number> = {}; // the status for what this server doesn't accept
let signInPage = false; // something else answers at this address
let log: string[] = [];
const appVersions = new Set<unknown>();
const org = http.createServer((req, res) => {
  let body = '';
  req.on('data', chunk => { body += chunk; });
  req.on('end', () => {
    appVersions.add(req.headers['x-quantum-version']);
    if (signInPage) { res.writeHead(200, { 'Content-Type': 'text/html' }).end('<h1>Sign in</h1>'); return; }
    const what = req.url!.replace('/api/', '').replace('upload/', '').replace(/\?.*/, '');
    const headers = version ? { 'X-Quantum-Version': version } : undefined;
    if (what === 'settings') { res.writeHead(200, headers).end(JSON.stringify(settings)); return; }
    const sent = body ? JSON.parse(body) : {};
    log.push([what, sent.session_type, sent.ships && `${sent.username.replace(/\d{12}/, 'code')}: ${sent.ships.map((s: any) => s.name)}`,
      sent.blueprints?.map((b: any) => b.product_name)].filter(Boolean).join(' '));
    res.writeHead(refuses[sent.session_type ?? what] ?? 200, headers).end(JSON.stringify({ ok: true, approved: true }));
  });
});

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  const { syncSession, syncBlueprintsBatch, queueHangarSync, flushUploads, leaveAnonymousFleet, orgVersionNotice, fetchClanMembers } = await import('./clanSync');
  const { appVersion, isServerBefore, serverVersion } = await import('./orgVersion');
  const { fetchOrgPage } = await import('./orgPage');
  await initDb();
  await new Promise<void>(resolve => org.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(org.address() as AddressInfo).port}`;

  const set = (values: Record<string, string>) => db.batch(Object.entries(values).map(([key, value]) => (
    { sql: 'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', args: [key, value] })));
  const saved = async (key: string) => (await db.get('SELECT value FROM settings WHERE key = ?', [key]))?.value;
  const waiting = async () => Number((await db.get('SELECT COUNT(*) AS n FROM unsent_uploads')).n);
  const session = (session_type: string) => ({ session_type, occurred_at: '2026-12-20T10:00:00.000Z', data: {} });
  const blueprint = (product_name: string) => ({ product_name, mission_trigger: null, discovered_at: null });
  const realNow = Date.now;
  let minutes = 0;
  /** Lets the next look at the server's settings, every five minutes, come round. */
  const later = async () => { log = []; minutes += 6; Date.now = () => realNow() + minutes * 60_000; await flushUploads(); return log; };
  const server = (next: { version: string | null; settings?: object; refuses?: Record<string, number> }) => {
    version = next.version;
    settings = { wipe: null, anonymousFleet: 'false', ...next.settings };
    refuses = next.refuses ?? {};
  };
  const [major, minor] = appVersion.split('.').map(Number);
  const newer = `${major}.${minor + 1}.0`;
  const game = await db.get("SELECT id FROM games WHERE name = 'Star Citizen'");
  await db.run("INSERT INTO vehicles (name, type, game_id, origin) VALUES ('Cutlass', 'multi', ?, 'pledge')", [game.id]);
  await set({ clanSyncEnabled: 'true', clanHandle: 'me', clanServerUrl: url, clanServerId: 'id', clanAuthToken: 'token' });

  // ── Each side learns the other's version from what they send anyway ──
  server({ version: null });
  assert.equal(await orgVersionNotice(), null, 'nothing is said before the server has answered');
  await flushUploads();
  assert.equal(serverVersion(url), '2.1.0');
  server({ version: null, settings: { anonymousFleet: undefined } });
  await later();
  assert.equal(serverVersion(url), '2.0.0');
  assert.match((await orgVersionNotice())!.text, /hiding who owns which ship, the Org page and leaving your org from the app don't work\. Everything else does\./);
  server({ version: appVersion });
  await syncSession(session('mining'));
  assert.equal(serverVersion(url), appVersion);
  assert.equal(await orgVersionNotice(), null);
  assert.deepEqual([...appVersions], [appVersion], 'every request says it');
  assert.equal(serverVersion('http://another'), null);
  // A development build has the number of the release before it. The header shows that it is newer.
  server({ version: '2.1.1' });
  await later();
  assert.equal(isServerBefore(url, '2.2'), false);
  server({ version: '<script>' });
  await later();
  assert.notEqual(serverVersion(url), '<script>');

  // ── What a server of another version refuses is kept until one of them is updated ──
  for (const old of [null, newer]) {
    server({ version: old, refuses: { racing: 400, blueprints: old ? 422 : 400, hangar: 400 } });
    await later();
    await syncSession(session('racing'));
    await syncSession(session('mining'));
    await syncBlueprintsBatch([blueprint('Coil')]);
    await queueHangarSync(game.id);
    assert.equal(await waiting(), 2, 'the refused ones wait, and nothing waits behind them');
    assert.deepEqual(await later(), [], 'they are not sent over and over');
    const notice = (await orgVersionNotice())!;
    assert.equal(notice.blocked, true);
    assert.match(notice.text, /didn't accept 3 things/);
    assert.equal(notice.update, old ? 'app' : 'server');

    // After the update everything arrives.
    server({ version: old ? `${major}.${minor + 1}.1` : appVersion });
    const sent = [...await later(), ...await later()];
    assert.deepEqual([...new Set(sent)].sort(), ['blueprints Coil', 'hangar me: Cutlass', 'session racing']);
    assert.equal(await waiting(), 0);
    assert.equal(await saved('clanHangarPending'), undefined);
    assert.ok(!(await orgVersionNotice())?.blocked);
  }

  // A page from something else at this address isn't a confirmation, also when it says 200.
  server({ version: appVersion });
  signInPage = true;
  await syncSession(session('salvage'));
  await queueHangarSync(game.id);
  assert.equal(await waiting(), 1);
  assert.ok(await saved('clanHangarPending'));
  await assert.rejects(fetchClanMembers());
  signInPage = false;
  assert.deepEqual(await later(), ['session salvage', 'hangar me: Cutlass']);

  // Neither is a refusal by something in between, such as a proxy with a lower size limit.
  server({ version: null, refuses: { mining: 413 } });
  await syncSession(session('mining'));
  assert.equal(await waiting(), 1);
  await db.run('DELETE FROM unsent_uploads');

  // ── A wipe ──
  const wipe = { id: 'w1', blueprintsBefore: '2026-12-01T00:00:00.000Z', shipsBefore: '2026-12-01T00:00:00.000Z' };
  await db.run("INSERT INTO vehicles (name, type, game_id, origin) VALUES ('Bought', 'multi', ?, 'in_game')", [game.id]);
  await db.run("INSERT INTO blueprints (game_id, product_name, discovered_at) VALUES (?, 'Laser', '2026-12-20T10:00:00.000Z')", [game.id]);
  // Blueprints that the server refuses don't keep the ships from being sent, and aren't forgotten.
  server({ version: newer, settings: { wipe: { ...wipe, something: 'new' } }, refuses: { blueprints: 400 } });
  assert.deepEqual(await later(), ['blueprints Laser', 'hangar me: Cutlass']);
  assert.equal(await waiting(), 1);
  // A server that doesn't tell about wipes hasn't undone one, so what the wipe took isn't sent back.
  server({ version: newer, settings: { wipe: undefined }, refuses: { blueprints: 400 } });
  assert.deepEqual(await later(), []);
  await queueHangarSync(game.id);
  assert.deepEqual(log, ['hangar me: Cutlass']);
  await db.run('DELETE FROM unsent_uploads');

  // ── Hidden ship owners, and a server that goes back to 2.0 ──
  // That version would take the code for a name, or show the ships under this member's own.
  server({ version: null, settings: { wipe } });
  await set({ clanAnonymousFleet: 'true' });
  await later();
  assert.deepEqual(log, ['hangar me: ', 'hangar anonymous#code#: Cutlass']);
  const code = await saved('clanFleetCode');
  server({ version: null, settings: { wipe, anonymousFleet: undefined } });
  log = [];
  await queueHangarSync(game.id);
  minutes += 6;
  await queueHangarSync(game.id);
  assert.ok(log.length && log.every(l => l === 'hangar me: '), log.join());
  assert.match((await orgVersionNotice())!.text, /Your ships aren't shared either/);
  log = [];
  await leaveAnonymousFleet({ forNewServer: false });
  await flushUploads();
  assert.ok(!log.join().includes('anonymous'), 'the code is not taken back from a server that never had it');
  assert.equal(await saved('clanFleetCode'), code);
  server({ version: appVersion, settings: { wipe } });
  assert.deepEqual((await later()).concat(await later()).slice(-1), ['hangar anonymous#code#: Cutlass']);

  // ── A server that is newer than this app and changed the Org page ──
  server({ version: newer, refuses: { org: 404 } });
  await assert.rejects(fetchOrgPage(), /newer than this app.*Update the app/);
  server({ version: newer });
  await assert.rejects(fetchOrgPage(), /newer than this app.*Update the app/);
  server({ version: null, refuses: { org: 404 } });
  await later();
  await assert.rejects(fetchOrgPage(), /too old for this.*version 2\.2/);

  console.log('org version: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
