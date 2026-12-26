import { db } from '../db';

/** How many materials to offer. */
const LIMIT = 6;

// Sending ore to a refinery deletes its lines, so refined_ores keeps the ID of the last one.
const LOGGED = {
  mining: `SELECT l.id, l.material, r.game_id FROM mining_ore_lines l JOIN runs r ON r.id = l.run_id WHERE l.is_inert = 0
           UNION ALL SELECT line_id, material, game_id FROM refined_ores`,
  salvage: 'SELECT l.id, l.material, r.game_id FROM salvage_lines l JOIN runs r ON r.id = l.run_id',
};

/**
 * The materials logged most recently in the game that a run belongs to, on any of its runs.
 * They are in alphabetical order, so that the buttons don't change places after every entry.
 */
export async function recentMaterials(kind: keyof typeof LOGGED, runId: number | string): Promise<string[]> {
  // With MAX(id), SQLite takes the spelling from that same, latest line.
  const rows = await db.all(
    `SELECT TRIM(material) AS material, MAX(id) AS last FROM (${LOGGED[kind]})
     WHERE game_id = (SELECT game_id FROM runs WHERE id = ?) AND TRIM(material) <> ''
     GROUP BY LOWER(TRIM(material)) ORDER BY last DESC LIMIT ${LIMIT}`,
    [runId],
  );
  return rows.map((r: any) => r.material as string).sort((a, b) => a.localeCompare(b));
}
