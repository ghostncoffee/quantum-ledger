import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import * as grpc from '@grpc/grpc-js';
import { FrameType, STREAM_PATH } from '../lib/telemetrySchema';

const FLIGHT = 2, MINING = 7, SALVAGE = 11;

async function main(): Promise<void> {
  // A stand-in for the game, with a player whose seat the test controls
  let mode = MINING;
  let ship = 'MISC Prospector';
  let sequence = 0;
  const frame = () => Buffer.from(FrameType.encode(FrameType.fromObject({
    header: { sequence: ++sequence },
    game: { state: 'GAME_STATE_IN_GAME', game_mode: 'SC_Default' },
    vehicle: { state: { name: ship, class_name: 'X' } },
    actor: { state: {
      uec_balance: 5000, player_name: 'Pilot', operator_mode: mode,
      location: { hierarchy: [{ id: 'stanton', display_name: 'Stanton' }, { id: 'yela', display_name: 'Yela' }] },
    } },
  })).finish());
  const game = new grpc.Server();
  const raw = (b: Buffer) => b;
  game.addService({
    TelemetryStream: {
      path: STREAM_PATH, requestStream: false, responseStream: true,
      requestSerialize: raw, requestDeserialize: raw, responseSerialize: raw, responseDeserialize: raw,
    },
  }, {
    TelemetryStream: (call: grpc.ServerWritableStream<Buffer, Buffer>) => {
      const timer = setInterval(() => call.write(frame()), 100);
      call.on('close', () => clearInterval(timer));
      call.on('cancelled', () => clearInterval(timer));
    },
  });
  const port = await new Promise<number>((resolve, reject) =>
    game.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));

  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  process.env.TELEMETRY_ADDRESS = `127.0.0.1:${port}`;
  const { db, initDb } = await import('../db');
  await initDb();
  const { applyTelemetrySettings, stopTelemetry } = await import('../lib/telemetryMonitor');
  const app = express().use(express.json());
  for (const name of ['runs', 'telemetry']) app.use(`/api/${name}`, (await import(`./${name}`)).default);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const send = async (method: string, url: string, body?: object): Promise<any> => {
    const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const data = await res.json();
    assert.ok(res.ok, `${method} ${url}: ${JSON.stringify(data)}`);
    return data;
  };
  const offer = () => send('GET', '/telemetry/run-offer');
  const nextOffer = async (type: string) => {
    for (let i = 0; i < 100; i++) {
      const o = await offer();
      if (o?.type === type) return o;
      await new Promise(r => setTimeout(r, 100));
    }
    assert.fail(`no ${type} run was offered`);
  };
  const switchTo = async (to: number) => {
    mode = to;
    await new Promise(r => setTimeout(r, 1_000)); // two readings
  };

  assert.equal(await offer(), null); // telemetry is off
  const { lastInsertRowid: prospector } = await db.run("INSERT INTO vehicles (name, type, game_id) VALUES ('Prospector', 'mining', 1)");
  for (const [key, value] of [['telemetryEnabled', 'true'], ['telemetryPassphrase', 'words']]) {
    await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, value]);
  }
  await applyTelemetrySettings();

  // The game's name has the manufacturer in it. The player's own list doesn't.
  const first = await nextOffer('mining');
  assert.deepEqual({ ...first, startedAt: null }, {
    type: 'mining', startedAt: null, location: 'Yela', ship: 'MISC Prospector', vehicleId: Number(prospector),
  });

  // The run starts when the mining did, with the balance of that moment. Then there is nothing to ask.
  const { id } = await send('POST', '/runs', { gameId: 1, type: 'mining', startedAt: first.startedAt });
  assert.equal((await send('GET', `/runs/${id}`)).start_balance, 5000);
  assert.equal(await offer(), null);

  // Ending it while still in mining mode doesn't ask again, but mining again does.
  await send('POST', `/runs/${id}/complete`);
  assert.equal(await offer(), null);
  const { ended_at } = await send('GET', `/runs/${id}`);
  await switchTo(FLIGHT);
  mode = MINING;
  const second = await nextOffer('mining');
  assert.ok(second.startedAt > ended_at);

  // Mixed runs can hold mining too. Other runs don't stop the question.
  const { id: mixed } = await send('POST', '/runs', { gameId: 1, type: 'mixed' });
  assert.equal(await offer(), null);
  await send('DELETE', `/runs/${mixed}`);
  await send('POST', '/runs', { gameId: 1, type: 'trading' });
  assert.equal((await offer()).type, 'mining');

  await send('POST', '/telemetry/run-offer/ignore', { type: 'mining' });
  assert.equal(await offer(), null);

  // A ship that isn't in the list is named, but not added.
  ship = 'Drake Vulture';
  mode = SALVAGE;
  const salvage = await nextOffer('salvage');
  assert.equal(salvage.ship, 'Drake Vulture');
  assert.equal(salvage.vehicleId, null);
  assert.equal((await db.all('SELECT id FROM vehicles')).length, 1);

  stopTelemetry();
  assert.equal(await offer(), null);
}

main().then(
  () => { console.log('runOffer: ok'); process.exit(0); },
  err => { console.error(err); process.exit(1); },
);
