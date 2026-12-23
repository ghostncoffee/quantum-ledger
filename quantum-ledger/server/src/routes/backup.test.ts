import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createClient } from '@libsql/client';
import express from 'express';

async function main(): Promise<void> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger's-test-"));
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-files-'));
  process.env.DATA_DIR = dataDir;
  const { db, initDb } = await import('../db');
  await initDb();
  // Comes with resending missed uploads, which may not be in this version yet.
  await db.run('CREATE TABLE IF NOT EXISTS unsent_uploads (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, payload TEXT NOT NULL)');
  const { stopBackgroundWork } = await import('../lib/backgroundWork');

  const app = express().use(express.json()).use('/api/backup', (await import('./backup')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/backup`;
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const pick = async (bytes: Uint8Array): Promise<any> => {
    const res = await fetch(`${base}/picked`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: bytes });
    return { status: res.status, body: await res.json() };
  };
  const backUp = async () => Buffer.from(await (await fetch(`${base}/file`)).arrayBuffer());
  /** The backup, after changing it with these statements. */
  const changed = async (bytes: Buffer, ...sql: string[]) => {
    const file = path.join(scratch, `${Math.random()}.db`);
    fs.writeFileSync(file, bytes);
    const c = createClient({ url: `file:${file}` });
    await c.execute('PRAGMA foreign_keys = OFF');
    for (const s of sql) await c.execute(s);
    c.close();
    return fs.readFileSync(file);
  };
  const tables = (await db.all("SELECT name FROM sqlite_master WHERE type = 'table'")).map(t => t.name);
  const dump = async () => JSON.stringify(await Promise.all(tables.map(async t => [t, await db.all(`SELECT * FROM ${t} ORDER BY 1`)])));
  const setting = async (key: string) => (await db.get('SELECT value FROM settings WHERE key = ?', [key]))?.value;
  const set = (values: Record<string, string>) => Promise.all(Object.entries(values).map(([k, v]) =>
    db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [k, v])));
  const copies = () => fs.readdirSync(dataDir).filter(f => f.startsWith('backup-before-restore'));

  await db.run("INSERT INTO vehicles (game_id, name, type) VALUES (1, 'Prospector', 'mining')");
  await db.run("INSERT INTO runs (game_id, vehicle_id, type, title) VALUES (1, 1, 'mining', 'First'), (1, 1, 'mining', 'Deleted')");
  await db.run('DELETE FROM runs WHERE id = 2');
  await db.run("INSERT INTO expenses (run_id, category, amount) VALUES (1, 'fuel', 5)");
  await db.run("INSERT INTO blueprints (game_id, product_name) VALUES (1, 'Laser')");
  await set({
    clanSyncEnabled: 'true', clanHandle: 'Me', clanServerUrl: 'http://127.0.0.1:1', clanServerId: 'org-a', clanAuthToken: 'SECRET-TOKEN',
    telemetryEnabled: 'false', telemetryPassphrase: 'SECRET-PHRASE', logPath: scratch, updateCheckEnabled: 'false',
  });
  const original = await dump();

  // ── The file ──
  const backup = await backUp();
  assert.equal(await dump(), original, 'backing up changes nothing');
  assert.equal(backup.includes('SECRET-'), false, 'no secret is left in the file, not even in deleted space');
  assert.equal(backup.includes('Prospector'), true);

  // ── Refusals, none of which change anything ──
  const refused = async (bytes: Uint8Array, reason: RegExp) => {
    const res = await pick(bytes);
    assert.equal(res.status, 400);
    assert.match(res.body.error, reason);
  };
  await refused(Buffer.alloc(0), /isn't a Quantum Ledger backup/);
  await refused(Buffer.from('{"ships": []}'), /isn't a Quantum Ledger backup/);
  const otherApp = await changed(Buffer.alloc(0), 'CREATE TABLE notes (v TEXT)');
  await refused(otherApp, /isn't a Quantum Ledger backup/);
  await refused(await changed(backup, 'CREATE TRIGGER t AFTER INSERT ON runs BEGIN DELETE FROM runs; END'), /isn't a Quantum Ledger backup/);
  await refused(backup.subarray(0, backup.length / 2), /damaged/);
  await refused(Buffer.concat([backup.subarray(0, 4096), Buffer.alloc(backup.length - 4096, 7)]), /damaged/);
  await refused(await changed(backup, 'PRAGMA user_version = 99'), /newer version/);
  await refused(await changed(backup, 'ALTER TABLE runs ADD COLUMN from_the_future TEXT'), /newer version/);
  await refused(await changed(backup, 'CREATE TABLE from_the_future (v TEXT)'), /newer version/);
  assert.equal((await send('POST', '/restore', { id: 'x' })).status, 409);
  assert.equal((await send('POST', '/restore', {})).status, 409);
  assert.equal((await send('POST', '/undo')).status, 409);
  assert.equal(await dump(), original);

  // ── A restore on the same computer ──
  await db.run('DELETE FROM expenses');
  await db.run('DELETE FROM runs');
  await db.run("INSERT INTO runs (game_id, type, title) VALUES (1, 'trading', 'Later')");
  await set({ clanAuthToken: 'NEW-TOKEN', clanServerUrl: 'http://127.0.0.1:2', updateCheckEnabled: 'true' });
  const later = await dump();
  const picked = await pick(backup);
  assert.equal(picked.status, 200);
  assert.deepEqual({ ...picked.body.backup, madeAt: null }, { madeAt: null, runs: 1, ledgerEntries: 0, ships: 1, blueprints: 1 });
  assert.ok(Date.now() - Date.parse(picked.body.backup.madeAt) < 60_000);
  assert.equal(picked.body.current.madeAt, null);
  assert.equal(await dump(), later, 'picking a file changes nothing');

  assert.equal((await send('POST', '/restore', { id: picked.body.id })).status, 200);
  assert.deepEqual((await db.all('SELECT id, title FROM runs')).map(r => [r.id, r.title]), [[1, 'First']]);
  assert.equal((await db.get('SELECT amount FROM expenses')).amount, 5);
  assert.equal(await setting('clanAuthToken'), 'NEW-TOKEN', 'the token here stays');
  assert.equal(await setting('clanServerUrl'), 'http://127.0.0.1:2', 'together with the server it is for');
  assert.equal(await setting('clanSyncEnabled'), 'true');
  assert.equal(await setting('updateCheckEnabled'), 'false', 'other settings come from the backup');
  assert.equal(await setting('backupMadeAt'), undefined);
  assert.equal((await db.get('PRAGMA foreign_keys')).foreign_keys, 1);
  assert.equal((await db.run("INSERT INTO runs (game_id, type) VALUES (1, 'mining')")).lastInsertRowid, 3, 'ids are not used again');
  assert.equal((await send('POST', '/restore', { id: picked.body.id })).status, 409, 'a picked file is used once');
  assert.equal(copies().length, 1);

  // ── Undo ──
  assert.ok((await send('GET', '')).body.lastRestore);
  assert.equal((await send('POST', '/undo')).status, 200);
  await db.run("DELETE FROM settings WHERE key = 'clanHangarPending'"); // the ships are sent to the org again
  assert.equal(await dump(), later);
  assert.equal(copies().length, 0);
  assert.equal((await send('GET', '')).body.lastRestore, null);

  // ── What still has to go to the org ──
  // The file has an upload that was sent since, and an old fleet code. Neither may come back.
  const unsent = async () => (await db.all('SELECT payload FROM unsent_uploads ORDER BY id')).map(r => r.payload);
  await db.run("INSERT INTO unsent_uploads (kind, payload) VALUES ('session', '{}')");
  await set({ clanAnonymousFleet: 'true', clanFleetCode: 'anonymous#000000000002#' });
  const withUnsent = await pick(await changed(backup,
    "INSERT INTO unsent_uploads (kind, payload) VALUES ('session', '[]')",
    "INSERT INTO settings VALUES ('clanFleetCode', 'anonymous#000000000001#')"));
  assert.equal((await send('POST', '/restore', { id: withUnsent.body.id })).status, 200);
  assert.deepEqual(await unsent(), ['{}']);
  assert.equal(await setting('clanFleetCode'), 'anonymous#000000000002#');
  assert.equal(await setting('clanAnonymousFleet'), 'true');
  await db.run('DELETE FROM unsent_uploads'); // it arrives
  await db.run("DELETE FROM sqlite_sequence WHERE name = 'unsent_uploads'");
  assert.equal((await send('POST', '/undo')).status, 200);
  assert.deepEqual(await unsent(), [], 'going back does not send it again');
  await db.run("DELETE FROM settings WHERE key IN ('clanHangarPending', 'clanAnonymousFleet', 'clanFleetCode', 'clanFleetCodeSent')");
  assert.equal(await dump(), later);

  // ── A failure halfway leaves everything as it was ──
  const { restoreBackup } = await import('../lib/dataBackup');
  const unprepared = path.join(scratch, 'unprepared.db');
  fs.writeFileSync(unprepared, await changed(backup, 'DROP TABLE wipes'));
  await assert.rejects(restoreBackup(unprepared));
  assert.equal(await dump(), later);
  assert.equal(copies().length, 0);

  // ── A new computer, with a backup that has links to deleted records ──
  await db.run('DELETE FROM settings');
  const orphan = await pick(await changed(backup, "INSERT INTO expenses (run_id, category, amount) VALUES (77, 'fuel', 1)"));
  assert.equal((await send('POST', '/restore', { id: orphan.body.id })).status, 200);
  assert.equal(await setting('clanServerUrl'), 'http://127.0.0.1:1');
  assert.equal(await setting('clanSyncEnabled'), 'false', 'off until the token is entered');
  assert.equal(await setting('clanAuthToken'), undefined);

  // ── A copy the app made by itself, whose token must not come along ──
  await db.run('DELETE FROM settings');
  const own = await pick(await changed(backup, "INSERT INTO settings VALUES ('clanAuthToken', 'OTHER-TOKEN')", "DELETE FROM settings WHERE key = 'backupMadeAt'", 'PRAGMA user_version = 0'));
  assert.equal(own.body.backup.madeAt, null);
  assert.equal((await send('POST', '/restore', { id: own.body.id })).status, 200);
  assert.equal(await setting('clanAuthToken'), undefined);

  // ── Nothing stays behind ──
  const { makeFolder, removeLeftovers } = await import('../lib/dataBackup');
  const temporary = () => fs.readdirSync(dataDir).filter(f => f.includes('temp') || f.endsWith('.tmp')).length;
  await pick(backup);
  assert.equal(temporary(), 1);
  await send('DELETE', '/picked');
  assert.equal(temporary(), 0);
  makeFolder(); // as if the app was closed halfway
  const kept = copies();
  removeLeftovers();
  assert.equal(temporary(), 0);
  assert.deepEqual(copies(), kept, 'the copies to go back to stay');

  stopBackgroundWork();
  server.close();
  console.log('backup and restore: ok');
  process.exit(0);
}

main().catch(err => { console.error(err); process.exit(1); });
