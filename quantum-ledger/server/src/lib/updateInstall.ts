import { spawn, type SpawnOptions } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { differsOnlyInVersion, moveDesktopEntries, renamedFile } from './ownFileName';
import type { Release, ReleaseFile } from './updateCheck';
import { ownVersion } from './version';

/** What the desktop app does for an update, because only Electron can. */
export interface AppControl {
  quit(): void;
  /** Opens this file once the app has closed. */
  openAfterQuit(file: string): void;
  /** Windows: lets the user's shortcuts to a file that `isOld` accepts open this file instead. */
  moveShortcuts(isOld: (target: string) => boolean, file: string): void;
}

export type InstallState = 'idle' | 'downloading' | 'ready' | 'failed';

const DOWNLOADS_URL = 'https://github.com/ghostncoffee/quantum-ledger/releases/download';

/** The kind of download this app runs from, so that it is updated with the same kind. */
type Kind = 'setup' | 'portable' | 'appimage' | 'deb' | 'mac';

const kind: Kind =
  process.platform === 'win32' ? (process.env.PORTABLE_EXECUTABLE_FILE ? 'portable' : 'setup')
    : process.platform === 'darwin' ? 'mac'
      : process.env.APPIMAGE ? 'appimage' : 'deb';

const FILE_ENDINGS: Record<Kind, string> = {
  setup: '-Setup-x64.exe',
  portable: '-Portable-x64.exe',
  appimage: '-Portable-x86_64.AppImage',
  deb: '-amd64.deb',
  mac: `-${process.arch}.dmg`,
};

/** The file the user opens, for the kinds that are a single file. The new version takes its place. */
const ownFile = kind === 'portable' ? process.env.PORTABLE_EXECUTABLE_FILE!
  : kind === 'appimage' ? process.env.APPIMAGE! : null;

let control: AppControl | null = null;
let state: InstallState = 'idle';
let percent = 0;
let downloadedFile: string | null = null;
let downloadedVersion = '';
/** Set once it is decided what happens to the app's file as it closes, so that nothing else is done to it. */
let closing = false;

const updatesDir = () => path.join(process.env.DATA_DIR!, '..', 'updates');
const newFile = () => `${ownFile}.new`;

const fileFor = (release: Release): ReleaseFile | undefined => release.files.find(f => f.name.endsWith(FILE_ENDINGS[kind]));
const urlOf = (release: Release, file: ReleaseFile) => `${DOWNLOADS_URL}/v${release.version}/${file.name}`;

/** Tidies up after an earlier update. Files still in use are left for the next start. */
export async function prepareUpdates(appControl: AppControl): Promise<void> {
  control = appControl;
  await fs.promises.rm(ownFile ? newFile() : updatesDir(), { recursive: true, force: true }).catch(() => {});
  // Shortcuts are changed just before the file is renamed. If that didn't work out, or the
  // user put a newer download in its place, they open a file that isn't there.
  if (kind === 'portable') {
    moveShortcuts(target => differsOnlyInVersion(target, ownFile!) && !fs.existsSync(target), ownFile!);
  }
}

function moveShortcuts(isOld: (target: string) => boolean, file: string): void {
  try {
    control!.moveShortcuts(isOld, file);
  } catch (err) {
    console.error('[update] Could not change the shortcuts:', err);
  }
}

/**
 * Whether the app can replace itself. A .deb needs the system's package manager and an
 * administrator, and macOS only accepts updates from a signed app.
 */
function canInstall(release: Release): boolean {
  if (!control || !fileFor(release)) return false;
  if (!ownFile) return kind === 'setup';
  try {
    fs.accessSync(path.dirname(ownFile), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** The address of the right download for this computer, or null if the release doesn't have it. */
export function downloadUrl(release: Release): string | null {
  const file = control && fileFor(release);
  return file ? urlOf(release, file) : null;
}

export function installProgress(release: Release | null): { canInstall: boolean; state: InstallState; percent: number } {
  return { canInstall: release !== null && canInstall(release), state, percent };
}

/** Starts the download. Returns false if this app can't install the release. */
export function downloadUpdate(release: Release): boolean {
  if (!canInstall(release)) return false;
  if (state === 'downloading' || state === 'ready') return true;
  state = 'downloading';
  percent = 0;
  download(release, fileFor(release)!).then(
    file => { downloadedFile = file; downloadedVersion = release.version; state = 'ready'; },
    err => { console.error('[update] Download failed:', err); state = 'failed'; },
  );
  return true;
}

async function download(release: Release, file: ReleaseFile): Promise<string> {
  const target = ownFile ? newFile() : path.join(updatesDir(), file.name);
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  try {
    const res = await fetch(urlOf(release, file), { headers: { 'User-Agent': 'Quantum-Ledger' } });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

    const hash = crypto.createHash('sha256');
    let received = 0;
    const check = new Transform({
      transform(chunk, _encoding, done) {
        hash.update(chunk);
        received += chunk.length;
        percent = Math.min(100, Math.floor((received / file.size) * 100));
        done(received > file.size ? new Error('The file is larger than the released one') : null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body as any), check, fs.createWriteStream(target, { mode: 0o755 }));
    if (hash.digest('hex') !== file.sha256) throw new Error('The file differs from the released one');
    return target;
  } catch (err) {
    await fs.promises.rm(target, { force: true }).catch(() => {});
    throw err;
  }
}

/** Starts a program that carries on after the app has closed. */
function startDetached(command: string, args: string[], options: SpawnOptions = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, detached: true, stdio: 'ignore' });
    child.once('spawn', resolve);
    child.once('error', reject);
    child.unref();
  });
}

/** Commands that try `step` once a second until it works and then run `then`, or else `otherwise`. */
const retry = (step: string, times: number, then: string, otherwise: string): string =>
  `(for /l %i in (1,1,${times}) do (${step} && (${then} & exit) & ping -n 2 127.0.0.1 >nul)) & ${otherwise}`;

const OPEN = 'start "" "%LEDGER_FILE%"';
const OPEN_RENAMED = 'start "" "%LEDGER_RENAMED%"';
/** Never replaces another file. */
const RENAME = 'ren "%LEDGER_FILE%" "%LEDGER_NAME%" >nul 2>&1';
const NOTHING = 'cd .';

/**
 * Carries on in the background after the portable app has closed. Windows keeps its file locked
 * until then and until its temporary files are gone, so the first step must fail while it is.
 */
function afterPortableClosed(script: string, env: NodeJS.ProcessEnv = {}): Promise<void> {
  return startDetached(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'), ['/d', '/s', '/c', `"${script}"`], {
    // Paths are passed as variables, so that no character in them is read as part of the command.
    env: { ...process.env, ...env, LEDGER_FILE: ownFile! },
    cwd: path.dirname(ownFile!),
    windowsHide: true,
    windowsVerbatimArguments: true,
  });
}

