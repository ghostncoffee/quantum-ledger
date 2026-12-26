import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { gamesApi, logTradesApi, type LogTrade } from '@/lib/api';
import { findStarCitizenGame, fmtCurrency, fmtDatetime } from '@/lib/utils';
import { formProblem } from '@/lib/formProblem';
import { RunChoices } from '@/components/RunChoices';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { MathInput } from '@/components/ui/MathInput';
import { Modal } from '@/components/ui/Modal';
import { SubmitButton } from '@/components/ui/SubmitButton';
import { Table, Td, Th, Tr } from '@/components/ui/Table';

const REFRESH_MS = 15_000; // the app picks up trades while you play

const isComplete = (t: LogTrade) => t.commodity != null && t.scu != null;

/** Asks for the run, unless it is known, and for what the log doesn't say. */
function AddTradeModal({ trade, runId, onClose }: { trade: LogTrade; runId?: number; onClose: () => void }) {
  const qc = useQueryClient();
  const [commodity, setCommodity] = useState('');
  const [scu, setScu] = useState('');
  const [chosen, setChosen] = useState<number | null>(runId ?? null);
  const add = useMutation({
    mutationFn: (to: number) => logTradesApi.add(trade.id, to, { commodity: commodity || undefined, scu: scu ? Number(scu) : undefined }),
    onSuccess: () => {
      onClose();
      qc.invalidateQueries(); // a run's profit is shown on many pages
    },
  });
  const problem = formProblem({
    text: trade.commodity == null ? { commodity } : {},
    amount: trade.scu == null ? { SCU: scu } : {},
  });

  return (
    <Modal open onClose={onClose} title="Add to a run">
      <div className="space-y-3">
        <p className="text-sm text-slate-300">
          {trade.side === 'buy' ? 'Bought' : 'Sold'} {trade.scu != null && `${trade.scu} SCU of `}
          <strong className="text-slate-100">{trade.commodity ?? 'an unknown commodity'}</strong> for {fmtCurrency(trade.total)} on {fmtDatetime(trade.occurred_at)}.
        </p>
        {!isComplete(trade) && (
          <div className="space-y-2">
            <p className="text-sm text-amber-400">The game log doesn't say {trade.scu != null ? 'which commodity this was' : 'how many SCU this was'}. Please fill it in.</p>
            <div className="flex gap-2">
              {trade.commodity == null && <input className="flex-1" placeholder="Commodity" value={commodity} onChange={e => setCommodity(e.target.value)} />}
              {trade.scu == null && <MathInput className="w-28" placeholder="SCU" value={scu} onChange={e => setScu(e.target.value)} />}
            </div>
          </div>
        )}
        {runId == null && (
          <RunChoices gameId={trade.game_id} at={trade.occurred_at} selected={chosen} selectedLabel="chosen" disabled={add.isPending}
            onChoose={isComplete(trade) ? add.mutate : setChosen} />
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {!isComplete(trade) && (
            <SubmitButton disabled={add.isPending} problem={problem ?? (chosen == null ? 'Choose a run.' : null)} onSubmit={() => add.mutate(chosen!)}>
              Add to run
            </SubmitButton>
          )}
        </div>
      </div>
    </Modal>
  );
}

function TradeRow({ trade, runId, currency }: { trade: LogTrade; runId?: number; currency: string }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const refresh = () => qc.invalidateQueries();
  const add = useMutation({ mutationFn: () => logTradesApi.add(trade.id, runId!), onSettled: refresh });
  const takeOff = useMutation({ mutationFn: () => logTradesApi.takeOff(trade.id), onSettled: refresh });
  const hide = useMutation({ mutationFn: () => logTradesApi.hide(trade.id), onSettled: refresh });
  const busy = add.isPending || takeOff.isPending || hide.isPending;
  const bought = trade.side === 'buy';

  return (
    <Tr>
      <Td className="text-xs text-slate-500">{fmtDatetime(trade.occurred_at)}</Td>
      <Td className="text-slate-200">
        {bought ? 'Bought' : 'Sold'} <strong>{trade.commodity ?? 'Unknown commodity'}</strong>
        {trade.maybe_by_hand && <div className="text-xs text-amber-400">You may have entered this already</div>}
      </Td>
      <Td>{trade.scu != null ? `${trade.scu} SCU` : 'Unknown'}</Td>
      <Td className={bought ? 'text-red-400' : 'text-emerald-400'}>
        {fmtCurrency(trade.total, currency)}
        {trade.scu != null && <div className="text-xs text-slate-500">{fmtCurrency(trade.total / trade.scu, currency)}/SCU</div>}
      </Td>
      <Td className="text-xs text-slate-400">{trade.location ?? '—'}</Td>
      <Td className="whitespace-nowrap text-right">
        {trade.run_id != null ? (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => takeOff.mutate()}>Take off this run</Button>
        ) : (
          <span className="space-x-2">
            <Button size="sm" disabled={busy} onClick={() => (runId != null && isComplete(trade) ? add.mutate() : setAsking(true))}>
              {runId != null ? 'Add to this run' : 'Add to run'}
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => hide.mutate()}>Leave out</Button>
          </span>
        )}
        {asking && createPortal(<AddTradeModal trade={trade} runId={runId} onClose={() => setAsking(false)} />, document.body)}
      </Td>
    </Tr>
  );
}

