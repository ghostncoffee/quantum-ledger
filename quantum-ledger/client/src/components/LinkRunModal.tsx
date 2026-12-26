import { useMutation, useQueryClient } from '@tanstack/react-query';
import { missionsApi } from '@/lib/api';
import { fmtDatetime } from '@/lib/utils';
import { RunChoices } from '@/components/RunChoices';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';

/** Chooses the run that a mission from the game log belongs to. */
export function LinkRunModal({ mission, onClose }: { mission: any; onClose: () => void }) {
  const qc = useQueryClient();
  const link = useMutation({
    mutationFn: (runId: number | null) => missionsApi.linkRun(mission.id, runId),
    onSuccess: () => {
      onClose();
      qc.invalidateQueries(); // a run's profit is shown on many pages
    },
  });

  return (
    <Modal open onClose={onClose} title="Link to a run">
      <div className="space-y-3">
        <p className="text-sm text-slate-300">
          <strong className="text-slate-100">{mission.title || mission.debug_name || 'Unknown mission'}</strong> ended {fmtDatetime(mission.ended_at)}.
          {mission.counted
            ? "Its payout will count in the run's profit. Your totals stay the same."
            : "Its payout will count in the run's profit once it is in your income."}
        </p>
        <RunChoices gameId={mission.game_id} at={mission.ended_at} selected={mission.run_id} disabled={link.isPending} onChoose={link.mutate} />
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
