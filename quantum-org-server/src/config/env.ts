import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';
import dotenv from 'dotenv';

// When running as a pkg-packaged executable, __dirname points into the
// read-only virtual snapshot baked into the binary — config, the database and
// logs must instead live next to the real .exe so they're writable and persist.
const baseDir = 'pkg' in process
  ? path.dirname(process.execPath)
  : path.join(__dirname, '../..');

const ENV_PATH = path.join(baseDir, '.env');
dotenv.config({ path: ENV_PATH });

const dataDir = path.resolve(process.env.DATA_DIR || path.join(baseDir, 'data'));

// Generated values are saved next to the database, because in Docker the data
// folder is the only thing that outlives the container.
const GENERATED_ENV_PATH = path.join(dataDir, '.env');

const readEnvFile = (file: string): Record<string, string> =>
  fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {};

// Uses the configured value, else the saved one, else generates and saves one.
// Both files are read directly because dotenv won't replace a variable that is
// set but blank, which is what Docker passes for "AUTH_TOKEN=".
// `reveal` prints the freshly-generated value once, since it won't be logged again.
function ensurePersisted(key: string, generate: () => string, opts: { reveal?: boolean } = {}): string {
  const existing = process.env[key] || readEnvFile(ENV_PATH)[key] || readEnvFile(GENERATED_ENV_PATH)[key];
  if (existing) return existing;

  const value = generate();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.appendFileSync(GENERATED_ENV_PATH, `${key}=${value}\n`, { mode: 0o600 });

  if (opts.reveal) {
    console.log(`[config] Generated ${key}: ${value}`);
    console.log(`[config] Save this now — it won't be printed again. It's also stored in ${GENERATED_ENV_PATH}`);
  } else {
    console.log(`[config] Generated ${key} and saved it to ${GENERATED_ENV_PATH}`);
  }
  return value;
}

// Addresses of the owner's own proxies, such as "127.0.0.1, 10.213.83.2", or the names Express knows:
// loopback, linklocal and uniquelocal. Not "true" or a number of proxies, because those also believe
// someone who reaches this server directly.
function readTrustProxy(): string[] {
  const proxies = (process.env.TRUST_PROXY ?? '').split(',').map(s => s.trim()).filter(Boolean);
  for (const proxy of proxies) {
    const [address, bits, ...rest] = proxy.split('/');
    const isRange = net.isIP(address) && rest.length === 0
      && (bits === undefined || (/^\d+$/.test(bits) && Number(bits) > 0 && Number(bits) <= (net.isIPv4(address) ? 32 : 128)));
    if (!isRange && !['loopback', 'linklocal', 'uniquelocal'].includes(proxy)) {
      throw new Error(`TRUST_PROXY can't be "${proxy}". Set it to the IP address of your proxy, such as 127.0.0.1`);
    }
  }
  return proxies;
}

export const config = {
  port: Number(process.env.SERVER_PORT ?? process.env.PORT ?? 3100),
  dataDir,
  serverId: ensurePersisted('SERVER_ID', () => crypto.randomUUID()),
  authToken: ensurePersisted('AUTH_TOKEN', () => crypto.randomBytes(32).toString('hex'), { reveal: true }),
  // Approving members and changing settings needs this one instead of the shared token.
  adminToken: ensurePersisted('ADMIN_TOKEN', () => crypto.randomBytes(32).toString('hex'), { reveal: true }),
  trustProxy: readTrustProxy(),
  // Ships in an anonymous fleet are stored under a hash made with this. See lib/anonymousFleet.ts.
  fleetKey: ensurePersisted('FLEET_KEY', () => crypto.randomBytes(32).toString('hex')),
  dataRetentionDays: Number(process.env.DATA_RETENTION_DAYS ?? 90),
};
