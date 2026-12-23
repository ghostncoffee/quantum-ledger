import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BackupSettings } from '@/components/BackupSettings';
import { DeleteDataSettings } from '@/components/DeleteDataSettings';
import { GameLogSettings } from '@/components/GameLogSettings';
import { NameSettings } from '@/components/NameSettings';
import { OrgSyncSettings } from '@/components/OrgSyncSettings';
import { TelemetrySettings } from '@/components/TelemetrySettings';
import { SellPriceSettings } from '@/components/SellPriceSettings';
import { UpdateSettings } from '@/components/UpdateSettings';
import { WipeSettings } from '@/components/WipeSettings';
import { settingsApi } from '@/lib/api';

export function Settings() {
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: settingsApi.get });
  const { hash } = useLocation();

  // Links elsewhere in the app can point to one section.
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);

  return (
    <div className="space-y-4 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-100">Settings</h1>
        <p className="text-sm text-slate-500 mt-0.5">Everything here is optional. The app works without changing anything.</p>
      </div>
      <NameSettings settings={settings} />
      <GameLogSettings settings={settings} />
      <OrgSyncSettings settings={settings} />
      <TelemetrySettings settings={settings} />
      <SellPriceSettings settings={settings} />
      <WipeSettings />
      <BackupSettings />
      <UpdateSettings settings={settings} />
      <DeleteDataSettings />
    </div>
  );
}
