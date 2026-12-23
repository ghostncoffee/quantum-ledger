import { db } from '../db';
import { config } from '../config/env';
import { loadCertificate } from './certificate';

// What an officer said members can reach this server at, and whether that is with the server's own
// certificate or, behind a proxy with a domain name, with a normal one.
const ADDRESS_KEY = 'memberAddress';
const OWN_CERTIFICATE_KEY = 'memberAddressOwnCertificate';

export interface MemberAddress {
  address: string;
  ownCertificate: boolean;
}

/**
 * Turns what someone typed, such as "203.0.113.7", into an https:// address. Returns null if it isn't one.
 * With the server's own certificate, the port is this server's unless they typed another.
 */
export function toHttpsAddress(typed: string, ownCertificate: boolean): string | null {
  const host = typed.trim().replace(/^https?:\/\//i, '').replace(/[/#?].*$/, '');
  if (!host || /[\s@\\]/.test(host) || !URL.canParse(`https://${host}`)) return null;
  const { hostname } = new URL(`https://${host}`);
  const port = host.match(/:(\d+)$/)?.[1] ?? (ownCertificate ? String(config.port) : '443');
  return `https://${hostname}${port === '443' ? '' : `:${port}`}`;
}

export async function getMemberAddress(): Promise<MemberAddress | null> {
  const value = async (key: string) => (await db.get('SELECT value FROM server_settings WHERE key = ?', [key]))?.value;
  const address = await value(ADDRESS_KEY);
  return address ? { address, ownCertificate: await value(OWN_CERTIFICATE_KEY) === 'true' } : null;
}

export async function setMemberAddress({ address, ownCertificate }: MemberAddress): Promise<void> {
  for (const [key, value] of [[ADDRESS_KEY, address], [OWN_CERTIFICATE_KEY, String(ownCertificate)]]) {
    await db.run(
      `INSERT INTO server_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value],
    );
  }
}

/** The Server URL members fill in, or null if no officer has set the address yet. */
export async function memberServerUrl(): Promise<string | null> {
  const saved = await getMemberAddress();
  if (!saved) return null;
  return saved.ownCertificate ? `${saved.address}#${(await loadCertificate()).fingerprint}` : saved.address;
}

/** Whether this server answers at an address with a normal certificate, as members' apps would see it. */
export async function reachesThisServer(address: string): Promise<boolean> {
  try {
    const res = await fetch(`${address}/api/health`, { signal: AbortSignal.timeout(10_000) });
    return ((await res.json()) as any)?.serverId === config.serverId;
  } catch {
    return false;
  }
}
