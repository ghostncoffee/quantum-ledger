import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Notice } from '@/components/ui/Notice';
import { useLogStatus } from '@/hooks/useLogStatus';
import { plural } from '@/lib/utils';

/** Says what the app is adding from the game's old logs, and keeps the list below it up to date. */
export function OldLogsNotice() {
  const qc = useQueryClient();
  const { left = 0, blueprints = 0 } = useLogStatus()?.backups ?? {};

  useEffect(() => {
    if (!blueprints) return;
    qc.invalidateQueries({ queryKey: ['blueprints'] });
    qc.invalidateQueries({ queryKey: ['blueprints-summary'] });
  }, [qc, blueprints]);

  if (left > 0) {
    return <Notice kind="info">Reading {plural(left, 'old game log')} for blueprints. You can keep using the app.</Notice>;
  }
  if (blueprints === 0) return null;
  return (
    <Notice kind="success">
      Added {plural(blueprints, 'blueprint')} from your old game logs. If the game was wiped since, use <Link to="/settings" className="underline">Wipe in Settings</Link> and pick the version that did it.
    </Notice>
  );
}
