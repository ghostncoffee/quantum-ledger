import fs from 'fs';
import path from 'path';

// Windows can't delete a database that is still open, so the app only writes down that everything
// must go, and closes. Its next start deletes it, before the database or the window opens. For the
// same reason, nothing here may import the database.

const REQUEST = 'delete-all-data';
/** What the user can't get back or wouldn't want left. The rest is what the browser inside the app keeps. */
const OWN_FOLDERS = ['data', 'updates'];
/** Files that show that the app is open. It removes them when it closes. */
const IN_USE_BY_THIS_START = /^(lockfile|Singleton.*)$/;

export interface Deletion {
  /** Whether the app opens again afterwards, or closes. */
  reopen: boolean;
  /** What couldn't be deleted, as full paths. */
  left: string[];
  /** Whether that includes the user's data. If so, the next start tries again. */
  dataLeft: boolean;
}

export function requestDeletion(appFolder: string, reopen: boolean): void {
  fs.writeFileSync(path.join(appFolder, REQUEST), reopen ? 'reopen' : 'close');
}

export function cancelDeletion(appFolder: string): void {
  fs.rmSync(path.join(appFolder, REQUEST), { force: true });
}

/** Call before anything in the folder is opened. Deletes everything in it if the user asked for that, or returns null. */
export function finishDeletion(appFolder: string): Deletion | null {
  const request = path.join(appFolder, REQUEST);
  if (!fs.existsSync(request)) return null;
  const reopen = fs.readFileSync(request, 'utf-8') !== 'close';

  const others = fs.readdirSync(appFolder)
    .filter(name => name !== REQUEST && !OWN_FOLDERS.includes(name) && !IN_USE_BY_THIS_START.test(name));
  const all = [...OWN_FOLDERS, ...others].map(name => path.join(appFolder, name));
  // The portable apps download an update next to their own file.
  const ownFile = process.env.PORTABLE_EXECUTABLE_FILE || process.env.APPIMAGE;
  if (ownFile) all.push(`${ownFile}.new`);
  // The Windows installer keeps a copy of itself here.
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) all.push(path.join(process.env.LOCALAPPDATA, 'quantum-ledger-updater'));

  const left = all.filter(item => {
    try {
      // The app that just closed, or a virus scanner, can keep a file in use for a moment.
      fs.rmSync(item, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
      return false;
    } catch (err) {
      console.error('[delete] Could not delete', item, err);
      return true;
    }
  });
  const dataLeft = OWN_FOLDERS.some(name => left.includes(path.join(appFolder, name)));
  if (!dataLeft) cancelDeletion(appFolder);
  return { reopen, left, dataLeft };
}
