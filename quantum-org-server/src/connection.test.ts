import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { TLSSocket } from 'node:tls';

// Runs the whole server, because this is about how requests reach it.
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'org-connection-test-'));

interface Answer { status: number; body: any; fingerprint?: string }

async function main(): Promise<void> {
  const port = await new Promise<number>(resolve => {
    const probe = net.createServer().listen(0, () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
  Object.assign(process.env, {
    DATA_DIR: dataDir, SERVER_ID: 'test', AUTH_TOKEN: 'shared', ADMIN_TOKEN: 'admin', SERVER_PORT: String(port), TRUST_PROXY: '127.0.0.1',
  });
  const log = console.log;
  console.log = () => {}; // one line per request
  await import('./server');

  // 127.0.0.1 is the trusted proxy. Someone who connects directly uses this computer's own network address.
  const direct = Object.values(os.networkInterfaces()).flat().find(a => a && a.family === 'IPv4' && !a.internal)?.address ?? '127.0.0.2';
  const send = (o: { tls?: boolean; host?: string; token?: string; client?: string; method?: string; path?: string; body?: object }) =>
    new Promise<Answer>((resolve, reject) => {
      const req = (o.tls ? https : http).request({
        host: o.host ?? '127.0.0.1', port, method: o.method, path: o.path ?? '/api/session', agent: false, rejectUnauthorized: false,
        headers: {
          'Content-Type': 'application/json',
          ...(o.token && { Authorization: `Bearer ${o.token}` }),
          ...(o.client && { 'X-Forwarded-For': o.client }),
        },
      }, res => {
        const fingerprint = o.tls ? (res.socket as TLSSocket).getPeerCertificate().fingerprint256.replace(/:/g, '').toLowerCase() : undefined;
        let text = '';
        res.on('data', chunk => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(text), fingerprint }));
      });
      req.on('error', reject);
      req.end(o.body && JSON.stringify(o.body));
    });

  for (let tries = 0; ; tries++) {
    try { await send({ path: '/api/health' }); break; } catch (err) {
      if (tries > 100) throw err;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  }

  // A new server refuses the shared token, but its limits still matter on servers that accept it.
  await send({ token: 'admin', path: '/api/settings', method: 'PATCH', body: { personalTokensOnly: false } });

  // The same port speaks both, and the certificate is the saved one.
  const secure = await send({ tls: true, path: '/api/health' });
  assert.equal(secure.body.serverId, 'test');
  const file = path.join(dataDir, 'certificate.pem');
  assert.equal(secure.fingerprint, new X509Certificate(fs.readFileSync(file)).fingerprint256.replace(/:/g, '').toLowerCase());
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0, 'only the server may read the key');
  const { loadCertificate } = await import('./lib/certificate');
  assert.equal((await loadCertificate()).fingerprint, secure.fingerprint, 'a restart keeps the certificate');

  // Neither nonsense nor hanging up early gets in the way of others.
  for (const start of ['', 'hello\r\n\r\n', '\x16\x03\x01 nonsense', '\x16']) {
    await new Promise<void>(resolve => {
      const socket = net.connect(port, '127.0.0.1', () => { if (start) socket.write(start, 'latin1'); setTimeout(() => socket.destroy(), 50); });
      socket.on('error', () => {}).on('close', () => resolve());
    });
  }
  assert.equal((await send({ tls: true, path: '/api/health' })).status, 200);

  // The address for members.
  const connection = (body?: object, client?: string) =>
    send({ token: 'admin', path: '/api/connection', method: body ? 'PATCH' : 'GET', body, client });
  assert.deepEqual((await connection()).body, { address: null, ownCertificate: true, serverUrl: null, untrustedProxy: null });
  assert.equal((await connection(undefined, '203.0.113.7')).body.ownCertificate, false);
  assert.equal((await send({ token: 'shared', path: '/api/connection' })).status, 403);
  for (const [typed, address] of [
    ['203.0.113.7', `https://203.0.113.7:${port}`], ['http://203.0.113.7:3100/', 'https://203.0.113.7:3100'],
    ['https://Org.example.com:443', 'https://org.example.com'], ['[2001:db8::1]', `https://[2001:db8::1]:${port}`],
  ]) {
    const { body } = await connection({ address: typed, ownCertificate: true });
    assert.equal(body.serverUrl, `${address}#${secure.fingerprint}`);
    assert.equal(body.reachable, null);
  }
  const domain = await connection({ address: `localhost:${port}`, ownCertificate: false });
  assert.equal(domain.body.serverUrl, `https://localhost:${port}`);
  assert.equal(domain.body.reachable, false, 'apps would not accept our own certificate there');
  for (const address of ['', 'two words', 'me@example.com', 'http://']) {
    assert.equal((await connection({ address, ownCertificate: true })).status, 400, address);
  }
  const outside = await send({ host: direct, token: 'admin', path: '/api/connection', client: '203.0.113.7' });
  assert.equal(outside.body.untrustedProxy, direct);

  // Limits. Everyone below comes through the same proxy unless it says otherwise.
  const { db } = await import('./db');
  const { issueToken } = await import('./lib/memberTokens');
  await db.run("INSERT INTO members (id, username, status) VALUES ('1', 'ana', 'approved'), ('2', 'bo', 'approved')");
  const [ana, bo] = [await issueToken('1'), await issueToken('2')];
  /** Sends one more than the limit allows, and returns how many got through. */
  const flood = async (request: (i: number) => Parameters<typeof send>[0], count = 101) => {
    const statuses = await Promise.all(Array.from({ length: count }, async (_, i) => (await send(request(i))).status));
    return statuses.filter(status => status !== 429).length;
  };

  assert.equal(await flood(i => ({ token: ana, client: `198.51.100.${i}` })), 100, 'a member has one limit from anywhere');
  assert.equal((await send({ token: bo, client: '198.51.100.1' })).status, 200, 'and does not use up that of another');

  assert.equal(await flood(() => ({ token: 'shared', client: '203.0.113.1' })), 100, 'the shared token goes by address');
  assert.equal((await send({ token: 'shared', client: '203.0.113.2' })).status, 200);
  assert.equal(await flood(i => ({ token: 'shared', host: direct, client: `203.0.113.${i}` })), 100, 'made-up addresses do not help');

  assert.equal(await flood(() => ({ token: 'wrong', client: '203.0.113.3' })), 100);
  assert.equal((await send({ token: 'shared', client: '203.0.113.3' })).status, 200, 'guessing does not lock out others there');

  assert.equal(await flood(() => ({ token: 'admin' }), 150), 150, 'the Discord bot has no limit');

  const upload = (token: string) => ({ token, client: '203.0.113.9', method: 'POST', path: '/api/upload/hangar', body: {} });
  assert.equal(await flood(() => upload(ana), 201), 200);
  assert.equal((await send(upload(bo))).status, 400, 'reaches the upload itself');

  log('connection: ok');
}

main()
  .then(() => 0, err => { console.error(err); return 1; })
  .then(code => { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }); process.exit(code); });
