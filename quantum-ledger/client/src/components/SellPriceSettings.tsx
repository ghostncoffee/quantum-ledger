import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SettingsSection } from '@/components/SettingsSection';
import { settingsApi } from '@/lib/api';

export function SellPriceSettings({ settings }: { settings: any }) {
  const qc = useQueryClient();
  // On unless the user turned it off.
  const savedEnabled = settings?.sellPricesEnabled !== 'false';
  const [enabled, setEnabled] = useState(savedEnabled);

  useEffect(() => setEnabled(savedEnabled), [savedEnabled]);

  const save = useMutation({
    meta: { showsOwnError: true },
    mutationFn: () => settingsApi.update({ sellPricesEnabled: enabled }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['sell-prices'] });
    },
  });

  return (
    <SettingsSection
      title="Sell prices"
      isOn={savedEnabled}
      description="Suggests a price and the best place to sell when you record a sale, and shows what your inventory would sell for."
      toggle={{ label: 'Show sell prices from UEX', checked: enabled, onChange: setEnabled }}
      onSave={() => save.mutate()}
      saving={save.isPending}
      changed={enabled !== savedEnabled}
      saved={save.isSuccess}
      error={save.error && ((save.error as any).response?.data?.error ?? 'Failed to save this setting.')}
    >
      <p className="text-xs text-slate-500">
        Players report these prices, so they can be outdated. The app downloads the whole price list from uexcorp.space
        when you fill in a sale, open Inventory, or compare refinery jobs with ore you haven't sold yet, at most once every 3 hours. It sends nothing about you or what you have.
      </p>
    </SettingsSection>
  );
}
