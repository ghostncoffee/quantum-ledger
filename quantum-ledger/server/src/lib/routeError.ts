import { Response } from 'express';

/** Why a delete was refused, for records that others still refer to. Keyed by method and router. */
const STILL_IN_USE: Record<string, string> = {
  'DELETE /api/crew': "This crew member is on a run or contract, so they can't be deleted.",
  'DELETE /api/vehicles': "This vehicle was used on a run, so it can't be deleted.",
  // The import replaces every vehicle not marked in-game, which fails before anything is changed.
  'POST /api/vehicles': "One of the ships it would replace was used on a run, so the list can't be replaced. Nothing was changed.",
  'DELETE /api/runs': "This run can't be deleted, because sales, inventory changes or ledger entries still refer to it.",
  'DELETE /api/mining': "This can't be deleted, because a sale is recorded against its refining job.",
};

/**
 * Logs the real error to the console and returns a message that is safe to show the user.
 * Prevents internal DB details (table names, column names) leaking to the renderer.
 */
export function routeError(res: Response, e: unknown): void {
  console.error('[route error]', e);
  if ((e as { code?: unknown } | null)?.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
    const reason = STILL_IN_USE[`${res.req.method} ${res.req.baseUrl}`];
    res.status(409).json({ error: reason ?? 'Something this refers to no longer exists. Reopen the page and try again.' });
    return;
  }
  res.status(500).json({ error: 'Something went wrong in Quantum Ledger. Try again, and restart the app if it keeps happening.' });
}
