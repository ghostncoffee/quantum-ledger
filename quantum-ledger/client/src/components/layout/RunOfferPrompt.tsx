import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pickaxe, Recycle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { useRunOffer, type RunOffer } from '@/hooks/useTelemetry';
import { gamesApi, runsApi, telemetryApi } from '@/lib/api';
import { findStarCitizenGame, fmtTime } from '@/lib/utils';
import { NewRunModal } from '@/pages/Runs';

const TEXT = {
  mining: { question: 'Start a mining run?', doing: 'mining', Icon: Pickaxe },
  salvage: { question: 'Start a salvage run?', doing: 'salvaging', Icon: Recycle },
} as const;

/** Asks whether to start a run when the game says the player is mining or salvaging. */
export function RunOfferPrompt() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const offer = useRunOffer();
  // The form keeps the offer it was opened with, also when the game moves on.
  const [editing, setEditing] = useState<RunOffer | null>(null);
  const { data: games = [] } = useQuery({ queryKey: ['games'], queryFn: gamesApi.list });
  const gameId = findStarCitizenGame(games as any[])?.id;

  const refreshOffer = () => qc.invalidateQueries({ queryKey: ['telemetry', 'run-offer'] });
  const start = useMutation({
    mutationFn: (o: RunOffer) => runsApi.create({
      gameId, type: o.type, vehicleId: o.vehicleId ?? undefined, location: o.location ?? undefined, startedAt: o.startedAt,
    }),
    onSuccess: ({ id }: { id: number }) => {
      for (const key of ['runs', 'runs-recent', 'runs-active', 'runs-report']) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      navigate(`/runs/${id}`);
      return refreshOffer(); // keeps the buttons disabled until the question is gone
    },
  });
  const ignore = useMutation({
    mutationFn: (o: RunOffer) => telemetryApi.ignoreRunOffer(o.type),
    onSuccess: refreshOffer,
  });
  const busy = start.isPending || ignore.isPending;

  if (editing) {
    return <NewRunModal open offer={editing} onClose={() => { setEditing(null); void refreshOffer(); }} />;
  }
  if (!offer) return null;
  const { question, doing, Icon } = TEXT[offer.type];
  return (
    <Card role="status" className="mb-4 flex flex-wrap items-center gap-2">
      <Icon size={16} className="shrink-0 text-blue-400" />
      <div className="min-w-[240px] flex-1 text-sm">
        <p className="text-slate-100">{question}</p>
        <p className="text-slate-400">
          You began {doing} at {fmtTime(offer.startedAt)}
          {offer.ship && ` in the ${offer.ship}`}
          {offer.location && `, near ${offer.location}`}.
        </p>
        {offer.ship && !offer.vehicleId && (
          <p className="text-xs text-slate-500">This ship isn't under Vehicles, so the run starts without one.</p>
        )}
      </div>
      <Button size="sm" disabled={busy || !gameId} onClick={() => start.mutate(offer)}>Start run</Button>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => setEditing(offer)}>Change first…</Button>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => ignore.mutate(offer)}>Ignore</Button>
    </Card>
  );
}
