export interface OrgDetails { handle?: string; serverUrl?: string; authToken: string }

const line = (text: string, label: string): string | undefined =>
  new RegExp(`^[\\s>*\`]*${label}[*\`]*:[*\`]*[ \\t]*([^\\r\\n]*?)[\\s\`]*$`, 'im').exec(text)?.[1] || undefined;

/**
 * Reads the lines that an org's bot and dashboard hand out, so that one paste fills in the whole form:
 *
 *     Your handle: Somebody
 *     Server URL: https://org.example.com
 *     Server ID: 6f1c… (only version 2.0 of the app asks for it)
 *     Auth token: 1a2b…
 *
 * Lines other than the token can be missing. Returns null for anything else, such as just an address. The address is kept as it is, including any part after #.
 */
export function readOrgDetails(text: string): OrgDetails | null {
  const authToken = line(text, 'Auth token');
  return authToken ? { handle: line(text, 'Your handle'), serverUrl: line(text, 'Server URL'), authToken } : null;
}
