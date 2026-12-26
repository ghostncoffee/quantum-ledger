import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';

const listen = async (server: http.Server, port = 0) => {
  await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
};

async function main(): Promise<void> {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const { db, initDb } = await import('../db');
  await initDb();
  const set = (values: Record<string, string>) => db.batch(Object.entries(values).map(([key, value]) => (
    { sql: 'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', args: [key, value] })));

  // Stand-in org server.
  const page = {
    orgName: 'Nine Tails', fleetIsAnonymous: false, sharing: { ships: true, blueprints: true },
    ships: [{ name: 'Prospector', type: 'mining', scu_capacity: 32, count: 1, owners: [{ username: 'ana', count: 1 }] }],
    blueprints: [{ product_name: 'P4-AR', category: 'weapon', members: ['ana'] }],
  };
  let answer: { status: number; body: unknown } = { status: 200, body: page };
  const asked: { url?: string; token?: string; etag?: string }[] = [];
  const org = http.createServer((req, res) => {
    asked.push({ url: req.url, token: req.headers.authorization, etag: req.headers['if-none-match'] });
    if (answer.status === 200 && req.headers['if-none-match'] === '"v1"') { res.writeHead(304).end(); return; }
    res.writeHead(answer.status, answer.status === 200 ? { ETag: '"v1"' } : {});
    res.end(typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body));
  });
  const port = await listen(org);

  const own = http.createServer(express().use('/clan', (await import('./clan')).default));
  const base = `http://127.0.0.1:${await listen(own)}`;
  const open = async () => {
    const res = await fetch(`${base}/clan/org`);
    return { status: res.status, body: await res.json() as any };
  };
  const fails = async (status: number, message: RegExp) => {
    const result = await open();
    assert.equal(result.status, status);
    assert.match(result.body.error, message);
  };

  // Without org sync, nothing is asked.
  await fails(409, /Org sync is off/);
  assert.equal(asked.length, 0);

  await set({ clanSyncEnabled: 'true', clanHandle: 'Bób & co', clanServerUrl: `http://127.0.0.1:${port}`, clanServerId: 'id', clanAuthToken: 'token-1' });
  assert.deepEqual((await open()).body, page);
  assert.deepEqual(asked, [{ url: `/api/org?username=${encodeURIComponent('Bób & co')}`, token: 'Bearer token-1', etag: undefined }], 'one request');

  // Refreshing when nothing changed gets an empty reply.
  assert.deepEqual((await open()).body, page);
  assert.equal(asked[1].etag, '"v1"');

  // Another member or org never gets the earlier answer.
  await set({ clanAuthToken: 'token-2' });
  await open();
  assert.equal(asked[2].etag, undefined);

  // Each problem has its own explanation. Only those that pass by themselves are a 502.
  answer = { status: 500, body: { error: 'Internal server error' } };
  await fails(502, /has a problem \(HTTP 500\)/);
  answer = { status: 429, body: { error: 'Too many requests' } };
  await fails(502, /too often/);
  answer = { status: 200, body: page };
  await open();
  assert.equal(asked.at(-1)!.etag, '"v1"', 'the answer is kept through a short problem');
  answer = { status: 404, body: '<pre>Cannot GET /api/org</pre>' };
  await fails(501, /needs version 2\.2/);
  answer = { status: 401, body: { error: 'Invalid auth token' } };
  await fails(403, /no longer accepts your Auth token/);
  answer = { status: 401, body: { error: 'This server only accepts personal tokens. Ask an officer for yours.' } };
  await fails(403, /only accepts personal tokens/);
  answer = { status: 403, body: { error: 'Only approved members can see this.' } };
  await fails(403, /Only approved members/);
  answer = { status: 200, body: page };
  await open();
  assert.equal(asked.at(-1)!.etag, undefined, 'forgotten after a refusal');

  org.close();
  org.closeAllConnections();
  await fails(502, /can't be reached/);

  own.close();
  own.closeAllConnections();
  console.log('org page: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
