import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { telemetryApi } from '@/lib/api';
import { useTelemetry } from '@/hooks/useTelemetry';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EXPENSE_CATEGORIES, fmtCurrency } from '@/lib/utils';

const SHOWN = 3;

interface BalanceChange {
  id: number;
  run_id: number;
  run_title: string | null;
  currency: string;
  amount: number;
  location: string | null;
}

function Prompt({ change, onDone }: { change: BalanceChange; onDone: () => void }) {
  const [category, setCategory] = useState<string>('fuel');
  const [itemName, setItemName] = useState('');
  const log = useMutation({
    mutationFn: () => telemetryApi.logExpense(change.id, { category, itemName }),
    onSettled: onDone,
  });
  const dismiss = useMutation({ mutationFn: () => telemetryApi.dismiss(change.id), onSettled: onDone });
  const busy = log.isPending || dismiss.isPending;
  const spent = change.amount < 0;

  return (
    <div className="flex flex-wrap items-center gap-2 py-2">
      <p className="flex-1 min-w-[240px] text-sm text-slate-300">
        You {spent ? 'spent' : 'received'}{' '}
        <strong className={spent ? 'text-red-400' : 'text-emerald-400'}>
          {fmtCurrency(Math.abs(change.amount), change.currency)}
        </strong>
        {change.location && ` at ${change.location}`}
        {' during '}
        <Link to={`/runs/${change.run_id}`} className="text-blue-400 hover:text-blue-300">
          {change.run_title || `Run #${change.run_id}`}
        </Link>
      </p>
      {spent && (
        <>
          <select aria-label="Expense category" className="w-32" value={category} onChange={e => setCategory(e.target.value)}>
            {EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <input
            aria-label="Item name" className="w-40" placeholder="Item (optional)"
            value={itemName} onChange={e => setItemName(e.target.value)}
          />
          <Button size="sm" disabled={busy} onClick={() => log.mutate()}>Log expense</Button>
        </>
      )}
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => dismiss.mutate()}>
        {spent ? 'Already recorded' : 'Dismiss'}
      </Button>
    </div>
  );
}

/** Asks about money that moved in the game during an active run. */
export function BalancePrompts() {
  const qc = useQueryClient();
  const { state } = useTelemetry();
  const { data: changes = [] } = useQuery<BalanceChange[]>({
    queryKey: ['telemetry', 'changes'],
    queryFn: telemetryApi.changes,
    refetchInterval: state === 'off' ? false : 3_000,
  });
  const dismissAll = useMutation({ mutationFn: telemetryApi.dismissAll, onSettled: () => refresh() });

  const refresh = () => {
    for (const key of ['telemetry', 'expenses', 'run', 'runs', 'runs-active', 'runs-recent', 'runs-report', 'accounting-summary']) {
      qc.invalidateQueries({ queryKey: [key] });
    }
  };

  if (changes.length === 0) return null;
  return (
    <Card className="mb-4 py-2 divide-y divide-[#1e2d4f]">
      {changes.slice(0, SHOWN).map(c => <Prompt key={c.id} change={c} onDone={refresh} />)}
      {changes.length > SHOWN && (
        <div className="flex items-center justify-between pt-2 text-xs text-slate-500">
          <span>{changes.length - SHOWN} more</span>
          <Button size="sm" variant="ghost" disabled={dismissAll.isPending} onClick={() => dismissAll.mutate()}>
            Dismiss all {changes.length}
          </Button>
        </div>
      )}
    </Card>
  );
}
