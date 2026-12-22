import { useLogStatus } from '@/hooks/useLogStatus';
import { Notice } from '@/components/ui/Notice';

/** Says why blueprints and missions aren't being saved, so it doesn't look like a fault. */
export function TestVersionNotice() {
  const status = useLogStatus();
  if (!status?.path || status.environment === 'LIVE') return null;

  if (status.environment) {
    return (
      <Notice kind="warning">
        Your latest game log is from {status.environment}, a test version, so its blueprints and missions aren't saved.
        Tracking continues when you start LIVE.
      </Notice>
    );
  }
  // A game that is just starting hasn't written its version yet, so wait until something was skipped.
  if (status.skipped.blueprints + status.skipped.missions === 0) return null;
  return (
    <Notice kind="warning">
      Your latest game log doesn't say whether it is from LIVE or a test version, so its blueprints and missions aren't
      saved. A game update may have changed the log. Check for a new version of Quantum Ledger.
    </Notice>
  );
}
