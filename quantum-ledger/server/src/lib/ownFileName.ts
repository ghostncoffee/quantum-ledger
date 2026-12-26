import fs from 'fs';
import os from 'os';
import path from 'path';

// A portable app is a file that the user opens, named after the version it was downloaded as.
// Updates put a newer version in that file, so its name has to follow.

/** The name of a download, also with the " (1)" a browser adds. Any other name was chosen by the user. */
const DOWNLOAD_NAME = /^(Quantum[ .-]Ledger-)(\d+\.\d+\.\d+(?:-[a-z][\w.]*)?)(-Portable-(?:x64|x86_64)(?: ?\(\d+\))?\.(?:exe|AppImage))$/i;

/** Where the file belongs once it contains this version, or null to leave it as it is. */
export function renamedFile(file: string, version: string): string | null {
  const name = DOWNLOAD_NAME.exec(path.basename(file));
  if (!name || name[2] === version) return null;
  const renamed = path.join(path.dirname(file), `${name[1]}${version}${name[3]}`);
  return fs.existsSync(renamed) ? null : renamed;
}

/** Windows can write one folder in several ways, such as C:\\Users\\RUNNER~1 for C:\\Users\\runneradmin. */
function fullPath(file: string): string {
  let folder = path.dirname(file);
  try { folder = fs.realpathSync.native(folder); } catch { /* the folder is gone */ }
  return path.join(folder, path.basename(file)).toLowerCase();
}

/** Whether both paths are the same file on Windows, where capitals make no difference. */
export const sameFile = (a: string, b: string): boolean => fullPath(a) === fullPath(b);

/** Whether both are the same download in the same folder, apart from the version in the name. */
export function differsOnlyInVersion(a: string, b: string): boolean {
  const withoutVersion = (file: string) => {
    const name = DOWNLOAD_NAME.exec(path.basename(file));
    return name && fullPath(path.join(path.dirname(file), name[1] + name[3]));
  };
  // The name comes first, because it is cheap to check for every shortcut.
  const name = withoutVersion(a);
  return name !== null && name === withoutVersion(b) && !sameFile(a, b);
}

/** Linux: lets the user's own menu, desktop and startup entries open the renamed file. */
export function moveDesktopEntries(from: string, to: string): void {
  const home = os.homedir();
  const folders = [
    path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'applications'),
    path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'autostart'),
    path.join(home, 'Desktop'),
  ];
  for (const folder of folders) {
    let names: string[] = [];
    try { names = fs.readdirSync(folder); } catch { /* not every system has it */ }
    for (const name of names.filter(n => n.endsWith('.desktop'))) {
      const entry = path.join(folder, name);
      try {
        const text = fs.readFileSync(entry, 'utf-8');
        if (text.includes(from)) fs.writeFileSync(entry, text.replaceAll(from, to));
      } catch (err) {
        console.error('[update] Could not change', entry, err);
      }
    }
  }
}
