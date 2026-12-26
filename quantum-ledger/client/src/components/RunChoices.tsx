import { useQuery } from '@tanstack/react-query';
import { runsApi } from '@/lib/api';
import { fmtDatetime, fmtLabel } from '@/lib/utils';
import { Badge } from '@/components/ui/Badge';

/** Whether a run was going on at a time. */
function wasGoingOn(run: any, at: string): boolean {
  if (!run.started_at || Date.parse(run.started_at) > Date.parse(at)) return false;
  return run.status === 'active' || (run.ended_at != null && Date.parse(run.ended_at) >= Date.parse(at));
}

/** A list of runs to choose from, for something from the game log that happened at `at`. */
export function RunChoices({ gameId, at, selected = null, selectedLabel = 'linked now', disabled, onChoose }: {
  gameId: number; at: string; selected?: number | null; selectedLabel?: string; disabled: boolean; onChoose: (runId: number) => void;
}) {
  const { data: runs, isLoading } = useQuery({
    queryKey: ['runs', { gameId }],
    queryFn: () => runsApi.list({ gameId }),
  });
  // Runs from that time first. The rest stay newest first.
  const sorted = [...((runs as any[]) ?? [])].sort((a, b) => Number(wasGoingOn(b, at)) - Number(wasGoingOn(a, at)));

  if (isLoading) return <p className="text-sm text-slate-500">Loading…</p>;
  if (sorted.length === 0) return <p className="text-sm text-slate-500">You have no runs yet.</p>;
  return (
    <div className="max-h-80 space-y-1.5 overflow-y-auto">
      {sorted.map(r => (
        <button
          key={r.id}
          type="button"
          disabled={disabled || r.id === selected}
          onClick={() => onChoose(r.id)}
          className="flex w-full items-center justify-between gap-3 rounded-lg bg-[#1a2444] px-3 py-2 text-left hover:bg-[#1e2d4f] disabled:opacity-50"
        >
          <span className="min-w-0">
            <span className="block truncate text-sm text-slate-200">{r.title || `${fmtLabel(r.type)} run #${r.id}`}</span>
            <span className="text-xs text-slate-500">
              {fmtDatetime(r.started_at)}
              {r.id === selected ? ` · ${selectedLabel}` : wasGoingOn(r, at) && ' · going on at the time'}
            </span>
          </span>
          <Badge label={r.status} />
        </button>
      ))}
    </div>
  );
}
