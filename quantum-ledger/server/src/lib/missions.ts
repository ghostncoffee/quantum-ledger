import { db } from '../db';

export interface MissionDetails {
  title: string | null;
  debugName: string | null;
  generator: string | null;
  contractDefinitionId: string | null;
}

const iso = (ts: number) => new Date(ts * 1000).toISOString();

function endStatus(completionType: string): string {
  if (completionType === 'Complete') return 'complete';
  if (completionType === 'Fail') return 'failed';
  return 'cancelled'; // Abandon, Disconnect, Deactivate
}

/**
 * The game's mission GUID is the identity: the same log can be read again on
 * every app start, imported by hand, or overlap with a backup, so every write
 * here must give the same result when repeated.
 *
 * Rejoining a server announces open contracts again with the same GUID, often
 * after an "Abandon" from leaving, so a later accept reopens the mission.
 */
export async function saveMissionAccepted(gameId: number, guid: string, ts: number, details: MissionDetails): Promise<void> {
  const at = iso(ts);
  await db.run(
    `INSERT INTO missions
       (game_id, guid, title, debug_name, generator, contract_definition_id, status, accepted_at, last_event_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
     ON CONFLICT(game_id, guid) DO UPDATE SET
       title = COALESCE(title, excluded.title),
       debug_name = COALESCE(debug_name, excluded.debug_name),
       generator = COALESCE(generator, excluded.generator),
       contract_definition_id = COALESCE(contract_definition_id, excluded.contract_definition_id),
       status = CASE WHEN status != 'complete' AND excluded.last_event_at > last_event_at THEN 'active' ELSE status END,
       ended_at = CASE WHEN status != 'complete' AND excluded.last_event_at > last_event_at THEN NULL ELSE ended_at END,
       accepted_at = MIN(accepted_at, excluded.accepted_at),
       last_event_at = MAX(last_event_at, excluded.last_event_at)`,
    [gameId, guid, details.title, details.debugName, details.generator, details.contractDefinitionId, at, at]
  );
}

/** Fills in the contract's internal details when its marker is logged after the accept. */
export async function saveMissionMarker(gameId: number, guid: string, details: Omit<MissionDetails, 'title'>): Promise<void> {
  await db.run(
    `UPDATE missions SET debug_name = ?, generator = ?, contract_definition_id = ?
     WHERE game_id = ? AND guid = ? AND debug_name IS NULL`,
    [details.debugName, details.generator, details.contractDefinitionId, gameId, guid]
  );
}

/** Ends a mission the player accepted. Ends of unknown missions are ignored. */
export async function saveMissionEnded(gameId: number, guid: string, ts: number, completionType: string): Promise<void> {
  const at = iso(ts);
  const status = endStatus(completionType);
  await db.run(
    `UPDATE missions SET status = ?, ended_at = ?, last_event_at = MAX(last_event_at, ?)
     WHERE game_id = ? AND guid = ? AND status != 'complete' AND (? = 'complete' OR ? >= last_event_at)`,
    [status, at, at, gameId, guid, status, at]
  );
}
