const DEFAULT_ORG_NAME = 'Quantum Org Server';

/**
 * The name to show for this server. It is stored and sent as "clanName", which
 * existing databases and clients rely on. "Clan Server" was the old default, and
 * saving the settings form stored it, so it counts as not having a name.
 */
export function orgName(stored: string | null | undefined): string {
  return !stored || stored === 'Clan Server' ? DEFAULT_ORG_NAME : stored;
}
