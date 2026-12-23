import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  await initDb();
  const { updateOwnCrewEntry } = await import('../lib/ownCrewEntry');

  const app = express().use(express.json());
  app.use('/api/settings', (await import('./settings')).default);
  app.use('/api/crew', (await import('./crew')).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const setName = (inGameName: string) => send('PUT', '/settings', { inGameName });
  /** Everyone on the Crew page, as "name/handle", with a star for the user. */
  const crew = async () => (await send('GET', '/crew?gameId=1')).body
    .map((c: any) => `${c.name}/${c.game_handle ?? ''}${c.is_player ? '*' : ''}`);
  const startOver = async (...members: object[]) => {
    await db.run('DELETE FROM crew_members');
    await db.run('DELETE FROM settings');
    for (const m of members) await send('POST', '/crew', { gameId: 1, ...m });
  };

  // A new user. Saving and restarting add nothing more.
  assert.deepEqual((await setName('  Pilot ')).body, { success: true, inGameName: 'Pilot' });
  assert.deepEqual(await crew(), ['Pilot/Pilot*']);
  await setName('Pilot');
  await updateOwnCrewEntry();
  assert.deepEqual(await crew(), ['Pilot/Pilot*']);

  // Another name changes the same entry, so its runs stay with it.
  const { id } = await db.get('SELECT id FROM crew_members');
  await db.run("INSERT INTO runs (game_id, type) VALUES (1, 'mining')");
  await db.run('INSERT INTO run_crew (run_id, crew_member_id) VALUES (1, ?)', [id]);
  await setName('Ace');
  assert.deepEqual(await crew(), ['Ace/Ace*']);
  assert.equal((await send('GET', `/crew/${id}/history`)).body.runCrew.length, 1);
  await db.run('DELETE FROM run_crew');

  // Removing the name keeps the entry.
  await setName('');
  assert.deepEqual(await crew(), ['Ace/Ace*']);
  await setName('Pilot');
  assert.deepEqual(await crew(), ['Pilot/Pilot*']);

  // A deleted entry stays away, until the name is entered again.
  await db.run('DELETE FROM crew_members');
  await updateOwnCrewEntry();
  await send('PUT', '/settings', { clanSyncEnabled: false, clanHandle: 'Pilot' });
  assert.deepEqual(await crew(), []);
  await setName('');
  await setName('Pilot');
  assert.deepEqual(await crew(), ['Pilot/Pilot*']);

  // Someone who added themselves keeps their entry, by name or by handle.
  await startOver({ name: 'pilot' }, { name: 'Friend' });
  await setName('Pilot');
  assert.deepEqual(await crew(), ['Friend/', 'pilot/Pilot*']);
  await startOver({ name: 'Dana', gameHandle: '@Pilot' });
  await setName('Pilot');
  assert.deepEqual(await crew(), ['Dana/Pilot*']);
  await setName('Ace');
  assert.deepEqual(await crew(), ['Dana/Ace*'], 'their own name for themselves stays');

  // So does someone who marked an entry with a different name as themselves.
  await startOver({ name: 'Dana' });
  await db.run('UPDATE crew_members SET is_player = 1');
  await setName('Pilot');
  assert.deepEqual(await crew(), ['Dana/Pilot*']);

  // A name that is already someone else's in the list changes neither.
  await startOver({ name: 'Dana' }, { name: 'Pilot', gameHandle: 'Pilot' });
  await db.run("UPDATE crew_members SET is_player = 1 WHERE name = 'Dana'");
  await setName('Pilot');
  assert.deepEqual(await crew(), ['Dana/*', 'Pilot/Pilot']);

  // Updating from a version that only had the name for org sync.
  await startOver();
  await db.run("INSERT INTO settings (key, value) VALUES ('clanHandle', 'Pilot')");
  await updateOwnCrewEntry();
  assert.deepEqual(await crew(), ['Pilot/Pilot*']);

  // The Org sync form sets the same name.
  await send('PUT', '/settings', { clanSyncEnabled: false, clanHandle: 'Ace' });
  assert.deepEqual(await crew(), ['Ace/Ace*']);

  // Org sync can't do without a name.
  await db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('clanSyncEnabled', 'true')");
  assert.equal((await setName(' ')).status, 400);
  assert.equal((await send('GET', '/settings')).body.clanHandle, 'Ace');

  server.close();
  console.log('ownCrewEntry: ok');
}

main().catch(err => { console.error(err); process.exit(1); });
