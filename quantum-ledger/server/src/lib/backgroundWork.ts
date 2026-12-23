import { db } from '../db';
import { startUploadRetry, stopUploadRetry } from './clanSync';
import { startLogMonitor, stopLogMonitor } from './logMonitor';
import { applyTelemetrySettings, stopTelemetry } from './telemetryMonitor';

/** Starts everything that runs by itself: reading Game.log, game telemetry and retries of org sync. */
export async function startBackgroundWork(): Promise<void> {
  // The default Star Citizen game, and the path saved in settings
  try {
    const defaultGame = await db.get('SELECT id FROM games WHERE name = ? LIMIT 1', ['Star Citizen']);
    const setting = await db.get('SELECT value FROM settings WHERE key = ?', ['logPath']);
    if (defaultGame) await startLogMonitor(defaultGame.id, setting?.value ?? undefined);
  } catch (err) {
    console.error('[server] Failed to start log monitor:', err);
  }

  try {
    await applyTelemetrySettings();
  } catch (err) {
    console.error('[server] Failed to start game telemetry:', err);
  }

  startUploadRetry();
}

export function stopBackgroundWork(): void {
  stopLogMonitor();
  stopTelemetry();
  stopUploadRetry();
}
