import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-missions-'));
process.env.DATA_DIR = dir; // read when ../db loads, so the imports below must stay dynamic

const HAUL = '3000996c-aaea-456a-919c-b5e69561e3e3';
const BOUNTY = '17c8e765-b229-4fe6-a68a-9f272ceb6588';
const at = (time: string) => `<2026-07-24T${time}.000Z> [Notice]`;
const marker = (time: string, guid: string, contract: string) =>
  `${at(time)} <CLocalMissionPhaseMarker::CreateMarker> Creating objective marker: missionId [${guid}], generator name [RedWind_Hauling], contract [${contract}], contractDefinitionId[83eb054a-155e-4742-bdc2-e92c78b909f6], objectiveId [pickup_0], markerEntityId [4401] [Team_MissionFeatures][Missions]`;
const notice = (time: string, text: string, guid = '00000000-0000-0000-0000-000000000000') =>
  `${at(time)} <SHUDEvent_OnNotification> Added notification "${text}: " [16] to queue. New queue size: 8, MissionId: [${guid}], ObjectiveId: [] [Team_CoreGameplayFeatures][Missions][Comms]`;
const end = (time: string, guid: string, type: string, reason = 'Mission Ended') =>
  `${at(time)} <EndMission> Ending mission for player. MissionId[${guid}] Player[Pilot] PlayerId[1] CompletionType[${type}] Reason[${reason}] [Team_MissionFeatures][Missions]`;

const header = (environment: string) => [
  `${at('00:00:00')} Log started on Fri Jul 24 00:00:00 2026`,
  `${at('00:00:00')} [Trace] Environment:   ${environment}`,
  `${at('00:00:01')}    [Cmdline* ] --envtag='${environment}'`,
];

