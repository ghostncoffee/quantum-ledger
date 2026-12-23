import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eraser, Undo2 } from 'lucide-react';
import { WipeModal } from '@/components/WipeModal';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { gamesApi, wipeApi } from '@/lib/api';
import { findStarCitizenGame, fmtDatetime, plural } from '@/lib/utils';

export function WipeSettings() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data: games = [] } = useQuery({ queryKey: ['games'], queryFn: gamesApi.list });
  const gameId: number | undefined = findStarCitizenGame(games as any[])?.id;
  const { data } = useQuery({ queryKey: ['wipe', gameId, 'now'], queryFn: () => wipeApi.preview(gameId!), enabled: !!gameId });
  const last = data?.last;

  const cleared = last && [
    last.blueprints !== null && plural(last.blueprints, 'blueprint'),
    last.items !== null && plural(last.items, 'item'),
    last.ships !== null && plural(last.ships, 'ship'),
  ].filter(Boolean).join(', ');

  const undo = useMutation({
    mutationFn: () => wipeApi.undo(gameId!, last!.id),
    onSettled: () => qc.invalidateQueries(),
  });

  return (
    <Card>
      <CardHeader><CardTitle>After a game wipe</CardTitle></CardHeader>
      <div className="space-y-4">
        <p className="text-sm text-slate-400">
          When Star Citizen is wiped, clear what you lost: blueprints, items, in-game ships, or only some of these. Pledged ships, runs and accounting stay.
        </p>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Button variant="danger" onClick={() => setOpen(true)} disabled={!gameId}><Eraser size={15} /> Wipe…</Button>
          {last && (
            <>
              <Button variant="secondary" onClick={() => undo.mutate()} disabled={undo.isPending}><Undo2 size={15} /> Undo last wipe</Button>
              <span className="text-slate-400">
                {fmtDatetime(last.createdAt)}: cleared {cleared}
              </span>
            </>
          )}
        </div>
      </div>
      {open && <WipeModal gameId={gameId!} onClose={() => setOpen(false)} />}
    </Card>
  );
}
