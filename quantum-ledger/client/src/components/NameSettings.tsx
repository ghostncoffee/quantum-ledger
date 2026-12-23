import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SettingsSection } from '@/components/SettingsSection';
import { settingsApi } from '@/lib/api';

/** Saved as "clanHandle", because Org sync uses the same name. */
export function NameSettings({ settings }: { settings: any }) {
  const qc = useQueryClient();
  const savedName: string = settings?.clanHandle ?? '';
  const [name, setName] = useState('');

  useEffect(() => setName(savedName), [savedName]);

  const save = useMutation({
    meta: { showsOwnError: true },
    mutationFn: () => settingsApi.update({ inGameName: name }),
    onSuccess: (result: any) => {
      setName(result.inGameName);
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['crew'] });
    },
  });

  return (
    <SettingsSection
      title="Your in-game name"
      description="Adds you to your crew list, marked as you, so that runs show your own share."
      onSave={() => save.mutate()}
      saving={save.isPending}
      changed={name.trim() !== savedName}
      saved={save.isSuccess}
      error={save.error && ((save.error as any).response?.data?.error ?? 'Failed to save your name.')}
    >
      <div>
        <input
          type="text"
          aria-label="Your in-game name"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="Your name in Star Citizen"
          spellCheck={false}
        />
        <p className="mt-1 text-xs text-slate-500">
          {settings?.clanSyncEnabled === 'true'
            ? 'Org sync uses this name too, so your org sees you under it.'
            : 'Stays on this computer unless you turn on Org sync.'}
        </p>
      </div>
    </SettingsSection>
  );
}
