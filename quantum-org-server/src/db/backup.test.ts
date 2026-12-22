import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { backUpAndMigrate, backupPath } from './backup';

async function main(): Promise<void> {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'backup-test-')), "it's data.db");
  const client = createClient({ url: `file:${file}` });
  const migrate = async () => {
    await client.execute('CREATE TABLE IF NOT EXISTS t (v TEXT)');
    await client.execute("UPDATE t SET v = 'new'");
  };

  await backUpAndMigrate(client, file, migrate);
  assert.equal(fs.existsSync(backupPath(file)), false, 'a new database needs no copy');

  await client.execute('PRAGMA user_version = 0'); // as older versions left it
  await client.execute("INSERT INTO t VALUES ('old')");
  await assert.rejects(backUpAndMigrate(client, file, async () => { await migrate(); throw new Error('cut short'); }));
  await backUpAndMigrate(client, file, migrate);
  const copy = createClient({ url: `file:${backupPath(file)}` });
  assert.equal((await copy.execute('SELECT v FROM t')).rows[0].v, 'old', 'the retry keeps the first copy');
  copy.close();

  fs.rmSync(backupPath(file));
  await backUpAndMigrate(client, file, migrate);
  assert.equal(fs.existsSync(backupPath(file)), false, 'only the first start of an update makes one');

  client.close();
  console.log('backup: ok');
}

main().catch(err => { console.error(err); process.exit(1); });
