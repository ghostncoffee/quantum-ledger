import type { RequestListener } from 'http';
import http from 'http';
import type { Socket } from 'net';
import tls from 'tls';
import type { Certificate } from './certificate';

const TLS_HANDSHAKE = 0x16; // the first byte of every TLS connection, and of no HTTP request
const FIRST_BYTE_TIMEOUT_MS = 60_000;

/**
 * An HTTP server that also speaks HTTPS on the same port. Apps that already use http:// keep
 * working, and nobody has to open another port in their router, firewall or Docker setup.
 */
export function createServer(app: RequestListener, certificate: Certificate): http.Server {
  const server = http.createServer(app);
  const [serve] = server.listeners('connection') as ((socket: Socket) => void)[];
  server.removeAllListeners('connection');

  const secure = tls.createServer(
    { key: certificate.pem, cert: certificate.pem, ALPNProtocols: ['http/1.1'] },
    socket => serve.call(server, socket),
  );
  // Someone who hangs up halfway or doesn't accept the certificate. Without this, the socket stays open.
  secure.on('tlsClientError', (_err, socket) => socket.destroy());

  server.on('connection', (socket: Socket) => {
    const drop = () => socket.destroy();
    socket.on('error', drop);
    socket.setTimeout(FIRST_BYTE_TIMEOUT_MS, drop);
    socket.once('readable', () => {
      const first: Buffer | null = socket.read(1);
      if (!first) { drop(); return; } // closed without sending anything
      socket.setTimeout(0);
      socket.off('timeout', drop);
      socket.off('error', drop);
      socket.unshift(first);
      if (first[0] === TLS_HANDSHAKE) secure.emit('connection', socket);
      else serve.call(server, socket);
    });
  });
  return server;
}
