import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useUpdate } from '@/hooks/useUpdate';
import { updatesApi } from '@/lib/api';
import { releaseUrl } from '@/lib/utils';

/** Says that a newer version is out, until the user skips it. */
export function UpdateNotice() {
  const qc = useQueryClient();
  const update = useUpdate();
  const skip = useMutation({
    mutationFn: updatesApi.skip,
    onSettled: () => qc.invalidateQueries({ queryKey: ['updates'] }),
  });

  const version = update?.version;
  if (!version || update.skipped) return null;
  return (
    <Card className="mb-4 flex flex-wrap items-center gap-2">
      <p className="min-w-[240px] flex-1 text-sm text-slate-300">
        Quantum Ledger {version} is out. You have {import.meta.env.VITE_APP_VERSION}.
      </p>
      {/* The desktop app opens this in the user's own browser. */}
      <Button size="sm" onClick={() => window.open(releaseUrl(version), '_blank', 'noreferrer')}>See the download</Button>
      <Button size="sm" variant="secondary" disabled={skip.isPending} onClick={() => skip.mutate(version)}>Skip this version</Button>
    </Card>
  );
}
