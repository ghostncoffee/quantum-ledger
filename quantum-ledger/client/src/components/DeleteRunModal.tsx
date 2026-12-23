import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { runsApi } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { fmt, fmtCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Notice } from '@/components/ui/Notice';

interface RunDeletion {
  sales: { count: number; total: number };
  totals: { income: number; expenses: number; crewPayouts: number };
  stock: { id: number; item: string; from: number; to: number }[];
  missions: { count: number; total: number };
  ledgerEntries: number;
}

interface DeleteRunModalProps {
  run: { id: number; title?: string | null; currency?: string };
  onClose: () => void;
  onDeleted?: () => void;
}

/** Says what deleting a run does to sales, totals and stock before it is deleted. */
export function DeleteRunModal({ run, onClose, onDeleted }: DeleteRunModalProps) {
  const qc = useQueryClient();
  const { data, error } = useQuery<RunDeletion>({
    queryKey: ['run-deletion', run.id],
    queryFn: () => runsApi.previewRemove(run.id),
    staleTime: 0,
    gcTime: 0,
  });
  const del = useMutation({
    mutationFn: () => runsApi.remove(run.id),
    onSuccess: () => {
      onClose();
      onDeleted?.();
      // A run counts on nearly every page, so everything is read again except the run itself.
      qc.invalidateQueries({ predicate: q => !['run', 'run-deletion'].includes(q.queryKey[0] as string) });
    },
  });

  const totals = data ? [
    { label: 'Income', amount: data.totals.income },
    { label: 'Expenses', amount: data.totals.expenses },
    { label: 'Crew payouts', amount: data.totals.crewPayouts },
  ].filter(t => t.amount !== 0) : [];

  return (
    <Modal open onClose={onClose} title="Delete Run">
      <div className="space-y-4">
        <div className="flex gap-3 items-start">
          <AlertTriangle size={20} className="text-red-400 mt-0.5 shrink-0" />
          <p className="text-sm text-slate-300">
            Permanently delete <strong className="text-slate-100">"{run.title || `Run #${run.id}`}"</strong> and
            everything recorded on it, including its sales, expenses, jobs, contracts and crew? This cannot be undone.
          </p>
        </div>

        {error && <Notice kind="error">{errorMessage(error)}</Notice>}
        {!data && !error && <p className="text-sm text-slate-500">Checking what this changes…</p>}
        {data && (
          <div className="max-h-72 space-y-3 overflow-y-auto text-sm text-slate-300">
            {data.sales.count > 0 && (
              <p>
                {data.sales.count === 1 ? '1 sale' : `${data.sales.count} sales`} worth{' '}
                {fmtCurrency(data.sales.total, run.currency)} will be deleted.
              </p>
            )}
            {totals.length > 0 && (
              <div>
                <p className="mb-1 text-slate-400">Your Accounting totals go down by:</p>
                <ul className="space-y-0.5">
                  {totals.map(t => (
                    <li key={t.label} className="flex justify-between gap-4">
                      <span>{t.label}</span><span>{fmtCurrency(t.amount, run.currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {data.stock.length > 0 && (
              <div>
                <p className="mb-1 text-slate-400">
                  Your inventory goes back to what it would be without this run:
                </p>
                <ul className="space-y-0.5">
                  {data.stock.map(s => (
                    <li key={s.id} className="flex justify-between gap-4">
                      <span>{s.item}</span><span>{fmt(s.from, 2)} now, {fmt(s.to, 2)} after</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {data.missions.count > 0 && (
              <p>
                {data.missions.count === 1 ? '1 mission payout' : `${data.missions.count} mission payouts`} from the game
                log, worth {fmtCurrency(data.missions.total, run.currency)}, will stay in your totals without a run.
              </p>
            )}
            {data.ledgerEntries > 0 && (
              <p>
                {data.ledgerEntries === 1 ? '1 entry' : `${data.ledgerEntries} entries`} you added in Accounting
                for this run will stay in your totals. You can delete them there.
              </p>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="danger" onClick={() => del.mutate()} disabled={!data || del.isPending}>
            <Trash2 size={13} /> {del.isPending ? 'Deleting…' : 'Delete Run'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
