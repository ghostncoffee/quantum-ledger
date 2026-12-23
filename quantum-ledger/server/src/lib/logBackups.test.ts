import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-backups-'));
process.env.DATA_DIR = dir; // read when ../db loads, so the imports below must stay dynamic

const HAUL = '3000996c-aaea-456a-919c-b5e69561e3e3';
const at = (day: string, time: string) => `<2026-07-${day}T${time}.000Z>`;
const header = (day: string, environment: string) => [`${at(day, '00:00:00')} Log started`, `${at(day, '00:00:01')} [Trace] Environment:   ${environment}`];
const notice = (day: string, time: string, text: string, guid = '00000000-0000-0000-0000-000000000000') =>
  `${at(day, time)} [Notice] <SHUDEvent_OnNotification> Added notification "${text}: " [16] to queue. New queue size: 8, MissionId: [${guid}], ObjectiveId: []`;
const haul = (day: string) => [
  `${at(day, '01:00:00')} [Notice] <CreateMarker> missionId [${HAUL}], generator name [RedWind], contract [SmallGrade], contractDefinitionId[83eb054a]`,
  notice(day, '01:01:00', 'Contract Accepted:  Small Haul', HAUL),
  `${at(day, '01:30:00')} [Notice] <EndMission> Ending mission for player. MissionId[${HAUL}] Player[Pilot] PlayerId[1] CompletionType[Complete] Reason[Mission Ended]`,
  notice(day, '01:30:02', 'Received Blueprint: From Haul'),
  notice(day, '01:30:03', 'Awarded 50,000 aUEC'),
];

