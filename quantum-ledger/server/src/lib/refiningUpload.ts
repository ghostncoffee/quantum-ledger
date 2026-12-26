import { db } from '../db';
import { syncSession } from './clanSync';
import { REFINERY_FEES } from './totals';

interface Line { material: string; quantity: number; cost: number; run_id: number | null; is_private: number }

/**
 * Sends a finished refinery session to the org. Its ore can come from several runs, so the part of each
 * run that isn't shared is held back by itself, with its part of the fee. The station is left out,
 * because it may come from game telemetry, which RSI's terms keep on this device. Never throws.
 */
export async function syncRefining(sessionId: number): Promise<void> {
  try {
    const session = await db.get('SELECT method, total_cost, created_at FROM refinery_sessions WHERE id = ?', [sessionId]);
    if (!session) return;
    const lines: Line[] = await db.all(
      `SELECT f.output_material AS material, rj.output_quantity AS quantity, f.session_part AS cost, f.run_id, COALESCE(r.org_sync = 0, 0) AS is_private
       FROM ${REFINERY_FEES} f JOIN refining_jobs rj ON rj.id = f.id LEFT JOIN runs r ON r.id = f.run_id
       WHERE f.session_id = ? ORDER BY rj.id`,
      [sessionId],
    );
    const send = (part: Line[], totalCost: number | null, runId: number | null, suffix: string) => syncSession({
      session_type: 'refining',
      occurred_at: new Date().toISOString(),
      data: {
        entry_id: `refining:${sessionId}:${session.created_at}${suffix}`, // finishing it again replaces it in org goals
        method: session.method ?? null,
        total_cost: totalCost,
        outputs: part.filter(l => l.quantity > 0).map(({ material, quantity }) => ({ material, quantity })),
      },
    }, { runId, entry: `refining:${sessionId}:${suffix}` });

    const runs = [...new Set(lines.map(l => l.run_id))];
    if (runs.length <= 1 || !lines.some(l => l.is_private)) {
      // With one run, it is held back as a whole if the player stops sharing the run before it is sent.
      await send(lines, session.total_cost ?? null, runs.length === 1 ? runs[0] : null, '');
      return;
    }
    const cost = (part: Line[]) => Math.round(part.reduce((sum, l) => sum + l.cost, 0));
    const shared = lines.filter(l => !l.is_private);
    if (shared.some(l => l.quantity > 0)) await send(shared, cost(shared), null, '');
    for (const runId of new Set(lines.filter(l => l.is_private).map(l => l.run_id))) {
      const part = lines.filter(l => l.run_id === runId);
      if (part.some(l => l.quantity > 0)) await send(part, cost(part), runId, `:run${runId}`);
    }
  } catch (err) {
    console.error('[clan-sync] could not send a refinery session', err);
  }
}
