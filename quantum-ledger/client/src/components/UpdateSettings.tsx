import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SettingsSection } from '@/components/SettingsSection';
import { settingsApi } from '@/lib/api';

export function UpdateSettings({ settings }: { settings: any }) {
  const qc = useQueryClient();
  // On unless the user turned it off.
  const savedEnabled = settings?.updateCheckEnabled !== 'false';
  const [enabled, setEnabled] = useState(savedEnabled);

  useEffect(() => setEnabled(savedEnabled), [savedEnabled]);

  const save = useMutation({
    meta: { showsOwnError: true },
    mutationFn: () => settingsApi.update({ updateCheckEnabled: enabled }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['updates'] });
    },
  });

  return (
    <SettingsSection
      title="New versions"
      isOn={savedEnabled}
      description="Shows a notice with a link to the download. Nothing is installed by itself."
      toggle={{ label: 'Tell me when a new version is out', checked: enabled, onChange: setEnabled }}
      onSave={() => save.mutate()}
      saving={save.isPending}
      changed={enabled !== savedEnabled}
      saved={save.isSuccess}
      error={save.error && ((save.error as any).response?.data?.error ?? 'Failed to save this setting.')}
    >
      <p className="text-xs text-slate-500">
        The app asks GitHub when it starts and once a day while it is open. It sends nothing about you or your data.
      </p>
    </SettingsSection>
  );
}
