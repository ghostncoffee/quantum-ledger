import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { FileSearch, Trash2 } from 'lucide-react';
import { gamesApi, missionsApi } from '@/lib/api';
import { findStarCitizenGame, fmtCurrency, fmtDatetime, fmtDuration } from '@/lib/utils';
import { useLogImport } from '@/hooks/useLogImport';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Table, Th, Td, Tr } from '@/components/ui/Table';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

const PAGE_SIZE = 50;

function duration(mission: any): string {
  if (!mission.ended_at) return '—';
  return fmtDuration((Date.parse(mission.ended_at) - Date.parse(mission.accepted_at)) / 3_600_000);
}

/** A mission's payout, and whether it is in the totals. */
function Payout({ mission, onChange }: { mission: any; onChange: () => void }) {
  const toggle = useMutation({
    mutationFn: () => (mission.counted ? missionsApi.removeIncome(mission.id) : missionsApi.addIncome(mission.id)),
    onSettled: onChange,
  });
  if (mission.payout == null) return <span className="text-slate-500">{mission.status === 'complete' ? 'Unknown' : '—'}</span>;
  const logged = mission.also_logged;
  return (
    <div>
      <span className="text-emerald-400">{fmtCurrency(mission.payout)}</span>
      {mission.payout_source === 'balance' && <span className="text-xs text-slate-500"> from your balance</span>}
      <div className="text-xs text-slate-500">
        {mission.counted ? 'In your income' : 'Not in your income'}
        {' · '}
        <button type="button" className="text-blue-400 hover:text-blue-300 disabled:opacity-50" disabled={toggle.isPending} onClick={() => toggle.mutate()}>
          {mission.counted ? 'Remove' : 'Add'}
        </button>
      </div>
      {logged && (
        <div className="text-xs text-amber-400">
          May already be logged in{' '}
          <Link className="underline" to={logged.run_id ? `/runs/${logged.run_id}` : '/accounting'}>{logged.where}</Link>
        </div>
      )}
    </div>
  );
}

/** Payouts from the log that could belong to several missions or to none. */
function UnclearPayouts({ gameId, onChange }: { gameId: number; onChange: () => void }) {
  const { data: payouts = [] } = useQuery({
    queryKey: ['missions', 'unclear-payouts', gameId],
    queryFn: () => missionsApi.unclearPayouts(gameId),
    refetchInterval: 15_000,
  });
  const settle = useMutation({
    mutationFn: ({ id, asIncome }: { id: number; asIncome: boolean }) => missionsApi.settlePayout(id, asIncome),
    onSettled: onChange,
  });
  if ((payouts as any[]).length === 0) return null;
  return (
    <div className="border-t border-[#1e2d4f] px-4 py-3">
      <p className="text-sm text-amber-400">
        These payouts are in the log, but the app can't tell which mission they are for. They aren't in your income yet.
      </p>
      <div className="mt-2 max-h-48 space-y-2 overflow-y-auto">
        {(payouts as any[]).map(p => (
          <div key={p.id} className="flex items-center gap-3 text-sm">
            <span className="w-32 text-emerald-400">{fmtCurrency(p.amount)}</span>
            <span className="flex-1 text-xs text-slate-500">{fmtDatetime(p.occurred_at)}</span>
            <Button size="sm" disabled={settle.isPending} onClick={() => settle.mutate({ id: p.id, asIncome: true })}>Add to income</Button>
            <Button size="sm" variant="secondary" disabled={settle.isPending} onClick={() => settle.mutate({ id: p.id, asIncome: false })}>Leave out</Button>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Missions the app read from Star Citizen's Game.log. */
export function LoggedMissions({ status }: { status: string }) {
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);

  const { data: games = [] } = useQuery({ queryKey: ['games'], queryFn: gamesApi.list });
  const gameId = findStarCitizenGame(games as any[])?.id;

  // Polls because the app picks up missions from the log while you play.
  const { data: missions = [] } = useQuery({
    queryKey: ['missions', status],
    queryFn: () => missionsApi.list(status ? { status } : undefined),
    refetchInterval: 15_000,
  });

  const remove = useMutation({
    mutationFn: (id: number) => missionsApi.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['missions'] }),
  });

  const { inputProps, importing, result, error } = useLogImport(gameId);
  const rows = missions as any[];
  const refresh = () => {
    for (const key of ['missions', 'ledger', 'accounting-summary', 'run']) qc.invalidateQueries({ queryKey: [key] });
  };

  return (
    <Card className="p-0">
      <CardHeader className="mb-0 px-4 py-3">
        <div>
          <CardTitle>From the game log</CardTitle>
          <p className="mt-0.5 text-xs text-slate-500">
            Missions are added automatically while you play. A payout is added to your income in Accounting when it clearly belongs to one mission.
          </p>
          {result && (
            <p className="mt-1 text-xs text-emerald-400">
              Read {result.files} log file(s): {result.missions} new mission(s), {result.blueprints} new blueprint(s).
            </p>
          )}
          {result?.notes.map(note => <p key={note} className="mt-1 text-xs text-amber-400">{note}</p>)}
          {error && <p className="mt-1 text-xs text-red-400">Import failed: {error}</p>}
        </div>
        <input ref={fileInputRef} {...inputProps} />
        <Button size="sm" variant="secondary" className="shrink-0" onClick={() => fileInputRef.current?.click()} disabled={importing || !gameId}>
          <FileSearch size={12} /> {importing ? 'Importing…' : 'Import older logs'}
        </Button>
      </CardHeader>
      {gameId && <UnclearPayouts gameId={gameId} onChange={refresh} />}
      <Table>
        <thead>
          <tr>
            <Th>Mission</Th><Th>From</Th><Th>Accepted</Th><Th>Time taken</Th><Th>Payout</Th><Th>Status</Th><Th />
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <Tr><Td colSpan={7} className="text-center text-slate-500">No missions read from Game.log{status && ' with this status'} yet.</Td></Tr>
          ) : rows.slice(0, limit).map(m => (
            <Tr key={m.id}>
              <Td className="text-slate-200">{m.title || m.debug_name || 'Unknown mission'}</Td>
              <Td className="text-xs text-slate-400">{m.generator?.replace(/_/g, ' ') || '—'}</Td>
              <Td className="text-xs text-slate-500">{fmtDatetime(m.accepted_at)}</Td>
              <Td className="text-slate-400">{duration(m)}</Td>
              <Td><Payout mission={m} onChange={refresh} /></Td>
              <Td><Badge label={m.status} /></Td>
              <Td>
                <Button size="sm" variant="danger" aria-label="Remove mission" onClick={() => remove.mutate(m.id)} disabled={remove.isPending}>
                  <Trash2 size={12} />
                </Button>
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
      {rows.length > limit && (
        <div className="p-3 text-center">
          <Button size="sm" variant="secondary" onClick={() => setLimit(l => l + PAGE_SIZE)}>
            Show more ({rows.length - limit} left)
          </Button>
        </div>
      )}
    </Card>
  );
}
