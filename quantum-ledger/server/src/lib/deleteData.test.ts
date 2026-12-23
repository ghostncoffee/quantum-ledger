import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cancelDeletion, finishDeletion, requestDeletion } from './deleteData';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
const folder = path.join(root, 'Quantum Ledger');
const game = path.join(root, 'StarCitizen');
const ownFile = path.join(root, 'My Ledger.AppImage');
process.env.APPIMAGE = ownFile;

function fill(): void {
  for (const dir of ['data', 'updates', 'Local Storage/leveldb', 'Cache']) fs.mkdirSync(path.join(folder, dir), { recursive: true });
  for (const file of ['data/game-ledger.db', 'data/game-ledger.db-wal', 'data/backup-before-update-4.db', 'updates/setup.exe', 'Local Storage/leveldb/1.log', 'Preferences', 'lockfile']) {
    fs.writeFileSync(path.join(folder, file), 'x');
  }
  fs.mkdirSync(game, { recursive: true });
  fs.writeFileSync(path.join(game, 'Game.log'), 'x');
  fs.writeFileSync(ownFile, 'x');
  fs.writeFileSync(`${ownFile}.new`, 'x');
}
const everything = () => fs.readdirSync(root, { recursive: true }).sort();

// Not asked for, or called off: nothing goes.
fill();
const before = everything();
assert.equal(finishDeletion(folder), null);
requestDeletion(folder, true);
cancelDeletion(folder);
assert.equal(finishDeletion(folder), null);
assert.deepEqual(everything(), before);

// Asked for: all of it goes, once. The lock of this start, the app and files elsewhere stay, also behind a link.
fs.symlinkSync(game, path.join(folder, 'data', 'link'), 'junction');
requestDeletion(folder, true);
assert.deepEqual(finishDeletion(folder), { reopen: true, left: [], dataLeft: false });
assert.deepEqual(everything(), ['My Ledger.AppImage', 'Quantum Ledger', 'Quantum Ledger/lockfile', 'StarCitizen', 'StarCitizen/Game.log'].map(p => path.normalize(p)));
assert.equal(finishDeletion(folder), null);

requestDeletion(folder, false);
assert.equal(finishDeletion(folder)?.reopen, false);

// Data that can't be deleted: it says so, and the next start tries again.
fill();
requestDeletion(folder, false);
const rmSync = fs.rmSync;
fs.rmSync = (target, options) => {
  if (String(target).endsWith('data')) throw new Error('EBUSY');
  rmSync(target, options);
};
assert.deepEqual(finishDeletion(folder), { reopen: false, left: [path.join(folder, 'data')], dataLeft: true });
fs.rmSync = rmSync;
assert.deepEqual(finishDeletion(folder), { reopen: false, left: [], dataLeft: false });
assert.deepEqual(fs.readdirSync(folder), ['lockfile']);

fs.rmSync(root, { recursive: true });
console.log('delete data: ok');
