import { config } from '../config';

export type StatsPeriod = 'today' | 'week' | 'month' | 'all_time';

export interface ClanStats {
  period: string;
  sessionCount: number;
  activeMembers: number;
  memberCount: number;
  sessionsByType: { session_type: string; count: number }[];
}

export interface FleetShip {
  name: string;
  type: string;
  scu_capacity: number;
  count: number;
  owners?: { username: string; count: number }[]; // missing on older org servers
}

export interface BlueprintEntry {
  product_name: string;
  members: string[];
}

export interface Leaderboard {
  unit: string;
  entries: { rank: number; username: string; value: number }[];
}

export interface BotChannel {
  id: string;
  name: string;
  canPost: boolean;
}

export interface WeeklySummary extends ClanStats {
  blueprintCount: number;
  leaders: { metric: string; unit: string; username: string; value: number }[];
}

export type AutomaticPost = { channelId: string; ids: number[] } & (
  | { category: 'summary'; items: WeeklySummary[] }
  | { category: 'blueprints'; items: { username: string; blueprints: string[] }[] }
  | { category: 'approvals'; items: MemberRequest[] }
);

export interface MemberRequest {
  kind: 'member' | 'link';
  id: string; // the member's id, or the Discord user's id
  username: string;
}

export interface Member {
  id: string;
  username: string;
  status: string;
}

export interface LinkedMember {
  id: string;
  username: string;
  ships: { name: string; count: number }[];
  blueprintCount: number;
  week: { metric: string; unit: string; rank: number; value: number }[];
}

export interface OpRole {
  name: string;
  slots: number | null;
}

export interface NewOperation {
  title: string;
  description: string;
  startsAt: string;
  endsAt: string;
  roles: OpRole[];
}

export interface Operation extends NewOperation {
  id: string;
  cancelled: boolean;
  channelId: string | null;
  messageId: string | null;
  eventId: string | null;
  signups: { discordId: string; name: string; role: string; ship: string | null }[];
}

/** `reason` is the server's own explanation, set when the request itself was the problem. */
export class OrgServerError extends Error {
  constructor(readonly status: number, path: string, readonly reason: string | null) {
    super(`Org server responded with ${status} for ${path}${reason ? `: ${reason}` : ''}`);
  }
}

// The admin token also works when the org no longer accepts the shared one.
const get = <T>(path: string) => request<T>('GET', path, config.orgServerAdminToken ?? config.orgServerAuthToken);
const asAdmin = <T>(method: string, path: string, body?: object) => request<T>(method, path, config.orgServerAdminToken, body);

async function request<T>(method: string, path: string, token: string | null, body?: object): Promise<T> {
  const res = await fetch(`${config.orgServerUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body && JSON.stringify(body),
  });

  if (!res.ok) {
    const answer = (await res.json().catch(() => null)) as { error?: string } | null;
    const isTheirs = [400, 409, 410].includes(res.status);
    throw new OrgServerError(res.status, path, (isTheirs && answer?.error) || null);
  }

  return res.json() as Promise<T>;
}

export function fetchClanStats(period: StatsPeriod): Promise<ClanStats> {
  return get<ClanStats>(`/api/stats/clan?period=${period}`);
}

export function fetchLeaderboard(metric: string, period: StatsPeriod): Promise<Leaderboard> {
  return get<Leaderboard>(`/api/leaderboard/${metric}?period=${period}&limit=10`);
}

export function fetchFleet(): Promise<FleetShip[]> {
  return get<FleetShip[]>('/api/members/ships');
}

export function fetchBlueprints(): Promise<BlueprintEntry[]> {
  return get<BlueprintEntry[]>('/api/blueprints');
}

export async function pollPosts(channels: BotChannel[]): Promise<AutomaticPost[]> {
  return (await asAdmin<{ posts: AutomaticPost[] }>('POST', '/api/discord/poll', { channels })).posts;
}

export async function confirmPosted(ids: number[]): Promise<void> {
  await asAdmin('POST', '/api/discord/posted', { ids });
}

export const fetchMembers = () => asAdmin<Member[]>('GET', '/api/members?status=all&limit=500');
export const fetchRequests = () => asAdmin<MemberRequest[]>('GET', '/api/requests');

export const setMemberStatus = (id: string, status: 'approved' | 'rejected') =>
  asAdmin('PATCH', `/api/members/${id}/status`, { status });

/** Returns null if someone else already decided. */
export const decideRequest = (kind: MemberRequest['kind'], id: string, approve: boolean) =>
  asAdmin<{ username: string }>('POST', `/api/requests/${kind}/${id}`, { approve }).catch(nullOn(409));

export const requestLink = (discordId: string, discordName: string, username: string) =>
  asAdmin<{ result: 'requested' | 'already_linked' | 'taken' | 'rejected'; username: string }>(
    'POST', '/api/discord/links', { discordId, discordName, username });

/** The member this Discord user is linked to, or null. */
export const fetchLinkedMember = (discordId: string) =>
  asAdmin<LinkedMember>('GET', `/api/discord/members/${discordId}`).catch(nullOn(404));

export const createToken = (memberId: string) =>
  asAdmin<{ token: string; replaced: boolean }>('POST', `/api/members/${memberId}/token`);

export const fetchOps = () => get<Operation[]>('/api/ops');
export const createOp = (op: NewOperation) => asAdmin<Operation>('POST', '/api/ops', op);
export const cancelOp = (id: string) => asAdmin<Operation>('POST', `/api/ops/${id}/cancel`);
export const saveOpPost = (id: string, post: { channelId: string; messageId: string; eventId: string | null }) =>
  asAdmin<Operation>('PATCH', `/api/ops/${id}`, post);

export const joinOp = (id: string, discordId: string, name: string, roleIndex: number) =>
  asAdmin<Operation>('PUT', `/api/ops/${id}/signups/${discordId}`, { name, roleIndex });
export const leaveOp = (id: string, discordId: string) => asAdmin<Operation>('DELETE', `/api/ops/${id}/signups/${discordId}`);
export const setOpShip = (id: string, discordId: string, ship: string | null) =>
  asAdmin<Operation>('PUT', `/api/ops/${id}/signups/${discordId}/ship`, { ship });

function nullOn(status: number) {
  return (err: unknown): null => {
    if (err instanceof OrgServerError && err.status === status) return null;
    throw err;
  };
}
