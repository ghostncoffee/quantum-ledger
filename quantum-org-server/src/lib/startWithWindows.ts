import { execFile } from 'child_process';
import path from 'path';
import { promisify } from 'util';
import { config } from '../config/env';

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
// Where Windows remembers what someone switched off under Startup apps, in Settings or Task Manager.
const APPROVED_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run';
const MAX_COMMAND_LENGTH = 260; // Windows doesn't promise to run a longer one

/** Runs reg.exe and returns what it printed. Rejects when it fails, such as for a value that isn't there. */
export type Reg = (...args: string[]) => Promise<string>;

const runReg: Reg = async (...args) => {
  const reg = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  return (await promisify(execFile)(reg, args, { windowsHide: true })).stdout;
};

export class PathTooLongError extends Error {}

/**
 * What Windows runs at sign-in: opens the server minimized, in the folder it runs in now, because
 * a DATA_DIR such as ./data is relative to that. The path to the .exe is relative to stay short.
 */
export function startCommand(exe: string, cwd: string): string {
  const relative = path.win32.relative(cwd, exe);
  const target = path.win32.isAbsolute(relative) ? relative : `.\\${relative}`;
  const command = `cmd.exe /d /c cd /d "${cwd}"&&start "Quantum Org Server" /min "${target}"`;
  if (command.length > MAX_COMMAND_LENGTH) throw new PathTooLongError();
  return command;
}

/** Starts the packaged .exe when the Windows user who runs it signs in. */
export class StartWithWindows {
  // Has the Server ID in it, so two orgs on one computer don't replace each other's.
  private name = `Quantum Org Server (${config.serverId})`;

  constructor(
    readonly supported = process.platform === 'win32' && 'pkg' in process,
    private reg: Reg = runReg,
    private command = () => startCommand(process.execPath, process.cwd()),
  ) {}

  async isEnabled(): Promise<boolean> {
    if (!await this.isRegistered()) return false;
    const approved = await this.reg('query', APPROVED_KEY, '/v', this.name).catch(() => '');
    const firstByte = approved.match(/REG_BINARY\s+([0-9a-f]{2})/i)?.[1];
    return !firstByte || parseInt(firstByte, 16) % 2 === 0; // odd means switched off
  }

  async enable(): Promise<void> {
    await this.register();
    await this.reg('delete', APPROVED_KEY, '/v', this.name, '/f').catch(() => {}); // usually not there
  }

  async disable(): Promise<void> {
    if (await this.isRegistered()) await this.reg('delete', RUN_KEY, '/v', this.name, '/f');
  }

  /** Points Windows at this .exe if it was moved, or replaced by one with another name. */
  async refresh(): Promise<void> {
    if (this.supported && await this.isRegistered()) await this.register();
  }

  private isRegistered(): Promise<boolean> {
    return this.reg('query', RUN_KEY, '/v', this.name).then(() => true, () => false);
  }

  private async register(): Promise<void> {
    await this.reg('add', RUN_KEY, '/v', this.name, '/t', 'REG_SZ', '/d', this.command(), '/f');
  }
}

export const startWithWindows = new StartWithWindows();
