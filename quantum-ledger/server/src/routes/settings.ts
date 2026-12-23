import express from 'express';
import { db } from '../db';
import { updateOwnCrewEntry } from '../lib/ownCrewEntry';
import { startLogMonitor, stopLogMonitor } from '../lib/logMonitor';
import { applyTelemetrySettings } from '../lib/telemetryMonitor';
import {
  testClanConnection, syncBlueprintsBatch, queueHangarSync, usesFleetCode, leaveAnonymousFleet, forgetUnsentUploads,
} from '../lib/clanSync';
import { isPublicHttp } from '../lib/publicHttp';

const router = express.Router();

/**
 * Pushes all locally-stored blueprints and vehicles to the clan server immediately
 * after a successful connection is established. Fire-and-forget — called after the
 * response is already sent so it never blocks or fails the settings save.
 */
async function pushInitialData(serverUrl: string): Promise<void> {
  try {
    // Blueprints — find the Star Citizen game record first
    const scGame = await db.get("SELECT id FROM games WHERE name = 'Star Citizen' LIMIT 1");
    if (scGame?.id) {
      const bpRows = await db.all(
        'SELECT product_name, mission_trigger, discovered_at FROM blueprints WHERE game_id = ?',
        [scGame.id],
      ) as Array<{ product_name: string; mission_trigger: string | null; discovered_at: string | null }>;

      if (bpRows.length > 0) {
        await syncBlueprintsBatch(bpRows);
        console.log(`[clan-sync] Initial push: ${bpRows.length} blueprint(s) for ${serverUrl}`);
      }

      // Vehicles / hangar
      const vehicle = await db.get('SELECT id FROM vehicles WHERE game_id = ? LIMIT 1', [scGame.id]);
      if (vehicle || await usesFleetCode()) await queueHangarSync(scGame.id);
    }
  } catch (err) {
    console.error('[clan-sync] Initial push failed', err);
  }
}

router.get('/', async (_req, res) => {
  try {
    const rows = await db.all('SELECT key, value FROM settings');
    const settings = rows.reduce((acc: Record<string, string>, row: any) => {
      acc[row.key] = row.value;
      return acc;
    }, {});

    // Never return the raw clan-sync auth token — only whether one is set.
    settings.clanAuthTokenSet = settings.clanAuthToken ? 'true' : 'false';
    delete settings.clanAuthToken;
    delete settings.clanFleetCode;
    settings.telemetryPassphraseSet = settings.telemetryPassphrase ? 'true' : 'false';
    delete settings.telemetryPassphrase;

    res.json(settings);
  } catch (err) {
    console.error('[settings GET]', err);
    res.status(500).json({ error: 'Failed to read settings' });
  }
});

const CLAN_SYNC_BODY_KEYS = ['clanSyncEnabled', 'clanHandle', 'clanServerUrl', 'clanAuthToken', 'clanAnonymousFleet'];

