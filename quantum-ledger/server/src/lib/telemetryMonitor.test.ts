import assert from 'node:assert/strict';
import * as grpc from '@grpc/grpc-js';
import { ActivityTracker, SESSION_GAP_MS } from './activityTracker';
import { BalanceTracker } from './balanceTracker';
import { decodeFrame, FrameType, STREAM_PATH } from './telemetrySchema';

const NEW_BABBAGE = [
  { id: 'stanton', display_name: 'Stanton' },
  { id: 'microtech', display_name: 'microTech' },
  { id: 'new_babbage', display_name: 'New Babbage' },
];

function frame(sequence: number, balance: number, over: { mode?: string; places?: typeof NEW_BABBAGE; name?: string } = {}): Buffer {
  return Buffer.from(FrameType.encode(FrameType.fromObject({
    header: { sequence },
    game: { state: 'GAME_STATE_IN_GAME', game_mode: over.mode ?? 'SC_Default' },
    actor: { state: { uec_balance: balance, player_name: over.name ?? 'Pilot', location: { hierarchy: over.places ?? NEW_BABBAGE } } },
  })).finish());
}

// ─── Decoding ────────────────────────────────────────────────────────────────
{
  const f = decodeFrame(frame(7, 5_000_000_000)); // more than 32 bits
  assert.deepEqual(f, {
    sequence: 7, inGame: true, gameMode: 'SC_Default',
    player: { name: 'Pilot', balance: 5_000_000_000, location: 'New Babbage', activity: null }, ship: null,
  });
  assert.equal(decodeFrame(frame(1, 1, { places: NEW_BABBAGE.slice(0, 1) })).player?.location, null);

  const menu = FrameType.encode(FrameType.fromObject({ game: { state: 'GAME_STATE_FRONT_END' } })).finish();
  assert.equal(decodeFrame(menu).player, null);
  assert.equal(decodeFrame(menu).inGame, false);

  const seated = (operator_mode: number, name: string) => decodeFrame(FrameType.encode(FrameType.fromObject({
    actor: { state: { operator_mode } }, vehicle: { state: { name, class_name: 'MISC_Prospector' } },
  })).finish());
  assert.equal(seated(7, 'MISC Prospector').player?.activity, 'mining');
  assert.equal(seated(7, 'MISC Prospector').ship, 'MISC Prospector');
  assert.equal(seated(11, '').player?.activity, 'salvage');
  assert.equal(seated(2, '').player?.activity, null); // flying
  assert.equal(seated(7, 'MISC_Prospector').ship, null); // only the class name is known
}

// ─── Balance changes ─────────────────────────────────────────────────────────
{
  const t = new BalanceTracker();
  const latest = () => t.latest?.value ?? null;
  assert.equal(t.read('Pilot', 1000, 0), null);
  assert.equal(latest(), null); // not settled yet
  assert.equal(t.read('Pilot', 1000, 3_000), null); // baseline, not a change
  assert.equal(latest(), 1000);

  // Two quick purchases settle as one change.
  assert.equal(t.read('Pilot', 900, 4_000), null);
  assert.equal(t.read('Pilot', 750, 5_000), null);
  assert.deepEqual(t.read('Pilot', 750, 8_000), { amount: -250, balanceAfter: 750, changedAt: null });
  assert.equal(t.read('Pilot', 750, 9_000), null); // reported once

  // A single one says when it happened, also after a mix.
  assert.equal(t.read('Pilot', 800, 9_100), null);
  assert.deepEqual(t.read('Pilot', 800, 12_100), { amount: 50, balanceAfter: 800, changedAt: 9_100 });
  assert.equal(t.read('Pilot', 750, 12_200), null);
  assert.deepEqual(t.read('Pilot', 750, 15_200), { amount: -50, balanceAfter: 750, changedAt: 12_200 });

  // A brief zero while the game loads data is not a purchase.
  assert.equal(t.read('Pilot', 0, 16_000), null);
  assert.equal(t.read('Pilot', 0, 20_000), null);
  assert.equal(t.read('Pilot', 750, 21_000), null);
  assert.equal(t.read('Pilot', 750, 24_000), null);

  // After a gap the next balance is a new baseline, and the old one stays readable meanwhile.
  t.pause();
  assert.equal(latest(), 750);
  assert.equal(t.read('Pilot', 5000, 30_000), null);
  assert.equal(t.read('Pilot', 5000, 33_000), null);
  assert.equal(latest(), 5000);

  // Another account is a new baseline too, and an empty handle is ignored.
  assert.equal(t.read('Other', 10, 40_000), null);
  assert.equal(latest(), null);
  assert.equal(t.read('Other', 10, 43_000), null);
  assert.equal(t.read('', 99, 50_000), null);
}