const renameVariables = (renamed: string) => ({ LEDGER_RENAMED: renamed, LEDGER_NAME: path.basename(renamed) });

/** Puts the new portable version in the place of the old file, and then gives that its new name. */
async function replacePortable(file: string, renamed: string | null, openAfter: boolean): Promise<void> {
  const open = openAfter ? OPEN : NOTHING;
  // If the file can't be renamed, the update still works under the old name.
  const then = renamed ? retry(RENAME, 10, openAfter ? OPEN_RENAMED : NOTHING, open) : open;
  const started = afterPortableClosed(
    retry('move /y "%LEDGER_NEW%" "%LEDGER_FILE%" >nul 2>&1', 60, then, open),
    { LEDGER_NEW: file, ...(renamed && renameVariables(renamed)) },
  );
  // Without waiting first, because the app may be about to exit.
  if (renamed) moveShortcuts(target => samePath(target, ownFile!), renamed);
  await started;
}

const samePath = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** An older version updated the app without changing the name of its file. Does that as the app closes. */
async function correctOwnName(): Promise<void> {
  const renamed = ownFile && renamedFile(ownFile, ownVersion);
  if (!renamed) return;
  // Fails in a folder where the app may not change anything.
  fs.writeFileSync(newFile(), '');
  fs.rmSync(newFile());
  if (kind === 'portable') {
    const started = afterPortableClosed(retry(RENAME, 60, NOTHING, NOTHING), renameVariables(renamed));
    moveShortcuts(target => samePath(target, ownFile), renamed);
    await started;
  } else {
    fs.renameSync(ownFile, renamed);
    moveDesktopEntries(ownFile, renamed);
  }
}

/** Hands the new version over to be installed as the app closes. */
async function install(file: string, openAfter: boolean): Promise<void> {
  const renamed = ownFile && renamedFile(ownFile, downloadedVersion);
  if (kind === 'setup') {
    // The installer waits for the app to close, and keeps the folder and options chosen before.
    await startDetached(file, ['--updated', '/S', ...(openAfter ? ['--force-run'] : [])]);
  } else if (kind === 'portable') {
    await replacePortable(file, renamed, openAfter);
  } else {
    // Linux lets a running program's file be replaced.
    fs.renameSync(file, ownFile!);
    if (renamed) {
      fs.renameSync(ownFile!, renamed);
      moveDesktopEntries(ownFile!, renamed);
    }
    if (openAfter) control!.openAfterQuit(renamed ?? ownFile!);
  }
}

/** Installs the downloaded version, closes the app and opens the new one. Returns false if there is none. */
export async function installAndRestart(): Promise<boolean> {
  if (!control || !downloadedFile || closing) return false;
  const file = downloadedFile;
  downloadedFile = null;
  closing = true;
  try {
    await install(file, true);
  } catch (err) {
    closing = false;
    state = 'failed';
    throw err;
  }
  // Lets the answer reach the page first.
  setTimeout(control.quit, 200);
  return true;
}

/** Call while the app closes. Installs a downloaded version that the user hasn't restarted for. */
export function installOnClose(): void {
  if (!control || closing) return;
  closing = true;
  const file = downloadedFile;
  downloadedFile = null;
  if (file) install(file, false).catch(err => console.error('[update] Could not install the update:', err));
  else correctOwnName().catch(err => console.error('[update] Could not rename the app:', err));
}

/** Whether the app can close and open itself again. Only the packaged desktop app can. */
export const canRestart = (): boolean => control !== null;

/** Closes the app and opens it again as it is, also when an update is ready to install. */
export async function restartWithoutUpdate(): Promise<void> {
  closing = true;
  try {
    // Adds nothing to the file, which only works once it is free.
    if (kind === 'portable') await afterPortableClosed(retry('type nul >>"%LEDGER_FILE%" 2>nul', 60, OPEN, OPEN));
    else control!.openAfterQuit(ownFile ?? process.execPath);
  } catch (err) {
    closing = false;
    throw err;
  }
  // Lets the answer reach the page first.
  setTimeout(control!.quit, 200);
}
