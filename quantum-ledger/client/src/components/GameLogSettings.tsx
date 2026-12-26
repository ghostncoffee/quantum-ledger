import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SettingsSection } from '@/components/SettingsSection';
import { Field } from '@/components/ui/Field';
import { useLogStatus } from '@/hooks/useLogStatus';
import { settingsApi, type LogStatus } from '@/lib/api';

function statusText(status: LogStatus): string {
  if (!status.path) return 'No Game.log found yet. It appears once you start Star Citizen.';
  if (status.environment === 'LIVE') return `Reading the LIVE log at ${status.path}`;
  if (status.environment) return `The log at ${status.path} is from ${status.environment}, a test version. Nothing from it is saved.`;
  return `The log at ${status.path} doesn't say which version of the game wrote it. Nothing from it is saved.`;
}

export function GameLogSettings({ settings }: { settings: any }) {
  const qc = useQueryClient();
  const status = useLogStatus();
  const savedPath: string = settings?.logPath ?? '';
  const [logPath, setLogPath] = useState('');

  useEffect(() => setLogPath(savedPath), [savedPath]);

  const save = useMutation({
    meta: { showsOwnError: true },
    mutationFn: () => settingsApi.update({ logPath }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['missions'] });
    },
  });

  return (
    <SettingsSection
      title="Game log"
      description="This works by itself for most people. Quantum Ledger watches the Star Citizen Game.log file and saves your blueprints, missions and cargo trades as you play LIVE. It also adds blueprints from the old logs the game keeps. Test versions such as PTU are left out."
      onSave={() => save.mutate()}
      saving={save.isPending}
      changed={logPath !== savedPath}
      saved={save.isSuccess}
      error={save.error && ((save.error as any).response?.data?.error ?? 'Failed to save the game log location.')}
      status={status && <span className={status.environment === 'LIVE' ? 'text-slate-400' : 'text-amber-400'}>{statusText(status)}</span>}
    >
      <Field
        label="Location"
        hint="The Star Citizen folder, the LIVE folder or Game.log itself. Leave it blank unless the app can't find your game."
      >
        <input
          type="text"
          value={logPath}
          onChange={e => setLogPath(e.target.value)}
          placeholder={'C:\\Program Files\\Roberts Space Industries\\StarCitizen'}
        />
      </Field>
    </SettingsSection>
  );
}
