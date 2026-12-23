import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { missionsApi } from '@/lib/api';
import { fmtDatetime } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Table, Td, Th, Tr } from '@/components/ui/Table';
import { MissionPayout } from '@/components/MissionPayout';

/** A run's missions from the game log, and the ones from the same time that could be linked to it. */
export function RunMissions({ runId }: { runId: number }) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['missions', 'run', runId],
    queryFn: () => missionsApi.getForRun(runId),
    refetchInterval: 15_000,
  });
  const refresh = () => qc.invalidateQueries(); // a run's profit is shown on many pages
  const link = useMutation({
    mutationFn: ({ id, to }: { id: number; to: number | null }) => missionsApi.linkRun(id, to),
    onSettled: refresh,
  });
  if (!data || data.linked.length + data.during.length === 0) return null;

  const row = (m: any, linked: boolean) => (
    <Tr key={m.id}>
      <Td className="text-slate-200">{m.title || m.debug_name || 'Unknown mission'}</Td>
      <Td className="text-xs text-slate-500">{fmtDatetime(m.ended_at)}</Td>
      <Td><MissionPayout mission={m} onChange={refresh} /></Td>
      <Td className="text-right">
        <Button size="sm" variant="secondary" disabled={link.isPending} onClick={() => link.mutate({ id: m.id, to: linked ? null : runId })}>
          {linked ? 'Unlink' : 'Link to this run'}
        </Button>
      </Td>
    </Tr>
  );

  return (
    <Card className="p-0">
      <CardHeader className="mb-0 px-4 py-3">
        <div>
          <CardTitle>From the game log</CardTitle>
          <p className="mt-0.5 text-xs text-slate-500">
            Payouts of linked missions count in this run's profit while they are in your income. Link other missions on the Contracts page.
          </p>
        </div>
      </CardHeader>
      <Table>
        <thead><tr><Th>Mission</Th><Th>Ended</Th><Th>Payout</Th><Th /></tr></thead>
        <tbody>
          {data.linked.map(m => row(m, true))}
          {data.during.length > 0 && (
            <Tr><Td colSpan={4} className="text-xs text-amber-400">Finished during this run, but not linked to it:</Td></Tr>
          )}
          {data.during.map(m => row(m, false))}
        </tbody>
      </Table>
    </Card>
  );
}
