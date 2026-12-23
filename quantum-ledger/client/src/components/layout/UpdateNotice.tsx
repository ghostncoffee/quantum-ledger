import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useInstallUpdate, useUpdate } from '@/hooks/useUpdate';
import { updatesApi } from '@/lib/api';
import { releaseUrl } from '@/lib/utils';

const RESTART_AFTER_SECONDS = 10;

/** Whether the user may be filling something in that a restart would throw away. */
const isTyping = () =>
  document.querySelector('[role="dialog"]') !== null ||
  document.activeElement?.matches('input, textarea, select') === true;

/** Says that a newer version is out, until the user skips it, and shows how installing it is going. */
export function UpdateNotice() {
  const qc = useQueryClient();
  const update = useUpdate();
  const install = useInstallUpdate();
  const skip = useMutation({
    mutationFn: updatesApi.skip,
    onSettled: () => qc.invalidateQueries({ queryKey: ['updates'] }),
  });

  const version = update?.version;
  if (!version || (update.skipped && update.state === 'idle')) return null;

  // The desktop app opens links in the user's own browser.
  const open = (url: string) => window.open(url, '_blank', 'noreferrer');
  const whatsNew = <Button size="sm" variant="secondary" onClick={() => open(releaseUrl(version))}>What's new</Button>;

  if (update.state === 'downloading') {
    return (
      <Card className="mb-4 space-y-2">
        <p className="text-sm text-slate-300">Downloading Quantum Ledger {version}: {update.percent}%. You can keep using the app.</p>
        <div className="h-1.5 overflow-hidden rounded-full bg-[#1e2d4f]">
          <div className="h-full bg-blue-500 transition-all" style={{ width: `${update.percent}%` }} />
        </div>
      </Card>
    );
  }
  if (update.state === 'ready') return <RestartNotice version={version} activeRun={update.activeRun} />;

  const failed = update.state === 'failed';
  return (
    <Card className="mb-4 flex flex-wrap items-center gap-2">
      <p className="min-w-[240px] flex-1 text-sm text-slate-300">
        {failed
          ? `Quantum Ledger ${version} couldn't be downloaded or installed. Nothing has changed. Try again, or download it yourself.`
          : `Quantum Ledger ${version} is out. You have ${import.meta.env.VITE_APP_VERSION}.`}
      </p>
      {update.canInstall && (
        <Button size="sm" disabled={install.isPending} onClick={() => install.mutate()}>{failed ? 'Try again' : 'Update now'}</Button>
      )}
      {(!update.canInstall || failed) && (
        <Button size="sm" variant={failed ? 'secondary' : 'primary'} onClick={() => open(update.downloadUrl ?? releaseUrl(version))}>Download</Button>
      )}
      {whatsNew}
      {!failed && (
        <Button size="sm" variant="secondary" disabled={skip.isPending} onClick={() => skip.mutate(version)}>Skip this version</Button>
      )}
    </Card>
  );
}

/** Restarts by itself after a short countdown, unless that could get in the user's way. */
function RestartNotice({ version, activeRun }: { version: string; activeRun: boolean }) {
  const qc = useQueryClient();
  const [secondsLeft, setSecondsLeft] = useState<number | null>(() => (activeRun || isTyping() ? null : RESTART_AFTER_SECONDS));
  const restart = useMutation({
    mutationFn: updatesApi.restart,
    onError: () => qc.invalidateQueries({ queryKey: ['updates'] }),
  });
  const { mutate } = restart;

  useEffect(() => {
    if (secondsLeft === null) return;
    if (secondsLeft === 0) { mutate(); return; }
    const timer = setTimeout(() => setSecondsLeft(isTyping() ? null : secondsLeft - 1), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft, mutate]);

  if (restart.isPending || restart.isSuccess) {
    return (
      <Card className="mb-4">
        <p className="text-sm text-slate-300">Installing Quantum Ledger {version}. The app closes and opens again by itself, which can take a minute.</p>
      </Card>
    );
  }
  return (
    <Card className="mb-4 flex flex-wrap items-center gap-2">
      <p className="min-w-[240px] flex-1 text-sm text-slate-300">
        {secondsLeft !== null
          ? `Quantum Ledger ${version} is ready. The app restarts in ${secondsLeft} seconds.`
          : `Quantum Ledger ${version} is ready. ${activeRun ? 'You have an active run, which continues after the restart. ' : ''}Restart when it suits you, or it is installed when you close the app.`}
      </p>
      <Button size="sm" onClick={() => mutate()}>Restart now</Button>
      {secondsLeft !== null && <Button size="sm" variant="secondary" onClick={() => setSecondsLeft(null)}>Not now</Button>}
    </Card>
  );
}
