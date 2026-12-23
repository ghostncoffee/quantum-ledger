import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';
import type { Release, ReleaseFile } from './updateCheck';

/** What the desktop app does for an update, because only Electron can. */
export interface AppControl {
  quit(): void;
  /** Opens this file once the app has closed. */
  openAfterQuit(file: string): void;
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

const updatesDir = () => path.join(process.env.DATA_DIR!, '..', 'updates');
const newFile = () => `${ownFile}.new`;
const oldFile = () => `${ownFile}.old`;

const fileFor = (release: Release): ReleaseFile | undefined => release.files.find(f => f.name.endsWith(FILE_ENDINGS[kind]));
const urlOf = (release: Release, file: ReleaseFile) => `${DOWNLOADS_URL}/v${release.version}/${file.name}`;

/** Tidies up after an earlier update. Files still in use are left for the next start. */
export async function prepareUpdates(appControl: AppControl): Promise<void> {
  control = appControl;
  const leftovers = ownFile ? [newFile(), oldFile()] : [updatesDir()];
  for (const leftover of leftovers) {
    await fs.promises.rm(leftover, { recursive: true, force: true }).catch(() => {});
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
    file => { downloadedFile = file; state = 'ready'; },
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

/** Puts the new version in the place of the file the user opens, so shortcuts to it keep working. */
function replaceOwnFile(replacement: string): void {
  // Windows can't overwrite a running program, but it can rename one.
  fs.rmSync(oldFile(), { force: true });
  fs.renameSync(ownFile!, oldFile());
  try {
    fs.renameSync(replacement, ownFile!);
  } catch (err) {
    fs.renameSync(oldFile(), ownFile!);
    throw err;
  }
}

/** Starts the installer. It waits for the app to close, and keeps the folder and options chosen before. */
function runSetup(setup: string, openAfter: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(setup, ['--updated', '/S', ...(openAfter ? ['--force-run'] : [])], { detached: true, stdio: 'ignore' });
    child.once('spawn', resolve);
    child.once('error', reject);
    child.unref();
  });
}

/** Installs the downloaded version, closes the app and opens the new one. Returns false if there is none. */
export async function installAndRestart(): Promise<boolean> {
  if (!control || !downloadedFile) return false;
  const file = downloadedFile;
  downloadedFile = null;
  try {
    if (ownFile) {
      replaceOwnFile(file);
      control.openAfterQuit(ownFile);
    } else {
      await runSetup(file, true);
    }
  } catch (err) {
    state = 'failed';
    throw err;
  }
  // Lets the answer reach the page first.
  setTimeout(control.quit, 200);
  return true;
}

/** Installs a downloaded version that the user hasn't restarted for, while the app closes. */
export function installOnClose(): void {
  if (!downloadedFile) return;
  const file = downloadedFile;
  downloadedFile = null;
  try {
    if (ownFile) replaceOwnFile(file);
    else runSetup(file, false).catch(err => console.error('[update] Could not start the installer:', err));
  } catch (err) {
    console.error('[update] Could not install the update:', err);
  }
}
