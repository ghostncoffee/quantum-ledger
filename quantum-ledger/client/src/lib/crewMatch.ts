export interface CrewRow { id: number; name: string; game_handle?: string | null }

const MIN_SIMILARITY = 0.75;
// Shorter names are one or two edits away from almost anything.
const MIN_LENGTH = 4;

const lower = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
const normalize = (s: string | null | undefined) =>
  (s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

/** 0 to 1. Returns 0 for anything too different to suggest. */
export function nameSimilarity(first: string | null | undefined, second: string | null | undefined): number {
  const a = normalize(first);
  const b = normalize(second);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (Math.min(a.length, b.length) < MIN_LENGTH) return 0;
  // Covers org tags, e.g. "Alpha" and "NXRT_Alpha".
  if (a.includes(b) || b.includes(a)) return 0.9;
  // "Pilot01" and "Pilot02" are different people, not a typo.
  if (a.replace(/\D/g, '') !== b.replace(/\D/g, '')) return 0;
  const score = 1 - editDistance(a, b) / Math.max(a.length, b.length);
  return score >= MIN_SIMILARITY ? score : 0;
}

/**
 * Org members who aren't in the local crew list yet, each with the crew member they
 * most resemble, if any. A crew member is suggested at most once.
 */
export function matchOrgMembers<T extends CrewRow>(usernames: string[], crew: T[]): Array<{ username: string; suggestion: T | null }> {
  const orgNames = new Set(usernames.map(lower));
  const crewNames = new Set(crew.flatMap(c => [lower(c.name), lower(c.game_handle)]));
  const missing = usernames.filter(u => u && !crewNames.has(lower(u)));
  const unlinked = crew.filter(c => !orgNames.has(lower(c.name)) && !orgNames.has(lower(c.game_handle)));

  const pairs = missing
    .flatMap(username => unlinked.map(c => ({
      username,
      crew: c,
      score: Math.max(nameSimilarity(username, c.name), nameSimilarity(username, c.game_handle)),
    })))
    .filter(p => p.score > 0)
    .sort((x, y) => y.score - x.score);

  const suggestions = new Map<string, T>();
  const used = new Set<number>();
  for (const p of pairs) {
    if (suggestions.has(p.username) || used.has(p.crew.id)) continue;
    suggestions.set(p.username, p.crew);
    used.add(p.crew.id);
  }
  return missing.map(username => ({ username, suggestion: suggestions.get(username) ?? null }));
}
