import { db } from '../db';

/** The name the user's crew entry was last set from. A deleted entry only comes back with a new name. */
const CREW_NAME_KEY = 'crewEntryName';

const same = (a: string | null | undefined, b: string | null | undefined) => {
  const plain = (s: string | null | undefined) => (s ?? '').trim().replace(/^@/, '').toLowerCase();
  return plain(a) !== '' && plain(a) === plain(b);
};

/**
 * Keeps the user in their own crew list, under the in-game name from Settings (`clanHandle`).
 * Uses the entry they already have, so that its history stays, and only adds one if there is none.
 */
export async function updateOwnCrewEntry(): Promise<void> {
  const setting = async (key: string): Promise<string> =>
    (await db.get('SELECT value FROM settings WHERE key = ?', [key]))?.value ?? '';
  const name = (await setting('clanHandle')).trim();
  const previous = await setting(CREW_NAME_KEY);
  if (!name) {
    // Entering the same name again later should work, also for a deleted entry.
    await db.run('DELETE FROM settings WHERE key = ?', [CREW_NAME_KEY]);
    return;
  }
  if (name === previous) return;

  const game = await db.get("SELECT id FROM games WHERE name = 'Star Citizen' LIMIT 1");
  if (!game) return;

  const crew = await db.all('SELECT * FROM crew_members WHERE game_id = ? OR game_id IS NULL ORDER BY id', [game.id]);
  const find = (wanted: string) => crew.find(c => same(c.game_handle, wanted)) ?? crew.find(c => same(c.name, wanted));
  const marked = crew.find(c => c.is_player);
  const withName = find(name);
  const own = marked ?? withName ?? find(previous);

  const remember = { sql: 'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', args: [CREW_NAME_KEY, name] };
  const unmark = { sql: 'UPDATE crew_members SET is_player = 0', args: [] };
  if (!own) {
    await db.batch([
      unmark,
      { sql: 'INSERT INTO crew_members (name, game_handle, game_id, is_player) VALUES (?, ?, ?, 1)', args: [name, name, game.id] },
      remember,
    ]);
  } else if (withName && withName.id !== own.id) {
    // Someone else in the list already has this name. Both may have history, so neither is changed.
    await db.batch([remember]);
  } else {
    // An entry called something else than its handle keeps that name.
    const newName = same(own.name, previous) || same(own.name, own.game_handle) ? name : own.name;
    await db.batch([
      unmark,
      {
        sql: 'UPDATE crew_members SET name = ?, game_handle = ?, game_id = ?, is_player = 1 WHERE id = ?',
        args: [newName, name, game.id, own.id],
      },
      remember,
    ]);
  }
}
