import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Release } from './updateCheck';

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
  await update.prepareUpdates({ quit: () => calls.push('quit'), openAfterQuit: file => calls.push(file) });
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
  delete require.cache[require.resolve('./updateInstall')];
  const again = await import('./updateInstall');
  await again.prepareUpdates({ quit: () => calls.push('quit'), openAfterQuit: file => calls.push(file) });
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

  fs.rmSync(dir, { recursive: true });
  console.log('update install: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
