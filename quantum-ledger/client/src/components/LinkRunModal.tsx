import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { missionsApi, runsApi } from '@/lib/api';
import { fmtDatetime, fmtLabel } from '@/lib/utils';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';

/** Whether a run was going on when the mission ended. */
function wasGoingOn(run: any, mission: any): boolean {
  if (!run.started_at || Date.parse(run.started_at) > Date.parse(mission.ended_at)) return false;
  return run.status === 'active' || (run.ended_at != null && Date.parse(run.ended_at) >= Date.parse(mission.ended_at));
}

/** Chooses the run that a mission from the game log belongs to. */
export function LinkRunModal({ mission, onClose }: { mission: any; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: runs, isLoading } = useQuery({
    queryKey: ['runs', { gameId: mission.game_id }],
    queryFn: () => runsApi.list({ gameId: mission.game_id }),
  });
  const link = useMutation({
    mutationFn: (runId: number | null) => missionsApi.linkRun(mission.id, runId),
    onSuccess: () => {
      onClose();
      qc.invalidateQueries(); // a run's profit is shown on many pages
    },
  });

  // Runs from the time of the mission first. The rest stay newest first.
  const sorted = [...((runs as any[]) ?? [])].sort((a, b) => Number(wasGoingOn(b, mission)) - Number(wasGoingOn(a, mission)));

  return (
    <Modal open onClose={onClose} title="Link to a run">
      <div className="space-y-3">
        <p className="text-sm text-slate-300">
          <strong className="text-slate-100">{mission.title || mission.debug_name || 'Unknown mission'}</strong> ended {fmtDatetime(mission.ended_at)}.
          {mission.counted
            ? "Its payout will count in the run's profit. Your totals stay the same."
            : "Its payout will count in the run's profit once it is in your income."}
        </p>
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {!isLoading && sorted.length === 0 && <p className="text-sm text-slate-500">You have no runs yet.</p>}
        <div className="max-h-80 space-y-1.5 overflow-y-auto">
          {sorted.map(r => (
            <button
              key={r.id}
              type="button"
              disabled={link.isPending || r.id === mission.run_id}
              onClick={() => link.mutate(r.id)}
              className="flex w-full items-center justify-between gap-3 rounded-lg bg-[#1a2444] px-3 py-2 text-left hover:bg-[#1e2d4f] disabled:opacity-50"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm text-slate-200">{r.title || `${fmtLabel(r.type)} run #${r.id}`}</span>
                <span className="text-xs text-slate-500">
                  {fmtDatetime(r.started_at)}
                  {r.id === mission.run_id ? ' · linked now' : wasGoingOn(r, mission) && ' · going on at the time'}
                </span>
              </span>
              <Badge label={r.status} />
            </button>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          {mission.run_id != null && (
            <Button variant="danger" disabled={link.isPending} onClick={() => link.mutate(null)}>Unlink</Button>
          )}
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  );
}