// ─── Mining and salvaging ────────────────────────────────────────────────────
{
  const t = new ActivityTracker();
  const read = (now: number, activity: 'mining' | 'salvage' | null, location: string | null = 'Yela', balance = 100) =>
    t.read({ activity, ship: 'MISC Prospector', location, balance }, now);

  // Passing through the mode doesn't count.
  read(0, 'mining');
  read(4_000, 'mining');
  read(4_500, null);
  read(6_000, 'mining');
  assert.equal(t.session(6_000), null);

  read(11_000, 'mining');
  const first = { at: 6_000, balance: 100 };
  assert.deepEqual(t.session(11_000), {
    activity: 'mining', ship: 'MISC Prospector', location: 'Yela', first, latest: first, ignored: false,
  });

  // Flying to the next rock is the same session, with a newer start. An unknown place keeps the last one.
  read(20_000, null);
  read(60_000, 'mining', null, 90);
  read(65_000, 'mining', null, 90);
  assert.deepEqual(t.session(65_000)?.first, first);
  assert.deepEqual(t.session(65_000)?.latest, { at: 60_000, balance: 90 });
  assert.equal(t.session(65_000)?.location, 'Yela');

  // Ignoring lasts for the session, also after a short disconnect.
  t.ignore('salvage');
  assert.equal(t.session(65_000)?.ignored, false);
  t.ignore('mining');
  t.pause();
  read(100_000, 'mining');
  read(105_000, 'mining');
  assert.equal(t.session(105_000)?.ignored, true);

  // A long break ends it.
  assert.equal(t.session(105_000 + SESSION_GAP_MS + 1), null);
  const later = 105_000 + SESSION_GAP_MS + 10_000;
  read(later - 1, null);
  read(later, 'mining');
  read(later + 5_000, 'mining');
  assert.equal(t.session(later + 5_000)?.ignored, false);
  assert.equal(t.session(later + 5_000)?.first.at, later);

  // Salvaging is another session.
  read(later + 10_000, 'salvage');
  read(later + 15_000, 'salvage');
  assert.equal(t.session(later + 15_000)?.activity, 'salvage');
}

// ─── Connection, against a stand-in for the game ─────────────────────────────
async function until(check: () => boolean, what: string, timeoutMs = 15_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    assert.ok(Date.now() < end, `timed out waiting for: ${what}`);
    await new Promise(r => setTimeout(r, 25));
  }
}

async function connectionTest(): Promise<void> {
  // The monitor imports the database, so point it at a throwaway folder first.
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { TelemetryMonitor } = await import('./telemetryMonitor');

  let balance = 1000;
  let mode = 'SC_Default';
  let testVersion: string | null = null;
  let calls = 0;
  let sequence = 0;
  let open: grpc.ServerWritableStream<Buffer, Buffer> | null = null;
  const server = new grpc.Server();
  const raw = (b: Buffer) => b;
  server.addService({
    TelemetryStream: {
      path: STREAM_PATH, requestStream: false, responseStream: true,
      requestSerialize: raw, requestDeserialize: raw, responseSerialize: raw, responseDeserialize: raw,
    },
  }, {
    TelemetryStream: (call: grpc.ServerWritableStream<Buffer, Buffer>) => {
      calls++;
      if (call.metadata.get('authorization')[0] !== 'Bearer right words') {
        call.emit('error', { code: grpc.status.UNAUTHENTICATED, details: 'bad passphrase' });
        return;
      }
      open = call;
      const timer = setInterval(() => call.write(frame(++sequence, balance, { mode })), 50);
      call.on('close', () => clearInterval(timer));
      call.on('cancelled', () => clearInterval(timer));
    },
  });
  const port = await new Promise<number>((resolve, reject) =>
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  const address = `127.0.0.1:${port}`;

  // A refused passphrase is reported and not retried.
  const refused = new TelemetryMonitor('wrong', () => {}, address);
  refused.start();
  await until(() => refused.status().state === 'bad_passphrase', 'refused passphrase');
  await new Promise(r => setTimeout(r, 1_500));
  assert.equal(calls, 1);
  refused.stop();

  const changes: Array<[number, string | null]> = [];
  const monitor = new TelemetryMonitor('right words', (c, l) => changes.push([c.amount, l]), address, () => testVersion);
  monitor.start();
  await until(() => monitor.status().balance === 1000, 'first balance');
  assert.deepEqual(monitor.status(), { state: 'connected', inGame: true, balance: 1000, location: 'New Babbage', testVersion: null });
  assert.equal(monitor.balanceSince(Date.now() + 1000), null);

  balance = 880;
  await until(() => changes.length === 1, 'balance change');
  assert.deepEqual(changes, [[-120, 'New Babbage']]);

  // Arena Commander is ignored.
  mode = 'EA_Duel';
  balance = 5;
  await until(() => !monitor.status().inGame, 'leaving the universe');
  assert.equal(monitor.status().location, null);
  assert.equal(monitor.status().balance, 880);
  mode = 'SC_Default';
  balance = 880;

  // So is a test version of the game, and coming back from it is not a change.
  await until(() => monitor.status().inGame, 'back in the universe');
  testVersion = 'PTU';
  balance = 15_000_000;
  await until(() => !monitor.status().inGame, 'starting PTU');
  assert.equal(monitor.status().balance, 880);
  await new Promise(r => setTimeout(r, 1_000));
  testVersion = null;
  balance = 880;
  await until(() => monitor.status().inGame, 'back on LIVE');
  assert.equal(changes.length, 1);

  // It reconnects after the game closes the stream, without inventing a change.
  await until(() => monitor.status().inGame, 'back in the universe');
  const before = calls;
  open!.end();
  await until(() => monitor.status().state === 'waiting', 'closed stream');
  await until(() => calls > before && monitor.status().inGame, 'reconnect');
  assert.equal(changes.length, 1);

  monitor.stop();
  server.forceShutdown();
}

connectionTest().then(
  () => { console.log('telemetryMonitor: ok'); process.exit(0); },
  err => { console.error(err); process.exit(1); },
);