async function main() {
  const { db, initDb } = await import('../db');
  const { importLogLines, startLogMonitor, stopLogMonitor, logStatus } = await import('./logMonitor');
  const importLive = (lines: string[]) => importLogLines(1, [...header('PUB'), ...lines]);
  const nothingSkipped = { environment: 'LIVE', skipped: { missions: 0, blueprints: 0 }, beforeWipe: 0, payoutsBeforeWipe: 0, payouts: { added: 0, held: 0 }, trades: { found: 0, added: 0 } };
  await initDb();
  const mission = (guid: string) => db.get('SELECT * FROM missions WHERE game_id = 1 AND guid = ?', [guid]);
  const count = async (table: string) => Number((await db.get(`SELECT COUNT(*) AS c FROM ${table}`)).c);

  const log = [
    marker('00:27:24', HAUL, 'RedWind_SmallGrade'),
    notice('00:28:24', 'Contract Accepted:  Small Haul | Rappel <EM4>[JS]*</EM4>', HAUL),
    notice('00:30:00', 'Contract Accepted: Verified Bounty: Harry Batey', BOUNTY), // no marker yet
    marker('00:30:01', BOUNTY, 'Bounty_Hard'),
    notice('00:40:00', "Received Blueprint: 5CA 'Akura'"), // not tied to a mission
    end('00:57:24', HAUL, 'Complete'),
    end('00:58:00', '65af15d8-7112-485d-9478-b8039f835015', 'Complete'), // never accepted
  ];
  assert.deepEqual(await importLive(log), { missions: 2, blueprints: 1, ...nothingSkipped });

  const haul = await mission(HAUL);
  assert.equal(haul.title, 'Small Haul | Rappel [JS]*');
  assert.equal(haul.debug_name, 'RedWind_SmallGrade');
  assert.equal(haul.status, 'complete');
  assert.equal(haul.accepted_at, '2026-07-24T00:28:24.000Z');
  assert.equal(haul.ended_at, '2026-07-24T00:57:24.000Z');

  const bounty = await mission(BOUNTY);
  assert.equal(bounty.title, 'Verified Bounty: Harry Batey');
  assert.equal(bounty.debug_name, 'Bounty_Hard');
  assert.equal(bounty.status, 'active');

  // The same log again changes nothing.
  const all = () => db.all('SELECT * FROM missions ORDER BY id');
  const before = await all();
  assert.deepEqual(await importLive(log), { missions: 0, blueprints: 0, ...nothingSkipped });
  assert.deepEqual(await all(), before);
  assert.equal(await count('blueprints'), 1);

  // Leaving the server, then rejoining: same mission, open again. Then it fails.
  const left = end('01:10:00', BOUNTY, 'Abandon', 'Player left');
  const rejoined = notice('01:20:00', 'Contract Accepted: Verified Bounty: Harry Batey', BOUNTY);
  await importLive([left]);
  assert.equal((await mission(BOUNTY)).status, 'cancelled');
  await importLive([rejoined]);
  assert.equal((await mission(BOUNTY)).status, 'active');
  assert.equal((await mission(BOUNTY)).ended_at, null);
  assert.equal((await mission(BOUNTY)).accepted_at, '2026-07-24T00:30:00.000Z');
  await importLive([left]); // an older log, read late
  assert.equal((await mission(BOUNTY)).status, 'active');
  await importLive([end('01:30:00', BOUNTY, 'Fail')]);
  assert.equal((await mission(BOUNTY)).status, 'failed');

  // Test versions are skipped, whatever the case or header line, and so are logs that don't say.
  const PTU_MISSION = '132109f5-d08d-4e2e-b856-fd6b1231975b';
  const elsewhere = [notice('03:00:00', 'Contract Accepted: On PTU', PTU_MISSION), notice('03:01:00', 'Received Blueprint: PTU Gun')];
  const skipped = { missions: 0, blueprints: 0, skipped: { missions: 1, blueprints: 1 }, beforeWipe: 0, payoutsBeforeWipe: 0, payouts: { added: 0, held: 0 }, trades: { found: 0, added: 0 } };
  assert.deepEqual(await importLogLines(1, [...header('PTU'), ...elsewhere]), { ...skipped, environment: 'PTU' });
  assert.deepEqual(await importLogLines(1, [header('eptu')[1], ...elsewhere]), { ...skipped, environment: 'EPTU' });
  assert.deepEqual(await importLogLines(1, [header('TECH-PREVIEW')[2], ...elsewhere]), { ...skipped, environment: 'TECH-PREVIEW' });
  assert.deepEqual(await importLogLines(1, elsewhere), { ...skipped, environment: null });

  // Blueprints from before a wipe stay gone; the mission history isn't affected.
  await db.run('DELETE FROM blueprints');
  await db.run("INSERT INTO settings (key, value) VALUES ('lastWipeAt', '2026-07-24T01:00:00.000Z')");
  assert.deepEqual(await importLive(log), { missions: 0, blueprints: 0, ...nothingSkipped, beforeWipe: 1 });
  assert.equal((await importLive([notice('01:00:00', 'Received Blueprint: After Wipe')])).blueprints, 1);
  await db.run("DELETE FROM settings WHERE key = 'lastWipeAt'");
  await db.run('DELETE FROM blueprints');
  // A wipe that left blueprints alone doesn't keep them out.
  const { undoWipe, wipe } = await import('./wipe');
  await wipe(1, '2026-07-24T12:00:00.000Z', { blueprints: false, items: true, ships: true });
  const partial = await importLive(log);
  assert.ok(partial.blueprints > 0);
  assert.equal(partial.beforeWipe, 0);
  await undoWipe(1, (await db.get('SELECT MAX(id) AS id FROM wipes')).id);
  await db.run('DELETE FROM blueprints');

  // The watcher reads the log at startup, then new lines as they arrive.
  const install = path.join(dir, 'StarCitizen');
  const live = path.join(install, 'LIVE');
  const write = (folder: string, lines: string[]) => fs.writeFileSync(path.join(folder, 'Game.log'), lines.join('\r\n') + '\r\n');
  const until = async (check: () => Promise<boolean> | boolean, what: string) => {
    const deadline = Date.now() + 10_000;
    while (!(await check())) {
      assert.ok(Date.now() < deadline, `timed out waiting for: ${what}`);
      await new Promise(r => setTimeout(r, 50));
    }
  };
  fs.mkdirSync(live, { recursive: true });
  write(live, [...header('PUB'), ...log]);
  await startLogMonitor(1, live);
  assert.equal(logStatus().environment, 'LIVE');
  assert.equal(await count('missions'), 2);
  assert.equal(await count('blueprints'), 1);
  const LIVE = 'c53c329c-3b84-4135-bf76-ede9e2be060d';
  fs.appendFileSync(path.join(live, 'Game.log'), notice('02:00:00', 'Contract Accepted:  Junior | Planetary Medium', LIVE) + '\r\n');
  await until(async () => (await mission(LIVE))?.title === 'Junior | Planetary Medium', 'a new mission');

  // The player starts PTU in the folder still called LIVE. The new log is longer, so size alone doesn't show it.
  write(live, [`<2026-07-25T00:00:00.000Z> Log started`, ...header('PTU').slice(1), ...elsewhere, ...Array(200).fill(`${at('03:02:00')} filler`)]);
  await until(() => logStatus().environment === 'PTU', 'PTU in the LIVE folder');
  assert.deepEqual(logStatus().skipped, { missions: 1, blueprints: 1 });

  // They rename the folder to PTU while the app runs, then back, and play LIVE again.
  const ptu = path.join(install, 'PTU');
  fs.renameSync(live, ptu);
  await until(() => logStatus().path === path.join(ptu, 'Game.log'), 'the renamed folder');
  assert.equal(logStatus().environment, 'PTU');
  fs.renameSync(ptu, live);
  write(live, [`<2026-07-26T00:00:00.000Z> Log started`, ...header('PUB').slice(1), notice('04:00:00', 'Received Blueprint: Back On Live')]);
  await until(async () => (await count('blueprints')) === 2, 'tracking on LIVE again');
  assert.equal(logStatus().environment, 'LIVE');
  assert.equal(await mission(PTU_MISSION), null);
  stopLogMonitor();

  console.log('missions: ok');
}

main()
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* the open database keeps it on Windows */ } });
