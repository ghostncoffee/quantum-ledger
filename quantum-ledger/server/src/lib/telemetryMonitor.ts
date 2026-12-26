import * as grpc from '@grpc/grpc-js';
import { db } from '../db';
import { ActivityTracker, type Activity, type ActivitySession } from './activityTracker';
import { BalanceTracker, type BalanceChange } from './balanceTracker';
import { decodeFrame, STREAM_PATH } from './telemetrySchema';
import { testVersion } from './logMonitor';
import { requestPayoutMatch } from './payouts';

// The game's telemetry service. Fixed to this computer: the connection isn't encrypted.
const GAME_ADDRESS = '127.0.0.1:2942';
/** Frames arrive about 20 times a second; a ledger needs far fewer. */
const READ_EVERY_MS = 500;
/** No new frame for this long means the game is frozen or loading, so its values are stale. */
const STALE_MS = 15_000;
/** Give up on a silent stream after this long and connect again. */
const DEAD_MS = 60_000;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;

export type TelemetryState = 'off' | 'waiting' | 'connected' | 'bad_passphrase' | 'error';

export interface TelemetryStatus {
  state: TelemetryState;
  inGame: boolean;
  balance: number | null;
  location: string | null;
  /** Set while the game is a test version such as PTU, whose money and places don't count. */
  testVersion: string | null;
}

export class TelemetryMonitor {
  private state: TelemetryState = 'waiting';
  private client: grpc.Client | null = null;
  private call: grpc.ClientReadableStream<Buffer> | null = null;
  private retryTimer: NodeJS.Timeout | null = null;
  private watchdog: NodeJS.Timeout | null = null;
  private stopped = false;
  private attempts = 0;
  private lastRead = 0;
  private lastSequence = -1;
  private lastAdvance = 0;
  private inGame = false;
  private location: string | null = null;
  private readonly tracker = new BalanceTracker();
  private readonly activities = new ActivityTracker();

  constructor(
    private readonly passphrase: string,
    private readonly onChange: (change: BalanceChange, location: string | null) => void,
    private readonly address = GAME_ADDRESS,
    // Telemetry doesn't say which version is running, but the game's log does.
    private readonly getTestVersion: () => string | null = testVersion,
  ) {}

  start(): void {
    this.client = new grpc.Client(this.address, grpc.credentials.createInsecure(), {
      'grpc.enable_http_proxy': 0,
      // This class does its own retries, so the channel shouldn't add a longer wait on top.
      'grpc.initial_reconnect_backoff_ms': RETRY_MIN_MS,
      'grpc.max_reconnect_backoff_ms': RETRY_MIN_MS,
    });
    this.watchdog = setInterval(() => this.checkStale(), 5_000);
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.watchdog) clearInterval(this.watchdog);
    this.call?.cancel();
    this.client?.close();
  }

  status(): TelemetryStatus {
    return {
      state: this.state,
      inGame: this.inGame,
      balance: this.tracker.latest?.value ?? null,
      location: this.location,
      testVersion: this.getTestVersion(),
    };
  }

  /** The last settled balance, if it was read at or after `since` (ms since the epoch). */
  balanceSince(since: number): number | null {
    const latest = this.tracker.latest;
    return latest && latest.at >= since ? latest.value : null;
  }

  /** What the player is mining or salvaging, or was until a short while ago. */
  activity(): ActivitySession | null {
    return this.activities.session(Date.now());
  }

  ignoreActivity(activity: Activity): void {
    this.activities.ignore(activity);
  }

  private connect(): void {
    if (this.stopped || !this.client) return;
    const metadata = new grpc.Metadata();
    metadata.set('authorization', `Bearer ${this.passphrase}`);
    // Bytes are passed through undecoded, so skipped frames cost nothing.
    const call = this.client.makeServerStreamRequest(
      STREAM_PATH, (b: Buffer) => b, (b: Buffer) => b, Buffer.alloc(0), metadata,
    );
    this.call = call;
    this.lastAdvance = Date.now();
    this.lastSequence = -1;
    call.on('data', (bytes: Buffer) => { if (this.call === call) this.onFrame(bytes); });
    // Every way a call can finish, cancellation included, ends in one 'status' event.
    call.on('status', (status: grpc.StatusObject) => { if (this.call === call) this.onEnd(status); });
    call.on('error', () => { /* reported through 'status' */ });
  }

  private onFrame(bytes: Buffer): void {
    const now = Date.now();
    this.state = 'connected';
    this.attempts = 0;
    if (now - this.lastRead < READ_EVERY_MS) return;
    this.lastRead = now;

    let frame;
    try {
      frame = decodeFrame(bytes);
    } catch {
      this.goQuiet();
      this.state = 'error'; // the game's schema no longer matches ours
      return;
    }

    if (frame.sequence === this.lastSequence) return; // the same frame sent again
    this.lastSequence = frame.sequence;
    this.lastAdvance = now;

    // Arena Commander modes (EA_*) are not the persistent universe, so ignore them.
    if (!frame.inGame || !frame.player || frame.gameMode.startsWith('EA_') || this.getTestVersion()) {
      this.goQuiet();
      return;
    }
    this.inGame = true;
    this.location = frame.player.location;
    const change = this.tracker.read(frame.player.name, frame.player.balance, now);
    if (change) this.onChange(change, this.location);
    this.activities.read({
      activity: frame.player.activity,
      ship: frame.ship,
      location: this.location,
      balance: this.tracker.latest?.value ?? null,
    }, now);
  }

  private onEnd(status: grpc.StatusObject): void {
    this.call = null;
    this.goQuiet();
    if (this.stopped) return;
    if (status.code === grpc.status.UNAUTHENTICATED) {
      // Retrying a refused passphrase only triggers the game's rate limit.
      this.state = 'bad_passphrase';
      return;
    }
    this.state = status.code === grpc.status.UNIMPLEMENTED ? 'error' : 'waiting';
    const delay = Math.min(RETRY_MIN_MS * 2 ** this.attempts, RETRY_MAX_MS);
    this.attempts = Math.min(this.attempts + 1, 10);
    this.retryTimer = setTimeout(() => this.connect(), delay);
  }

  private checkStale(): void {
    if (!this.call) return;
    const silentFor = Date.now() - this.lastAdvance;
    if (silentFor > STALE_MS) this.goQuiet();
    if (silentFor > DEAD_MS) this.call.cancel();
  }

  private goQuiet(): void {
    this.inGame = false;
    this.location = null;
    this.tracker.pause();
    this.activities.pause();
  }
}