async function main() {
  const { db, initDb } = await import('../db');
  const { importLogLines, logStatus, startLogMonitor, stopLogMonitor } = await import('./logMonitor');
  const { undoWipe, wipe } = await import('./wipe');
  const blueprintsRouter = (await import('../routes/blueprints')).default;
  await initDb();

  const install = path.join(dir, 'StarCitizen');
  const write = (file: string, lines: string[]) => {
    fs.mkdirSync(path.dirname(path.join(install, file)), { recursive: true });
    fs.writeFileSync(path.join(install, file), lines.join('\r\n')); // the last line has no line break
  };
  const names = async () => (await db.all('SELECT product_name FROM blueprints ORDER BY product_name')).map(r => r.product_name);
  const read = async () => (await db.all('SELECT name FROM read_logs ORDER BY name')).map(r => r.name);
  /** Starts the app, and waits until it has been through the old logs. */
  const start = async () => {
    await startLogMonitor(1, install);
    await new Promise(r => setTimeout(r, 50));
    const deadline = Date.now() + 10_000;
    while (logStatus().backups.left > 0) {
      assert.ok(Date.now() < deadline, 'timed out reading old logs');
      await new Promise(r => setTimeout(r, 20));
    }
    const added = logStatus().backups.blueprints;
    stopLogMonitor();
    return added;
  };

  write('LIVE/Game.log', [...header('20', 'PUB'), notice('20', '02:00:00', 'Received Blueprint: Current'), '']);
  write('LIVE/logbackups/Game Build(1).log', [...header('10', 'PUB'), ...haul('10'), notice('10', '02:00:00', 'Received Blueprint: Last Line')]);
  write('LIVE/logbackups/Game Build(2).log', [...header('11', 'PTU'), notice('11', '02:00:00', 'Received Blueprint: On PTU')]);
  write('LIVE/logbackups/Game Build(3).log', [`${at('12', '00:00:00')} Log started`, notice('12', '02:00:00', 'Received Blueprint: Unknown Version')]);
  write('LIVE/logbackups/notes.txt', [...header('10', 'PUB'), notice('10', '02:00:00', 'Received Blueprint: Not A Log')]);
  write('PTU/logbackups/Game Build(4).log', [...header('13', 'PUB'), notice('13', '02:00:00', 'Received Blueprint: Renamed Folder')]);

  // Only blueprints from LIVE, whatever the folder is called. No missions, and no income.
  assert.equal(await start(), 3);
  assert.deepEqual(await names(), ['Current', 'From Haul', 'Last Line', 'Renamed Folder']);
  const fromHaul = await db.get("SELECT * FROM blueprints WHERE product_name = 'From Haul'");
  assert.equal(fromHaul.mission_guid, HAUL);
  assert.equal(fromHaul.mission_trigger, 'complete');
  assert.equal(fromHaul.discovered_at, '2026-07-10T01:30:02.000Z');
  for (const table of ['missions', 'log_payouts', 'ledger_entries']) {
    assert.equal((await db.get(`SELECT COUNT(*) AS n FROM ${table}`)).n, 0, table);
  }
  // The log that doesn't say its version stays unread, so that a later version of the app can try.
  assert.deepEqual(await read(), ['Game Build(1).log', 'Game Build(2).log', 'Game Build(4).log']);

  // Importing the same log by hand adds its mission, but not the blueprint a second time.
  const picked = await importLogLines(1, [...header('10', 'PUB'), ...haul('10')]);
  assert.equal(picked.missions, 1);
  assert.equal(picked.blueprints, 0);

  // Each log is read once: the next start adds nothing.
  assert.equal(await start(), 0);

  // A removed blueprint stays removed once its log becomes an old one, until it's earned again.
  const app = express().use('/blueprints', blueprintsRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const { id } = await db.get("SELECT id FROM blueprints WHERE product_name = 'Current'");
  await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/blueprints/${id}`, { method: 'DELETE' });
  server.close();
  fs.renameSync(path.join(install, 'LIVE/Game.log'), path.join(install, 'LIVE/logbackups/Game Build(5).log'));
  write('LIVE/Game.log', [...header('21', 'PUB'), '']);
  assert.equal(await start(), 0);
  assert.ok(!(await names()).includes('Current'));
  const later = new Date(Date.now() + 60_000).toISOString();
  write('LIVE/logbackups/Game Build(6).log', [...header('22', 'PUB'), notice('22', '00:00:00', 'Received Blueprint: Current').replace(/^<.*?>/, `<${later}>`)]);
  assert.equal(await start(), 1);

  // The player can still bring a removed one back by importing the log themselves.
  await db.run("DELETE FROM blueprints WHERE product_name = 'Current'");
  assert.equal((await importLogLines(1, [...header('20', 'PUB'), notice('20', '02:00:00', 'Received Blueprint: Current')])).blueprints, 1);

  // ── Picking the version that brought the wipe ──
  const { playedVersions } = await import('./logMonitor');
  const versioned = path.join(dir, 'Versions');
  const branch = (day: string, version: string) => `${at(day, '00:00:02')} Branch: sc-alpha-${version}`;
  const build = (n: number, day: string, version: string, environment: string, blueprint: string) => {
    const file = path.join(versioned, `LIVE/logbackups/Game Build(${n}).log`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [...header(day, environment), branch(day, version), notice(day, '02:00:00', `Received Blueprint: ${blueprint}`)].join('\r\n'));
  };
  build(1, '01', '4.3.2', 'PUB', 'From 4.3.2');
  build(2, '03', '4.4.0', 'PTU', 'Test');
  build(3, '05', '4.4.0', 'PUB', 'First of 4.4.0');
  build(4, '06', '4.4.0', 'PUB', 'Second of 4.4.0');
  fs.writeFileSync(path.join(versioned, 'LIVE/Game.log'), [...header('08', 'PUB'), branch('08', '4.10.0'), ''].join('\r\n'));
  assert.deepEqual(await playedVersions(), []); // no log is being followed
  await db.run('DELETE FROM blueprints');
  await db.run('DELETE FROM read_logs');
  // On a new install there is nothing to clear yet, and the wipe still keeps the older version out.
  const played = { blueprints: true, items: false, ships: false };
  await wipe(1, '2026-07-05T00:00:00.000Z', played);
  await startLogMonitor(1, versioned);
  assert.deepEqual(await playedVersions(), [
    { version: '4.10.0', since: '2026-07-08T00:00:00.000Z' },
    { version: '4.4.0', since: '2026-07-05T00:00:00.000Z' },
    { version: '4.3.2', since: '2026-07-01T00:00:00.000Z' },
  ]);
  for (let i = 0; i < 100 && logStatus().backups.left > 0; i++) await new Promise(r => setTimeout(r, 20));
  stopLogMonitor();
  assert.deepEqual(await names(), ['First of 4.4.0', 'Second of 4.4.0']);
  await undoWipe(1, (await db.get('SELECT MAX(id) AS id FROM wipes')).id);
  await db.run('DELETE FROM blueprints');
  await db.run('DELETE FROM read_logs');
  await start();
  await db.run("DELETE FROM blueprints WHERE product_name = 'Current'");
  await importLogLines(1, [...header('20', 'PUB'), notice('20', '02:00:00', 'Received Blueprint: Current')]);

  // Old logs don't bring back what is from before a wipe. Undoing the wipe does.
  await wipe(1, '2026-07-15T00:00:00.000Z', { blueprints: true, items: false, ships: false });
  assert.deepEqual(await names(), ['Current']);
  write('PTU/logbackups/Game Build(7).log', [...header('14', 'PUB'), notice('14', '02:00:00', 'Received Blueprint: Before Wipe')]);
  assert.equal(await start(), 0);
  await undoWipe(1, (await db.get('SELECT MAX(id) AS id FROM wipes')).id);
  assert.equal(await start(), 1);
  assert.deepEqual(await names(), ['Before Wipe', 'Current', 'From Haul', 'Last Line', 'Renamed Folder']);

  console.log('logBackups: ok');
}

main()
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* the open database keeps it on Windows */ } });
