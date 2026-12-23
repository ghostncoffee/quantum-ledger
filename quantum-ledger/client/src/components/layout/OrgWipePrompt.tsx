import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { WipeModal } from '@/components/WipeModal';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { gamesApi, wipeApi } from '@/lib/api';
import { findStarCitizenGame, fmtDatetime, plural } from '@/lib/utils';

/** Asks to clear this app too, after an officer cleared the org server for a game wipe. */
export function OrgWipePrompt() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data: games = [] } = useQuery({ queryKey: ['games'], queryFn: gamesApi.list });
  const gameId: number | undefined = findStarCitizenGame(games as any[])?.id;
  const { data: org } = useQuery({
    queryKey: ['wipe', gameId, 'org'],
    queryFn: () => wipeApi.org(gameId!),
    enabled: !!gameId,
    refetchInterval: 60_000,
  });
  const settle = useMutation({
    mutationFn: () => wipeApi.settleOrg(gameId!),
    onSettled: () => qc.invalidateQueries({ queryKey: ['wipe'] }),
  });

  if (!org) return null;
  return (
    <Card className="mb-4 flex flex-wrap items-center gap-2">
      <p className="min-w-[240px] flex-1 text-sm text-slate-300">
        Your org cleared its data for the game wipe of {fmtDatetime(org.wipedAt)}. You still have{' '}
        {[org.blueprints && plural(org.blueprints, 'blueprint'), org.ships && plural(org.ships, 'in-game ship')].filter(Boolean).join(' and ')}{' '}
        from before it.{!!org.ships && ' Those ships aren\'t shared with your org until you choose.'}
      </p>
      <Button size="sm" onClick={() => setOpen(true)}>Clear mine too…</Button>
      <Button size="sm" variant="secondary" disabled={settle.isPending} onClick={() => settle.mutate()}>Keep them</Button>
      {open && (
        <WipeModal
          gameId={gameId!}
          wipedAt={org.wipedAt}
          initial={{ blueprints: org.everything || org.blueprints > 0, items: org.everything, ships: org.everything || org.ships > 0 }}
          onClose={() => setOpen(false)}
        />
      )}
    </Card>
  );
}
