import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { ownHostOnly } from './ownHostOnly';

async function main(): Promise<void> {
  const server = express().use(ownHostOnly, (_req, res) => { res.json({ ok: true }); }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;

  const status = (host: string) => new Promise<number | undefined>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, headers: { Host: host } }, res => { res.resume(); resolve(res.statusCode); })
      .on('error', reject);
  });

  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`, 'LOCALHOST:5173', `[::1]:${port}`, '127.0.0.1']) {
    assert.equal(await status(host), 200, host);
  }
  for (const host of [`example.com:${port}`, 'localhost.example.com', '127.0.0.1.example.com:3001']) {
    assert.equal(await status(host), 403, host);
  }

  server.close();
  console.log('own host only: ok');
}

main().catch(err => { console.error(err); process.exit(1); });
