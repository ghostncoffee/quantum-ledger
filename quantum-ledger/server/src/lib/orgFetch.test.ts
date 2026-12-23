import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { OrgAddressError, orgFetch } from './orgFetch';
import { isPublicHttp } from './publicHttp';

// A certificate made by the org server for this test only.
const PEM = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgGKQ+QgbiztKiXR7X
a0gJCEMQk4mF31iLvYyLG8OL/NihRANCAAQ9D2J8ax4JSCkj7qsO3tihaualsXAt
OXfxiLuJ10qVoHysMTHxFmoGL57bKr1VBi6fsL3wGWx5yn4RfYe7KNew
-----END PRIVATE KEY-----
-----BEGIN CERTIFICATE-----
MIIBkTCCATegAwIBAgIJSgDz/n3nLepOMAoGCCqGSM49BAMCMB0xGzAZBgNVBAMT
EnF1YW50dW0tb3JnLXNlcnZlcjAgFw0yNjEyMjMxMjQzNTlaGA8yMDk5MTIzMTAw
MDAwMFowHTEbMBkGA1UEAxMScXVhbnR1bS1vcmctc2VydmVyMFkwEwYHKoZIzj0C
AQYIKoZIzj0DAQcDQgAEPQ9ifGseCUgpI+6rDt7YoWrmpbFwLTl38Yi7iddKlaB8
rDEx8RZqBi+e2yq9VQYun7C98Blsecp+EX2HuyjXsKNeMFwwDAYDVR0TAQH/BAIw
ADAOBgNVHQ8BAf8EBAMCBaAwHQYDVR0lBBYwFAYIKwYBBQUHAwEGCCsGAQUFBwMC
MB0GA1UdEQQWMBSCEnF1YW50dW0tb3JnLXNlcnZlcjAKBggqhkjOPQQDAgNIADBF
AiEA+tMMwCZVJ/t51/yQRNPT7ePtzt0Lb6sk6cPjF28GTDACIDXLAgTvAIvHjuCS
ZEOL6y66PYrj6qPW77fL7Ad95qTQ
-----END CERTIFICATE-----`;

async function main(): Promise<void> {
  const seen: { method?: string; url?: string; token?: string; body: string }[] = [];
  const answer: http.RequestListener = (req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, token: req.headers.authorization, body });
      if (req.url === '/slow') return;
      res.statusCode = req.url === '/missing' ? 404 : 200;
      res.setHeader('ETag', '"v1"');
      res.end(JSON.stringify({ ok: true }));
    });
  };
  const listen = async (server: http.Server) => {
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    return (server.address() as AddressInfo).port;
  };
  const securePort = await listen(https.createServer({ key: PEM, cert: PEM }, answer));
  const plainPort = await listen(http.createServer(answer));
  const fingerprint = new X509Certificate(PEM).fingerprint256.replace(/:/g, '').toLowerCase();
  const address = `https://127.0.0.1:${securePort}#${fingerprint}`;
  const post = { method: 'POST', headers: { Authorization: 'Bearer secret' }, body: JSON.stringify({ name: 'é' }) };

  // The right server gets the request, whether it is reached by number or by name.
  for (const url of [address, address.replace('127.0.0.1', 'localhost'), address.replace('#', '/#'), address.toUpperCase().replace('HTTPS', 'https')]) {
    const res = await orgFetch(`${url}/api/x?y=1`, post);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('etag'), '"v1"');
    assert.deepEqual(await res.json(), { ok: true });
    assert.deepEqual(seen.pop(), { method: 'POST', url: '/api/x?y=1', token: 'Bearer secret', body: post.body });
  }
  assert.equal((await orgFetch(`${address}/missing`)).status, 404);
  assert.equal((await orgFetch(`http://127.0.0.1:${plainPort}/api/x`)).status, 200);
  seen.length = 0;

  // Any other server gets nothing at all, and neither does the right one at a cut-off address.
  const other = `https://127.0.0.1:${securePort}#${'0'.repeat(64)}`;
  await assert.rejects(orgFetch(`${other}/api/x`, post), OrgAddressError);
  for (const broken of [address.slice(0, -1), `https://127.0.0.1:${securePort}#`, address.replace('https', 'http')]) {
    await assert.rejects(orgFetch(`${broken}/api/x`, post), OrgAddressError);
  }
  // Without the fingerprint, the certificate is refused like any other that nobody signed.
  await assert.rejects(orgFetch(`https://127.0.0.1:${securePort}/api/x`, post));
  assert.equal(seen.length, 0);

  await assert.rejects(orgFetch(`${address}/slow`, { signal: AbortSignal.timeout(100) }), { name: /AbortError|TimeoutError/ });
  await assert.rejects(orgFetch(`https://127.0.0.1:1#${fingerprint}/api/x`), { code: 'ECONNREFUSED' });

  for (const home of [
    'http://localhost:3100', 'http://127.0.0.1', 'http://192.168.1.5:3100', 'http://10.0.0.2', 'http://172.20.0.2', 'http://100.100.1.1',
    'http://[::1]:3100', 'http://[fd00::1]', 'http://nas', 'http://nas.local', 'http://server.lan', 'https://org.example.com', 'org.example.com',
  ]) assert.equal(isPublicHttp(home), false, home);
  for (const internet of ['http://203.0.113.7:3100', 'http://172.32.0.1', 'http://org.example.com', 'http://[2001:db8::1]', 'http://192.168.1.5.example.com']) {
    assert.equal(isPublicHttp(internet), true, internet);
  }

  console.log('org fetch: ok');
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
