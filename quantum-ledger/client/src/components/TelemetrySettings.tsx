import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { useTelemetry } from '@/hooks/useTelemetry';
import { settingsApi } from '@/lib/api';

const STATUS_TEXT = {
  off: '',
  waiting: 'Waiting for the game. Start Star Citizen with Game Telemetry turned on.',
  connected: 'Connected to the game.',
  bad_passphrase: 'The game refused this passphrase. Copy it from the game again and save.',
  error: "The game answered in a way this version doesn't understand. Check for a Quantum Ledger update.",
} as const;

export function TelemetrySettings({ settings }: { settings: any }) {
  const qc = useQueryClient();
  const { state } = useTelemetry();
  const [enabled, setEnabled] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const savedEnabled = settings?.telemetryEnabled === 'true';
  const hasPassphrase = settings?.telemetryPassphraseSet === 'true';

  useEffect(() => setEnabled(savedEnabled), [savedEnabled]);

  const save = useMutation({
    mutationFn: () => settingsApi.update({ telemetryEnabled: enabled, telemetryPassphrase: passphrase }),
    onSuccess: () => {
      setPassphrase('');
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['telemetry'] });
    },
  });
  const error = (save.error as any)?.response?.data?.error ?? (save.error ? 'Failed to save game telemetry settings.' : null);
  const isProblem = state === 'bad_passphrase' || state === 'error';

  return (
    <Card>
      <CardHeader><CardTitle>Game telemetry</CardTitle></CardHeader>
      <div className="p-4 space-y-4 text-sm text-slate-300">
        <p>
          Optionally read your aUEC balance and current location from Star Citizen while you play.
          The app fills in locations, records your balance when a run starts and ends, and asks about
          money that moves in between.
        </p>
        <p>
          In the game, open Options, then Comms, FOIP, VR &amp; Head Tracking. Set Game Telemetry to
          Yes and copy the Game Telemetry Passphrase.
        </p>
        <div className="space-y-2">
          <label htmlFor="telemetry-passphrase" className="block text-xs uppercase tracking-[0.18em] text-slate-500">Passphrase</label>
          <input
            id="telemetry-passphrase"
            type="password"
            value={passphrase}
            onChange={e => setPassphrase(e.target.value)}
            placeholder={hasPassphrase ? 'Passphrase saved — leave blank to keep it' : "Copied from the game's options"}
            autoComplete="off"
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-200 font-mono"
          />
        </div>
        <label className="flex items-center gap-2.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={enabled}
            onChange={e => setEnabled(e.target.checked)}
            className="w-3.5 h-3.5 cursor-pointer accent-blue-500"
          />
          <span className="text-sm text-slate-300">Read telemetry from the game</span>
        </label>
        <div className="flex items-center gap-3">
          <Button onClick={() => save.mutate()} disabled={save.isPending || (enabled === savedEnabled && !passphrase)}>
            Save telemetry settings
          </Button>
          {error
            ? <span className="text-sm text-rose-400">{error}</span>
            : <span className={isProblem ? 'text-sm text-rose-400' : 'text-sm text-slate-400'}>{STATUS_TEXT[state]}</span>}
        </div>
        <p className="text-xs text-slate-500">
          The app only reads. It never sends actions to the game. What it reads stays on this computer,
          and locations the game filled in are left out of clan sync. This feature is unofficial, and
          Roberts Space Industries and Cloud Imperium Games do not endorse or support it.
        </p>
      </div>
    </Card>
  );
}