router.put('/', async (req, res) => {
  try {
    const body = req.body ?? {};

    if (CLAN_SYNC_BODY_KEYS.some(key => key in body)) {
      const handle = String(body.clanHandle ?? '').trim();
      const serverUrl = String(body.clanServerUrl ?? '').trim().replace(/\/+$/, '');
      let serverId: string = (await db.get("SELECT value FROM settings WHERE key = 'clanServerId'"))?.value ?? '';
      let orgName: string | null = null;
      const enabled = Boolean(body.clanSyncEnabled);
      const saved = async (key: string) => (await db.get('SELECT value FROM settings WHERE key = ?', [key]))?.value;
      const anonymousFleet = 'clanAnonymousFleet' in body ? Boolean(body.clanAnonymousFleet) : await saved('clanAnonymousFleet') === 'true';

      // The client never gets the real token back (see GET handler), so an
      // empty/omitted value here means "keep the existing token".
      let authToken = String(body.clanAuthToken ?? '').trim();
      if (!authToken) {
        authToken = await saved('clanAuthToken') ?? '';
      }

      if (enabled) {
        const missing = [!serverUrl && 'the Server URL', !authToken && 'the Auth token', !handle && 'your handle'].filter(Boolean);
        if (missing.length) {
          return res.status(400).json({ error: `Still missing: ${missing.join(', ')}` });
        }
        // Asks once, before the token goes out. A connection that is already in use isn't asked about.
        if (isPublicHttp(serverUrl) && body.clanAllowUnencrypted !== true
          && (await saved('clanSyncEnabled') !== 'true' || await saved('clanServerUrl') !== serverUrl)) {
          return res.status(400).json({ error: "Not connected. This address isn't encrypted", unencrypted: true });
        }
        const test = await testClanConnection(serverUrl, authToken, anonymousFleet);
        if (!test.ok) {
          return res.status(400).json({ error: test.error });
        }
        ({ serverId, orgName } = test);
      }

      const previousServerId = await saved('clanServerId');
      if (!enabled || serverId !== previousServerId) await leaveAnonymousFleet({ forNewServer: serverId !== previousServerId });
      if (previousServerId !== serverId) await forgetUnsentUploads(); // also what came in while the last org was being left

      for (const [key, value] of [
        ['clanSyncEnabled', enabled ? 'true' : 'false'],
        ['clanHandle', handle],
        ['clanServerUrl', serverUrl],
        ['clanServerId', serverId],
        ['clanAuthToken', authToken],
        ['clanAnonymousFleet', String(anonymousFleet)],
      ]) {
        await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [key, value]);
      }

      await updateOwnCrewEntry();

      // Fire-and-forget initial push of all existing blueprints and vehicles
      if (enabled) {
        void pushInitialData(serverUrl);
      }

      return res.json({
        success: true,
        clanSyncEnabled: enabled,
        clanHandle: handle,
        clanServerUrl: serverUrl,
        orgName,
        clanAuthTokenSet: Boolean(authToken),
      });
    }

    if ('inGameName' in body) {
      const name = String(body.inGameName ?? '').trim();
      const saved = async (key: string) => (await db.get('SELECT value FROM settings WHERE key = ?', [key]))?.value;
      const syncing = await saved('clanSyncEnabled') === 'true';
      if (!name && syncing) {
        return res.status(400).json({ error: 'Org sync needs your name. Turn it off first if you want to remove it' });
      }
      await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['clanHandle', name]);
      await updateOwnCrewEntry();
      // The org knows members by name, so it needs everything under the new one.
      if (syncing) void pushInitialData(await saved('clanServerUrl'));
      return res.json({ success: true, inGameName: name });
    }

    if ('telemetryEnabled' in body) {
      const enabled = Boolean(body.telemetryEnabled);
      // As with the clan token, blank means "keep the saved one".
      let passphrase = String(body.telemetryPassphrase ?? '').trim();
      if (!passphrase) {
        const existing = await db.get('SELECT value FROM settings WHERE key = ?', ['telemetryPassphrase']);
        passphrase = existing?.value ?? '';
      }
      if (enabled && !passphrase) {
        return res.status(400).json({ error: "Paste the passphrase from the game's options first" });
      }
      // The game's own limits. Anything else can't be sent as a gRPC header.
      if (!/^[\x20-\x7e]{0,128}$/.test(passphrase)) {
        return res.status(400).json({ error: "That doesn't look like a game passphrase. Copy it from the game again" });
      }
      await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['telemetryEnabled', String(enabled)]);
      await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['telemetryPassphrase', passphrase]);
      await applyTelemetrySettings();
      return res.json({ success: true });
    }

    if ('updateCheckEnabled' in body) {
      await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['updateCheckEnabled', String(Boolean(body.updateCheckEnabled))]);
      return res.json({ success: true });
    }

    if ('sellPricesEnabled' in body) {
      await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['sellPricesEnabled', String(Boolean(body.sellPricesEnabled))]);
      return res.json({ success: true });
    }

    if ('getStartedHidden' in body) {
      await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['getStartedHidden', String(Boolean(body.getStartedHidden))]);
      return res.json({ success: true });
    }

    const { logPath } = body;
    if (logPath == null) {
      return res.status(400).json({ error: 'logPath is required' });
    }

    await db.run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['logPath', String(logPath)]);

    const defaultGame = await db.get('SELECT id FROM games WHERE name = ? LIMIT 1', ['Star Citizen']);
    if (!defaultGame?.id) {
      return res.status(500).json({ error: 'Could not find Star Citizen game record' });
    }

    await startLogMonitor(defaultGame.id, String(logPath));
    res.json({ success: true, logPath: String(logPath) });
  } catch (err) {
    console.error('[settings PUT]', err);
    res.status(500).json({ error: 'Failed to save settings' });
  }
});

export default router;
