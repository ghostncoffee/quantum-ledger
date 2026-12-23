import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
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
        from before it. Your org doesn't get {org.blueprints + org.ships === 1 ? 'it' : 'them'} again, whether you clear or keep {org.blueprints + org.ships === 1 ? 'it' : 'them'} here.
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

/** Says which ships the org doesn't see since its wipe, because they could have been bought in game. */
export function UnsharedShips() {
  const { pathname } = useLocation();
  const { data: games = [] } = useQuery({ queryKey: ['games'], queryFn: gamesApi.list });
  const gameId: number | undefined = findStarCitizenGame(games as any[])?.id;
  const { data } = useQuery({
    // Under 'vehicles', so that it is counted again when a ship changes.
    queryKey: ['vehicles', gameId, 'unshared'],
    queryFn: () => wipeApi.unshared(gameId!),
    enabled: !!gameId,
    refetchInterval: 60_000,
  });

  const onVehicles = pathname === '/vehicles';
  if (!data?.ships || !(onVehicles || pathname === '/')) return null;
  return (
    <Card className="mb-4 text-sm text-slate-300">
      {plural(data.ships, 'ship')} marked Not set {data.ships === 1 ? 'isn\'t' : 'aren\'t'} shared with your org since its last wipe, because
      the wipe may have taken {data.ships === 1 ? 'it' : 'them'}. Mark pledged ships as Pledge
      {onVehicles ? ' below' : <> on <Link to="/vehicles" className="text-blue-400 hover:underline">Vehicles</Link></>} to share them again.
    </Card>
  );
}
