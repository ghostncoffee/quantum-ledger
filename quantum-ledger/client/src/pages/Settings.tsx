import { useQuery } from '@tanstack/react-query';
import { GameLogSettings } from '@/components/GameLogSettings';
import { NameSettings } from '@/components/NameSettings';
import { OrgSyncSettings } from '@/components/OrgSyncSettings';
import { TelemetrySettings } from '@/components/TelemetrySettings';
import { UpdateSettings } from '@/components/UpdateSettings';
import { WipeSettings } from '@/components/WipeSettings';
import { settingsApi } from '@/lib/api';

export function Settings() {
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: settingsApi.get });

  return (
    <div className="space-y-4 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-100">Settings</h1>
        <p className="text-sm text-slate-500 mt-0.5">Connect Quantum Ledger to your game and your org</p>
      </div>
      <NameSettings settings={settings} />
      <GameLogSettings settings={settings} />
      <TelemetrySettings settings={settings} />
      <OrgSyncSettings settings={settings} />
      <WipeSettings />
      <UpdateSettings settings={settings} />
    </div>
  );
}
