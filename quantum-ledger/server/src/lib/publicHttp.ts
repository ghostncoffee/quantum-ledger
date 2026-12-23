import net from 'net';

const HOME = new net.BlockList();
for (const [address, bits] of [
  ['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16],
  ['100.64.0.0', 10], // Tailscale and similar, which encrypt by themselves
] as const) HOME.addSubnet(address, bits, 'ipv4');
HOME.addAddress('::1', 'ipv6');
HOME.addSubnet('fc00::', 7, 'ipv6');
HOME.addSubnet('fe80::', 10, 'ipv6');

const HOME_NAME = /^[^.]+$|\.(local|lan|home|internal|localhost|home\.arpa)$/i;

/** Whether this address sends everything unencrypted over the internet, rather than within a home network. */
export function isPublicHttp(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname } = new URL(address);
  if (protocol !== 'http:') return false;
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const version = net.isIP(host);
  if (version) return !HOME.check(host, version === 4 ? 'ipv4' : 'ipv6');
  return !HOME_NAME.test(host);
}
