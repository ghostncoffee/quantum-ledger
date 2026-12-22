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
  | { category: 'approvals'; items: { username: string }[] }
);

const get = <T>(path: string) => request<T>(path, config.orgServerAuthToken);
const postAsAdmin = <T>(path: string, body: object) => request<T>(path, config.orgServerAdminToken, body);

async function request<T>(path: string, token: string | null, body?: object): Promise<T> {
  const res = await fetch(`${config.orgServerUrl}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body && JSON.stringify(body),
  });

  if (!res.ok) {
    throw new Error(`Org server responded with ${res.status} for ${path}`);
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
  return (await postAsAdmin<{ posts: AutomaticPost[] }>('/api/discord/poll', { channels })).posts;
}

export async function confirmPosted(ids: number[]): Promise<void> {
  await postAsAdmin('/api/discord/posted', { ids });
}
