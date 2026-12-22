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

async function main() {
  const { db, initDb } = await import('../db');
  const { importLogLines, startLogMonitor, stopLogMonitor } = await import('./logMonitor');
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
  assert.deepEqual(await importLogLines(1, log), { missions: 2, blueprints: 1 });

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
  assert.deepEqual(await importLogLines(1, log), { missions: 0, blueprints: 0 });
  assert.deepEqual(await all(), before);
  assert.equal(await count('blueprints'), 1);

  // Leaving the server, then rejoining: same mission, open again. Then it fails.
  const left = end('01:10:00', BOUNTY, 'Abandon', 'Player left');
  const rejoined = notice('01:20:00', 'Contract Accepted: Verified Bounty: Harry Batey', BOUNTY);
  await importLogLines(1, [left]);
  assert.equal((await mission(BOUNTY)).status, 'cancelled');
  await importLogLines(1, [rejoined]);
  assert.equal((await mission(BOUNTY)).status, 'active');
  assert.equal((await mission(BOUNTY)).ended_at, null);
  assert.equal((await mission(BOUNTY)).accepted_at, '2026-07-24T00:30:00.000Z');
  await importLogLines(1, [left]); // an older log, read late
  assert.equal((await mission(BOUNTY)).status, 'active');
  await importLogLines(1, [end('01:30:00', BOUNTY, 'Fail')]);
  assert.equal((await mission(BOUNTY)).status, 'failed');

  // The watcher reads the same log at startup, then new lines as they arrive.
  const logPath = path.join(dir, 'Game.log');
  fs.writeFileSync(logPath, log.join('\r\n') + '\r\n');
  await startLogMonitor(1, logPath);
  assert.equal(await count('missions'), 2);
  assert.equal(await count('blueprints'), 1);
  const LIVE = 'c53c329c-3b84-4135-bf76-ede9e2be060d';
  fs.appendFileSync(logPath, notice('02:00:00', 'Contract Accepted:  Junior | Planetary Medium', LIVE) + '\r\n');
  for (let i = 0; i < 50 && !(await mission(LIVE)); i++) await new Promise(r => setTimeout(r, 100));
  assert.equal((await mission(LIVE))?.title, 'Junior | Planetary Medium');
  stopLogMonitor();

  console.log('missions: ok');
}

main()
  .catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* the open database keeps it on Windows */ } });
