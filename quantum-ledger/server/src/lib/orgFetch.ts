import https from 'https';
import net from 'net';
import tls from 'tls';
import { appVersion, noteVersion, VERSION_HEADER } from './orgVersion';

// An org server without a domain name can't get a normal certificate, so it makes its own. Its
// address then ends in that certificate's fingerprint: https://203.0.113.7:3100#4f1c… Only a server
// that has exactly that certificate gets anything from this app.
const WITH_FINGERPRINT = /^(https:\/\/[^#]+?)\/*#([0-9a-f]{64})(\/.*)?$/i;

/** A problem with the address or the server's certificate, worded for the player. */
export class OrgAddressError extends Error {}

/** Opens an encrypted connection, and hands it over only if the server has the expected certificate. */
function connectTo(url: URL, fingerprint: string, done: (err: Error | null, socket?: tls.TLSSocket) => void): void {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const socket = tls.connect({
    host,
    port: Number(url.port || 443),
    servername: net.isIP(host) ? '' : host,
    // Nobody signed this certificate, so the usual check would refuse it. The one below replaces it.
    rejectUnauthorized: false,
  });
  socket.once('error', done);
  socket.once('secureConnect', () => {
    socket.off('error', done);
    const actual = socket.getPeerCertificate().fingerprint256?.replace(/:/g, '').toLowerCase();
    if (actual === fingerprint.toLowerCase()) { done(null, socket); return; }
    socket.destroy();
    done(new OrgAddressError("This isn't the server the address belongs to, so nothing was sent. Ask your org leader for the current address"));
  });
}

/**
 * Like fetch, but also understands an org server's address with a fingerprint in it, followed by a
 * path: `${serverUrl}/api/health`. Use it for every request to the org server, because this is also
 * how each side gets to know the other's version.
 */
export async function orgFetch(address: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set(VERSION_HEADER, appVersion);
  const res = await send(address, { ...init, headers });
  noteVersion(address, res.headers);
  return res;
}

async function send(address: string, init: RequestInit): Promise<Response> {
  if (!address.includes('#')) return fetch(address, init);
  const [, base, fingerprint, path = '/'] = address.match(WITH_FINGERPRINT) ?? [];
  if (!base) throw new OrgAddressError('The Server URL is incomplete. Copy all of it, including everything after the #');

  const url = new URL(base + path);
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: init.method,
      headers: Object.fromEntries(new Headers(init.headers)),
      signal: init.signal ?? undefined,
      // Node also accepts the connection later, through the callback, which its types leave out.
      createConnection: ((_options: unknown, done: Parameters<typeof connectTo>[2]) => connectTo(url, fingerprint, done)) as any,
    }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        const status = res.statusCode ?? 500;
        const hasBody = ![204, 205, 304].includes(status);
        const headers = new Headers(); // only those that anyone needs so far
        for (const name of ['ETag', VERSION_HEADER]) {
          const value = res.headers[name.toLowerCase()];
          if (typeof value === 'string') headers.set(name, value);
        }
        resolve(new Response(hasBody ? Buffer.concat(chunks) : null, { status, headers }));
      });
    });
    req.on('error', reject);
    req.end(init.body as string | undefined);
  });
}