const HEAD = <thead><tr><Th>Time</Th><Th>Trade</Th><Th>Amount</Th><Th>Total</Th><Th>Place</Th><Th /></tr></thead>;

/** The trades from the game log on a run, and the ones from the same time that could be added to it. */
export function RunLogTrades({ runId, currency }: { runId: number; currency: string }) {
  const { data } = useQuery({
    queryKey: ['log-trades', 'run', runId],
    queryFn: () => logTradesApi.getForRun(runId),
    refetchInterval: REFRESH_MS,
  });
  if (!data || data.added.length + data.during.length === 0) return null;
  return (
    <Card className="p-0">
      <CardHeader className="mb-0 px-4 py-3">
        <div>
          <CardTitle>From the game log</CardTitle>
          <p className="mt-0.5 text-xs text-slate-500">
            On a trading run, what you buy and sell is added by itself while no other run is going on. If the terminal refused a trade that is listed here, take it off.
          </p>
        </div>
      </CardHeader>
      <Table>
        {HEAD}
        <tbody>
          {data.during.length > 0 && <Tr><Td colSpan={6} className="text-xs text-amber-400">From during this run, but not added to it:</Td></Tr>}
          {data.during.map(t => <TradeRow key={t.id} trade={t} runId={runId} currency={currency} />)}
          {data.during.length > 0 && data.added.length > 0 && <Tr><Td colSpan={6} className="text-xs text-slate-500">Added to this run:</Td></Tr>}
          {data.added.map(t => <TradeRow key={t.id} trade={t} runId={runId} currency={currency} />)}
        </tbody>
      </Table>
    </Card>
  );
}

const PAGE_SIZE = 20;

/** Trades from the game log that aren't on any run. */
export function LooseTrades() {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { data: games = [] } = useQuery({ queryKey: ['games'], queryFn: gamesApi.list });
  const game = findStarCitizenGame(games as any[]);
  const { data: trades = [] } = useQuery({
    queryKey: ['log-trades', 'loose', game?.id],
    queryFn: () => logTradesApi.list(game!.id),
    enabled: game != null,
    refetchInterval: REFRESH_MS,
  });
  if (trades.length === 0) return null;
  return (
    <Card className="p-0">
      <CardHeader className="mb-0 px-4 py-3">
        <div>
          <CardTitle>From the game log, not on a run</CardTitle>
          <p className="mt-0.5 text-xs text-slate-500">
            These don't count in your totals. Trades are added by themselves when one run is going on and it is a trading run.
          </p>
        </div>
      </CardHeader>
      <Table>
        {HEAD}
        <tbody>{trades.slice(0, limit).map(t => <TradeRow key={t.id} trade={t} currency={game!.currency} />)}</tbody>
      </Table>
      {trades.length > limit && (
        <div className="p-3 text-center">
          <Button size="sm" variant="secondary" onClick={() => setLimit(l => l + PAGE_SIZE)}>Show more ({trades.length - limit} left)</Button>
        </div>
      )}
    </Card>
  );
}
