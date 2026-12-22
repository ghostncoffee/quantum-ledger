import { spawn, type ChildProcess } from 'child_process';
import { config } from '../config/env';
import { db } from '../db';
import { BAD_TOKEN_EXIT_CODE } from '../bot/exitCodes';
import { logger } from './logger';

export interface BotConfig {
  enabled: boolean;
  token: string | null;
  guildId: string | null;
  officerRoleId: string | null;
  timeZone: string;
}

const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 5 * 60_000;
const HEALTHY_MS = 60_000;

export async function getBotConfig(): Promise<BotConfig> {
  const row = await db.get("SELECT value FROM server_settings WHERE key = 'discordBotConfig'");
  return {
    enabled: false, token: null, guildId: null, officerRoleId: null, timeZone: 'UTC',
    ...(row && JSON.parse(row.value)),
  };
}

export async function saveBotConfig(changes: Partial<BotConfig>): Promise<BotConfig> {
  const after = { ...await getBotConfig(), ...changes };
  await db.run(
    `INSERT INTO server_settings (key, value) VALUES ('discordBotConfig', ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    [JSON.stringify(after)],
  );
  return after;
}

function launchBot(bot: BotConfig): ChildProcess {
  // execArgv carries tsx in development. In the packaged .exe, execPath is the .exe itself.
  return spawn(process.execPath, [...process.execArgv, process.argv[1], '--bot'], {
    // The IPC channel is how the bot notices that the server is gone.
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    env: {
      ...process.env,
      DISCORD_BOT_TOKEN: bot.token ?? '',
      DISCORD_GUILD_ID: bot.guildId ?? '',
      DISCORD_OFFICER_ROLE_ID: bot.officerRoleId ?? '',
      ORG_TIMEZONE: bot.timeZone,
      ORG_SERVER_URL: `http://127.0.0.1:${config.port}`,
      ORG_SERVER_ADMIN_TOKEN: config.adminToken,
    },
  });
}

/**
 * Runs the Discord bot as a separate process, so that nothing that goes wrong in it can
 * take the server down, and starts it again when it stops.
 */
export class BotProcess {
  state: 'stopped' | 'running' | 'restarting' | 'bad_token' = 'stopped';
  startedAt = '';
  stoppedAt = new Date().toISOString();
  private child: ChildProcess | null = null;
  private retry: NodeJS.Timeout | null = null;
  private retryMs: number;
  private queue: Promise<void> = Promise.resolve();

  constructor(private launch = launchBot, private firstRetryMs = FIRST_RETRY_MS) {
    this.retryMs = firstRetryMs;
  }

  /** (Re)starts the bot with these settings, or stops it if it's off. */
  apply(bot: BotConfig): Promise<void> {
    this.queue = this.queue.then(async () => {
      await this.stopChild();
      this.retryMs = this.firstRetryMs;
      if (bot.enabled && bot.token) this.start(bot);
    });
    return this.queue;
  }

  /** For when the server itself is stopping. */
  kill(): void {
    this.child?.kill();
  }

  private start(bot: BotConfig): void {
    const started = Date.now();
    this.startedAt = new Date(started).toISOString();
    this.state = 'running';
    const child = this.launch(bot);
    this.child = child;

    let ended = false;
    const onEnd = (reason: string, badToken: boolean) => {
      if (ended || this.child !== child) return; // stopped on purpose
      ended = true;
      this.child = null;
      if (badToken) {
        this.state = 'bad_token'; // trying again can't help until someone enters a new one
        return;
      }
      if (Date.now() - started > HEALTHY_MS) this.retryMs = this.firstRetryMs;
      logger.warn(`[bot] Stopped (${reason}). Starting it again in ${this.retryMs / 1000} seconds.`);
      this.state = 'restarting';
      this.retry = setTimeout(() => this.start(bot), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
    };
    child.once('error', err => onEnd(err.message, false));
    child.once('exit', (code, signal) => onEnd(signal ?? `exit code ${code}`, code === BAD_TOKEN_EXIT_CODE));
  }

  private async stopChild(): Promise<void> {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    if (this.state !== 'stopped') this.stoppedAt = new Date().toISOString();
    this.state = 'stopped';
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exited; // two bots at once would both answer every command
  }
}

export const botProcess = new BotProcess();
