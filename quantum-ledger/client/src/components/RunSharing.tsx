import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useOrgSharing } from '@/hooks/useOrgSharing';
import { runsApi } from '@/lib/api';
import { plural } from '@/lib/utils';

const SENT = 'The org gets each bag, haul, contract and refinery job when you complete it.';

/** Whether the org gets what is logged on this run. Only shown with org sync on. */
export function RunSharing({ runId, shared, held }: { runId: number; shared: boolean; held: number }) {
  const qc = useQueryClient();
  const sharing = useOrgSharing();
  const change = useMutation({
    mutationFn: (orgSync: boolean) => runsApi.update(runId, { orgSync }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['run', runId] }),
  });
  if (!sharing) return null;
  if (!sharing.activity) return <p className="text-sm text-slate-500">Your org doesn't collect runs, so nothing on this one is sent.</p>;

  const isShared = change.isPending ? change.variables : shared;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <button
        type="button" role="switch" aria-checked={isShared} disabled={change.isPending}
        onClick={() => change.mutate(!shared)}
        className="flex cursor-pointer items-center gap-2 text-slate-200"
      >
        <span className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${isShared ? 'bg-blue-600' : 'bg-slate-600'}`}>
          <span className={`h-4 w-4 rounded-full bg-white transition-transform ${isShared ? 'translate-x-4' : ''}`} />
        </span>
        Share with org
      </button>
      <span className="text-slate-500">
        {isShared ? SENT
          : held > 0 ? `${plural(held, 'entry', 'entries')} kept back. Turn this on to send ${held === 1 ? 'it' : 'them'}.`
          : 'Nothing you log on this run is sent from now on. What was sent before stays on the server.'}
      </span>
    </div>
  );
}
