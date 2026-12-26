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
  owners: { username: string; count: number }[];
}

export interface BlueprintEntry {
  product_name: string;
  category: string;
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

export interface BotReport {
  problem: string | null;
  inviteUrl: string;
  guilds: { id: string; name: string; roles: { id: string; name: string }[] }[];
  channels: BotChannel[];
}

export interface WeeklySummary extends ClanStats {
  blueprintCount: number;
  leaders: { metric: string; unit: string; username: string; value: number }[];
  sharing?: Sharing;
}

/** What the org collects from members. Servers before 2.3 don't say, and collect everything. */
export interface Sharing { activity: boolean; blueprints: boolean; ships: boolean }

export type PostCategory = 'summary' | 'blueprints' | 'approvals';

export interface PostSetting {
  enabled: boolean;
  channelId: string | null;
}

export interface OrgSettings {
  clanName: string;
  personalTokensOnly: string; // 'true' or 'false', like the next one
  anonymousFleet: string;
  anonymousFleetMembers: number; // how many have it on themselves
  shareActivity?: string; // 'false' while the org doesn't collect it. Missing before 2.3, like the next two
  shareBlueprints?: string;
  shareShips?: string;
}

export type AutomaticPost = { channelId: string; ids: number[] } & (
  | { category: 'summary'; items: WeeklySummary[] }
  | { category: 'blueprints'; items: { username: string; blueprints: string[] }[] }
  | { category: 'approvals'; items: MemberRequest[] }
  | { category: 'reminders'; items: Operation[] }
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
  /** `ships` is then empty. */
  fleetIsAnonymous: boolean;
  blueprintCount: number;
  sharing?: Sharing;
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

export type GoalActivity = 'mining' | 'refining' | 'salvage';

export interface NewGoal {
  activity: GoalActivity;
  material: string | null;
  amount: number;
  note: string;
  endsAt: string | null;
}

export interface Goal extends NewGoal {
  id: string;
  title: string;
  progress: number;
  isReached: boolean;
  isOver: boolean;
  isClosed: boolean;
  members: { username: string; amount: number }[];
  channelId: string | null;
  messageId: string | null;
}

/** `reason` is the server's own explanation, set when the request itself was the problem. */
export class OrgServerError extends Error {
  constructor(readonly status: number, path: string, readonly reason: string | null) {
    super(`Org server responded with ${status} for ${path}${reason ? `: ${reason}` : ''}`);
  }
}

const get = <T>(path: string) => request<T>('GET', path);

async function request<T>(method: string, path: string, body?: object): Promise<T> {
  const res = await fetch(`${config.orgServerUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.orgServerAdminToken}` },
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

export async function pollPosts(report: BotReport): Promise<AutomaticPost[]> {
  return (await request<{ posts: AutomaticPost[] }>('POST', '/api/discord/poll', report)).posts;
}

export async function confirmPosted(ids: number[]): Promise<void> {
  await request('POST', '/api/discord/posted', { ids });
}

export const fetchPostSettings = () =>
  get<{ posts: Record<PostCategory, PostSetting>; nextSummaryAt: string }>('/api/discord');
export const savePostSetting = (category: PostCategory, setting: PostSetting) =>
  request('PATCH', '/api/discord', { [category]: setting });
export const fetchOrgSettings = () => get<OrgSettings>('/api/settings');

const AREAS = {
  activity: ['shareActivity', 'runs or earnings'],
  blueprints: ['shareBlueprints', 'blueprints'],
  ships: ['shareShips', 'ships'],
} as const;
export const notCollected = (area: keyof Sharing) => `This org doesn't collect ${AREAS[area][1]}.`;
/** What to say when there is nothing to show: `otherwise`, unless the org turned this off. */
export const whyEmpty = async (area: keyof Sharing, otherwise: string) =>
  ((await fetchOrgSettings())[AREAS[area][0]] === 'false' ? notCollected(area) : otherwise);

export const setAnonymousFleet = (anonymousFleet: boolean) => request('PATCH', '/api/settings', { anonymousFleet });

export const fetchMembers = () => request<Member[]>('GET', '/api/members?status=all&limit=500');
export const fetchRequests = () => request<MemberRequest[]>('GET', '/api/requests');

export const setMemberStatus = (id: string, status: 'approved' | 'rejected') =>
  request('PATCH', `/api/members/${id}/status`, { status });

/** Returns null if someone else already decided. */
export const decideRequest = (kind: MemberRequest['kind'], id: string, approve: boolean) =>
  request<{ username: string }>('POST', `/api/requests/${kind}/${id}`, { approve }).catch(nullOn(409));

export const requestLink = (discordId: string, discordName: string, username: string) =>
  request<{ result: 'requested' | 'already_linked' | 'taken' | 'rejected'; username: string }>(
    'POST', '/api/discord/links', { discordId, discordName, username });

/** The member this Discord user is linked to, or null. */
export const fetchLinkedMember = (discordId: string) =>
  request<LinkedMember>('GET', `/api/discord/members/${discordId}`).catch(nullOn(404));

/** What members fill in to connect their app. The address is null until an officer has set one. */
export async function fetchServerDetails(): Promise<{ serverUrl: string | null; serverId: string }> {
  const [connection, health] = await Promise.all([
    get<{ serverUrl: string | null }>('/api/connection').catch(nullOn(404)),
    get<{ serverId: string }>('/api/health'),
  ]);
  return { serverUrl: connection?.serverUrl ?? null, serverId: health.serverId };
}

export const createToken = (memberId: string) =>
  request<{ token: string; replaced: boolean; serverId: string }>('POST', `/api/members/${memberId}/token`);

export const fetchOps = () => get<Operation[]>('/api/ops');
export const createOp = (op: NewOperation) => request<Operation>('POST', '/api/ops', op);
export const cancelOp = (id: string) => request<Operation>('POST', `/api/ops/${id}/cancel`);
export const saveOpPost = (id: string, post: { channelId: string; messageId: string; eventId: string | null }) =>
  request<Operation>('PATCH', `/api/ops/${id}`, post);

export const joinOp = (id: string, discordId: string, name: string, roleIndex: number) =>
  request<Operation>('PUT', `/api/ops/${id}/signups/${discordId}`, { name, roleIndex });
export const leaveOp = (id: string, discordId: string) => request<Operation>('DELETE', `/api/ops/${id}/signups/${discordId}`);
export const setOpShip = (id: string, discordId: string, ship: string | null) =>
  request<Operation>('PUT', `/api/ops/${id}/signups/${discordId}/ship`, { ship });

// A bot that runs separately can be newer than the server. Goals came in 2.3, and before that these are null.
export const fetchGoals = () => get<Goal[]>('/api/goals').catch(nullOn(404));
export const fetchPostedGoals = () => get<Goal[]>('/api/goals/posted').catch(nullOn(404));
export const fetchGoalMaterials = () => get<Record<GoalActivity, string[]>>('/api/goals/materials').catch(nullOn(404));
export const createGoal = (goal: NewGoal) => request<Goal>('POST', '/api/goals', goal).catch(nullOn(404));
export const closeGoal = (id: string) => request<Goal>('POST', `/api/goals/${id}/close`);
export const saveGoalPost = (id: string, post: { channelId: string; messageId: string } | null) =>
  request<Goal>('PUT', `/api/goals/${id}/post`, { post });

export const fetchWipeCounts = (wipedAt: string) =>
  get<{ counts: { blueprints: number; ships: number } }>(`/api/wipe?wipedAt=${encodeURIComponent(wipedAt)}`);
export const wipeGameData = (wipe: { wipedAt: string; blueprints: boolean; ships: boolean }) =>
  request<{ blueprints: number; ships: number }>('POST', '/api/wipe', wipe);
/** Returns what comes back, or null if there is nothing to undo. */
export const undoWipe = () => request<{ blueprints: boolean; ships: boolean }>('POST', '/api/wipe/undo').catch(nullOn(409));

function nullOn(status: number) {
  return (err: unknown): null => {
    if (err instanceof OrgServerError && err.status === status) return null;
    throw err;
  };
}