// ─── The app's single monitor ────────────────────────────────────────────────

let monitor: TelemetryMonitor | null = null;

/** How many changes from outside a run to keep. Changes in a run are kept as long as the run. */
const KEEP_OUTSIDE_RUNS = 50;

/** Saves a balance change, against the newest active run if there is one. */
async function recordChange(change: BalanceChange, location: string | null): Promise<void> {
  try {
    const run = await db.get(
      `SELECT r.id FROM runs r JOIN games g ON r.game_id = g.id
       WHERE r.status = 'active' AND g.name = 'Star Citizen'
       ORDER BY r.started_at DESC, r.id DESC LIMIT 1`,
    );
    await db.run(
      'INSERT INTO balance_changes (run_id, amount, balance_after, location, occurred_at, changed_at) VALUES (?, ?, ?, ?, ?, ?)',
      [run?.id ?? null, change.amount, change.balanceAfter, location, new Date().toISOString(),
       change.changedAt === null ? null : new Date(change.changedAt).toISOString()],
    );
    if (change.amount > 0) requestPayoutMatch();
    await db.run(
      `DELETE FROM balance_changes WHERE run_id IS NULL AND id NOT IN
         (SELECT id FROM balance_changes WHERE run_id IS NULL ORDER BY id DESC LIMIT ?)`,
      [KEEP_OUTSIDE_RUNS],
    );
  } catch (err) {
    console.error('[telemetry] Could not save balance change:', err);
  }
}

/** Starts, restarts or stops the connection to match the saved settings. */
export async function applyTelemetrySettings(): Promise<void> {
  const rows = await db.all("SELECT key, value FROM settings WHERE key IN ('telemetryEnabled', 'telemetryPassphrase')");
  const saved = Object.fromEntries(rows.map(r => [r.key, r.value]));
  stopTelemetry();
  if (saved.telemetryEnabled !== 'true' || !saved.telemetryPassphrase) return;
  monitor = new TelemetryMonitor(
    saved.telemetryPassphrase,
    (change, location) => { void recordChange(change, location); },
    process.env.TELEMETRY_ADDRESS || undefined,
  );
  monitor.start();
}

export function stopTelemetry(): void {
  monitor?.stop();
  monitor = null;
}

export function telemetryStatus(): TelemetryStatus {
  return monitor?.status() ?? { state: 'off', inGame: false, balance: null, location: null, testVersion: null };
}

export function currentActivity(): ActivitySession | null {
  return monitor?.activity() ?? null;
}

export function ignoreActivity(activity: Activity): void {
  monitor?.ignoreActivity(activity);
}

/** The balance when the player began mining or salvaging, for a run that starts at that moment. */
export function balanceAtActivityStart(startedAt: number): number | null {
  const session = currentActivity();
  return [session?.first, session?.latest].find(start => start?.at === startedAt)?.balance ?? null;
}

/** The balance to stamp on a run that starts now, or null when the game isn't being played. */
export function currentBalance(): number | null {
  const status = telemetryStatus();
  return status.inGame ? status.balance : null;
}

/** The last balance seen since `startedAt`, so ending a run after quitting the game still works. */
export function balanceSince(startedAt: string | null): number | null {
  const since = startedAt ? Date.parse(startedAt) : NaN;
  return Number.isNaN(since) ? null : monitor?.balanceSince(since) ?? null;
}
