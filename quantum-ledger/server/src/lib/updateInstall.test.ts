import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Release } from './updateCheck';

/** The updater as after a new start of the app. import() would return the one that is already loaded. */
function startedAnew(): typeof import('./updateInstall') {
  delete require.cache[require.resolve('./updateInstall')];
  return require('./updateInstall');
}

// Runs as the portable Linux app, which is updated by replacing its own file.
async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const ownFile = path.join(dir, 'My Ledger.AppImage');
  fs.writeFileSync(ownFile, 'old version');
  fs.writeFileSync(`${ownFile}.new`, 'left by an earlier update');
  Object.defineProperty(process, 'platform', { value: 'linux' });
  process.env.APPIMAGE = ownFile;
  process.env.DATA_DIR = path.join(dir, 'data');
  const update = await import('./updateInstall');

  const content = 'new version';
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  const name = 'Quantum.Ledger-99.1.0-Portable-x86_64.AppImage';
  const release: Release = {
    version: '99.1.0',
    files: [{ name: 'Quantum.Ledger-99.1.0-Setup-x64.exe', size: 1, sha256 }, { name, size: content.length, sha256 }],
  };
  const requests: string[] = [];
  let answer = () => new Response(content);
  globalThis.fetch = async (url: any) => { requests.push(String(url)); return answer(); };

  // Outside the packaged app nothing can be installed.
  assert.equal(update.installProgress(release).canInstall, false);
  assert.equal(update.downloadUpdate(release), false);

  const calls: string[] = [];
  await update.prepareUpdates({ quit: () => calls.push('quit'), openAfterQuit: file => calls.push(file), moveShortcuts: () => {} });
  assert.equal(fs.existsSync(`${ownFile}.new`), false);
  assert.equal(update.installProgress(release).canInstall, true);

  // A release without a verifiable file for this system can't be installed.
  assert.equal(update.downloadUpdate({ ...release, files: release.files.slice(0, 1) }), false);
  assert.equal(await update.installAndRestart(), false);

  const finished = async () => {
    while (update.installProgress(release).state === 'downloading') await new Promise(r => setTimeout(r, 5));
    return update.installProgress(release).state;
  };

  // Changed, too long, cut short, or missing: refused, and nothing is left behind.
  for (const bad of ['new versiom', `${content}!`, 'new ver', null]) {
    answer = () => (bad === null ? new Response('', { status: 404 }) : new Response(bad));
    assert.equal(update.downloadUpdate(release), true);
    assert.equal(await finished(), 'failed');
    assert.equal(await update.installAndRestart(), false);
    assert.deepEqual(fs.readdirSync(dir), ['My Ledger.AppImage']);
  }
  assert.equal(fs.readFileSync(ownFile, 'utf-8'), 'old version');

  // Asking twice downloads once, from this project's releases.
  requests.length = 0;
  answer = () => new Response(content);
  update.downloadUpdate(release);
  update.downloadUpdate(release);
  assert.equal(await finished(), 'ready');
  assert.deepEqual(requests, [`https://github.com/ghostncoffee/quantum-ledger/releases/download/v99.1.0/${name}`]);
  assert.equal(fs.readFileSync(ownFile, 'utf-8'), 'old version');

  assert.equal(await update.installAndRestart(), true);
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(calls, [ownFile, 'quit']);
  assert.equal(fs.readFileSync(ownFile, 'utf-8'), content);
  assert.equal(fs.statSync(ownFile).mode & 0o111, 0o111);
  // Closing the app afterwards doesn't install again.
  update.installOnClose();
  assert.equal(fs.readFileSync(ownFile, 'utf-8'), content);

  // Restarting to delete all data doesn't install an update that is ready, also not on closing.
  fs.writeFileSync(ownFile, 'old version');
  const again = startedAnew();
  await again.prepareUpdates({ quit: () => calls.push('quit'), openAfterQuit: file => calls.push(file), moveShortcuts: () => {} });
  again.downloadUpdate(release);
  while (again.installProgress(release).state === 'downloading') await new Promise(r => setTimeout(r, 5));
  assert.equal(again.installProgress(release).state, 'ready');
  calls.length = 0;
  await again.restartWithoutUpdate();
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(calls, [ownFile, 'quit']);
  again.installOnClose();
  assert.equal(await again.installAndRestart(), false);
  assert.equal(fs.readFileSync(ownFile, 'utf-8'), 'old version');

  // A file that still has the name of a download gets the version of the update in it, and the
  // user's own menu entries follow. The name the user chose above stayed.
  process.env.HOME = dir;
  delete process.env.XDG_DATA_HOME;
  delete process.env.XDG_CONFIG_HOME;
  const autostart = path.join(dir, '.config', 'autostart');
  fs.mkdirSync(autostart, { recursive: true });
  const named = (version: string, end = '') => path.join(dir, `Quantum.Ledger-${version}-Portable-x86_64${end}.AppImage`);
  const startAs = async (file: string) => {
    fs.writeFileSync(file, 'old version');
    process.env.APPIMAGE = file;
    fs.writeFileSync(path.join(autostart, 'ledger.desktop'), `Exec="${file}" --no-sandbox\n`);
    const started = startedAnew();
    await started.prepareUpdates({ quit: () => calls.push('quit'), openAfterQuit: f => calls.push(f), moveShortcuts: () => {} });
    calls.length = 0;
    return started;
  };
  const entry = () => fs.readFileSync(path.join(autostart, 'ledger.desktop'), 'utf-8');

  const old = await startAs(named('0.0.1', ' (1)'));
  old.downloadUpdate(release);
  while (old.installProgress(release).state === 'downloading') await new Promise(r => setTimeout(r, 5));
  assert.equal(await old.installAndRestart(), true);
  old.installOnClose();
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(calls, [named('99.1.0', ' (1)'), 'quit']);
  assert.equal(fs.readFileSync(named('99.1.0', ' (1)'), 'utf-8'), content);
  assert.equal(fs.existsSync(named('0.0.1', ' (1)')), false);
  assert.equal(entry(), `Exec="${named('99.1.0', ' (1)')}" --no-sandbox\n`);

  // An older version left the old name behind: corrected on closing, unless that file exists.
  const { ownVersion } = await import('./version');
  (await startAs(named('0.0.1'))).installOnClose();
  assert.equal(fs.existsSync(named('0.0.1')), false);
  assert.equal(entry(), `Exec="${named(ownVersion)}" --no-sandbox\n`);
  (await startAs(named('0.0.1'))).installOnClose();
  assert.equal(fs.existsSync(named('0.0.1')), true);

  const { differsOnlyInVersion, renamedFile } = await import('./ownFileName');
  const inDir = (name: string) => path.join(dir, name);
  assert.equal(renamedFile(inDir('Quantum Ledger-2.3.0-test.1-Portable-x64.exe'), '2.3.0'), inDir('Quantum Ledger-2.3.0-Portable-x64.exe'));
  assert.equal(renamedFile(inDir('Quantum Ledger-2.3.0-Portable-x64.exe'), '2.3.0'), null);
  for (const own of ['Ledger 2.1.1.exe', 'Quantum Ledger.exe', 'Quantum Ledger-2.1.1-Portable-x64 old.exe', 'My Quantum Ledger-2.1.1-Portable-x64.exe']) {
    assert.equal(renamedFile(inDir(own), '2.3.0'), null, own);
  }
  assert.equal(differsOnlyInVersion(named('2.1.1'), named('2.2.0')), true);
  assert.equal(differsOnlyInVersion(named('2.1.1'), named('2.1.1')), false);
  assert.equal(differsOnlyInVersion(inDir('a.exe'), inDir('b.exe')), false);
  assert.equal(differsOnlyInVersion(named('2.1.1'), path.join(dir, 'other', path.basename(named('2.2.0')))), false);

  fs.rmSync(dir, { recursive: true });
  console.log('update install: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
