import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SettingsSection } from '@/components/SettingsSection';
import { Field } from '@/components/ui/Field';
import { settingsApi } from '@/lib/api';

export function GameLogSettings({ settings }: { settings: any }) {
  const qc = useQueryClient();
  const savedPath: string = settings?.logPath ?? '';
  const [logPath, setLogPath] = useState('');

  useEffect(() => setLogPath(savedPath), [savedPath]);

  const save = useMutation({
    meta: { showsOwnError: true },
    mutationFn: () => settingsApi.update({ logPath }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });

  return (
    <SettingsSection
      title="Game log"
      description="Quantum Ledger watches the Star Citizen Game.log file and saves your blueprints and missions as you play."
      onSave={() => save.mutate()}
      saving={save.isPending}
      changed={logPath !== savedPath}
      saved={save.isSuccess}
      error={save.error && ((save.error as any).response?.data?.error ?? 'Failed to save the game log location.')}
    >
      <Field
        label="Location"
        hint="The Star Citizen folder, the LIVE folder or Game.log itself. Leave it blank to check the usual install folder."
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
