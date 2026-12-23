import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'org-windows-test-'));
  process.env.SERVER_ID = 'test';

  const { StartWithWindows, startCommand } = await import('./startWithWindows');
  const { startWithWindowsRouter } = await import('../routes/startWithWindows');

  assert.equal(startCommand('C:\\Org & Co\\server (1).exe', 'C:\\Org & Co'),
    'cmd.exe /d /c cd /d "C:\\Org & Co"&&start "Quantum Org Server" /min ".\\server (1).exe"');
  assert.match(startCommand('D:\\server.exe', 'C:\\Org'), /cd \/d "C:\\Org"&&.* "D:\\server\.exe"$/);

  // A stand-in for reg.exe: "key|value name" to its type and data
  const registry = new Map<string, string>();
  const reg = async (action: string, key: string, _v: string, name: string, ...rest: string[]) => {
    const id = `${key.split('\\').slice(-2).join('\\')}|${name}`;
    if (action === 'add') registry.set(id, `REG_SZ    ${rest[rest.indexOf('/d') + 1]}`);
    else if (!registry.has(id)) throw new Error('unable to find the specified registry key or value');
    else if (action === 'delete') registry.delete(id);
    return `\r\n${key}\r\n    ${name}    ${registry.get(id)}\r\n`;
  };
  const RUN = 'CurrentVersion\\Run|Quantum Org Server (test)';
  const APPROVED = 'StartupApproved\\Run|Quantum Org Server (test)';

  let folder = 'C:\\Org';
  const startup = new StartWithWindows(true, reg, () => startCommand(`${folder}\\server.exe`, folder));

  const app = express().use(express.json());
  app.use('/windows', startWithWindowsRouter(startup));
  app.use('/docker', startWithWindowsRouter(new StartWithWindows(false, () => assert.fail('must not run reg.exe'))));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const call = async (url: string, body?: object) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, {
      method: body ? 'PATCH' : 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as any };
  };

  // Off until someone turns it on, and starting the server doesn't change that.
  await startup.refresh();
  assert.equal(registry.size, 0);
  assert.deepEqual((await call('/windows')).body, { supported: true, enabled: false });
  assert.equal((await call('/windows', { enabled: false })).status, 200);

  assert.equal((await call('/windows', { enabled: 'yes' })).status, 400);
  assert.equal((await call('/windows', { enabled: true })).status, 200);
  assert.equal((await call('/windows')).body.enabled, true);
  assert.match(registry.get(RUN)!, /C:\\Org"/);

  // Moved to another folder
  folder = 'D:\\Moved';
  await startup.refresh();
  assert.match(registry.get(RUN)!, /D:\\Moved"/);

  // Switched off in Task Manager, which starting the server leaves alone. Turning it on here wins.
  registry.set(APPROVED, 'REG_BINARY    0300000012AB34CD56EF7801');
  await startup.refresh();
  assert.equal((await call('/windows')).body.enabled, false);
  await call('/windows', { enabled: true });
  assert.equal((await call('/windows')).body.enabled, true);
  registry.set(APPROVED, 'REG_BINARY    020000000000000000000000');
  assert.equal((await call('/windows')).body.enabled, true);

  await call('/windows', { enabled: false });
  assert.equal(registry.has(RUN), false);
  assert.equal((await call('/windows')).body.enabled, false);

  folder = `C:\\${'long\\'.repeat(60)}`;
  const tooLong = await call('/windows', { enabled: true });
  assert.equal(tooLong.status, 409);
  assert.match(tooLong.body.error, /too long/);

  assert.deepEqual((await call('/docker')).body, { supported: false, enabled: false });
  assert.equal((await call('/docker', { enabled: true })).status, 409);

  console.log('start with windows: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
