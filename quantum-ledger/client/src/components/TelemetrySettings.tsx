import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SettingsSection } from '@/components/SettingsSection';
import { Field } from '@/components/ui/Field';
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
  const { state, testVersion } = useTelemetry();
  const [enabled, setEnabled] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const savedEnabled = settings?.telemetryEnabled === 'true';
  const hasPassphrase = settings?.telemetryPassphraseSet === 'true';

  useEffect(() => setEnabled(savedEnabled), [savedEnabled]);

  const save = useMutation({
    meta: { showsOwnError: true },
    mutationFn: () => settingsApi.update({ telemetryEnabled: enabled, telemetryPassphrase: passphrase }),
    onSuccess: () => {
      setPassphrase('');
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['telemetry'] });
    },
  });
  const statusText = state === 'connected' && testVersion
    ? `Connected to ${testVersion}, a test version. Nothing from it is used.`
    : STATUS_TEXT[state];
  const isProblem = state === 'bad_passphrase' || state === 'error';

  return (
    <SettingsSection
      title="Game telemetry"
      isOn={savedEnabled}
      description="Read your aUEC balance, location and ship from Star Citizen while you play, to fill in locations, track what each run earns and spends, and offer to start mining and salvage runs."
      toggle={{ label: 'Read telemetry from the game', checked: enabled, onChange: setEnabled }}
      onSave={() => save.mutate()}
      saving={save.isPending}
      changed={enabled !== savedEnabled || passphrase !== ''}
      saved={save.isSuccess}
      error={save.error && ((save.error as any).response?.data?.error ?? 'Failed to save game telemetry settings.')}
      status={statusText && <span className={isProblem ? 'text-red-400' : 'text-slate-400'}>{statusText}</span>}
    >
      <Field
        label="Passphrase"
        hint="In the game, open Options, then Comms, FOIP, VR & Head Tracking. Set Game Telemetry to Yes and copy the Game Telemetry Passphrase."
      >
        <input
          type="password"
          value={passphrase}
          onChange={e => setPassphrase(e.target.value)}
          placeholder={hasPassphrase ? 'Saved. Leave blank to keep it' : "Copied from the game's options"}
          autoComplete="off"
        />
      </Field>
      <p className="text-xs text-slate-500">
        The app only reads. It never sends actions to the game. What it reads stays on this computer,
        and org sync leaves out check-in and refinery locations. This feature is unofficial, and
        Roberts Space Industries and Cloud Imperium Games do not endorse or support it.
      </p>
    </SettingsSection>
  );
}
