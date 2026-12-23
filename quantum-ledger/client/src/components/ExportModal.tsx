import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { accountingApi, type CsvFormat, type ExportKind } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { saveFile } from '@/lib/files';
import { toDay } from '@/lib/profit';

const KINDS: Record<ExportKind, { label: string; hint: string }> = {
  runs: { label: 'Runs', hint: 'One row for each run, with its ship, times, revenue, costs and profit.' },
  accounting: { label: 'Accounting', hint: 'Everything that counts in your totals, one row each. Costs are negative, so the amounts add up to your net profit.' },
};

const FORMATS: Record<string, { label: string; used: string }> = {
  ';,': { label: '1234,56 with semicolons', used: 'Dutch, German, French…' },
  ',.': { label: '1234.56 with commas', used: 'English' },
  ';.': { label: '1234.56 with semicolons', used: 'Swiss, or changed by hand' },
};
const keyOf = (f: CsvFormat) => f.separator + f.decimal;

export function ExportModal({ gameId, kind: firstKind, onClose }: { gameId: number; kind: ExportKind; onClose: () => void }) {
  const [kind, setKind] = useState(firstKind);
  const [chosen, setChosen] = useState<string | null>(null);
  const { data: computer, isPending } = useQuery({ queryKey: ['export-format'], queryFn: accountingApi.exportFormat, staleTime: 0 });
  const format = chosen ?? (computer ? keyOf(computer) : ',.');

  const save = useMutation({
    meta: { showsOwnError: true },
    mutationFn: () => accountingApi.exportCsv(kind, gameId, { separator: format[0], decimal: format[1] } as CsvFormat),
    onSuccess: file => {
      saveFile(file, `Quantum-Ledger-${kind}-${toDay(new Date())}.csv`);
      onClose();
    },
  });

  return (
    <Modal open onClose={onClose} title="Export to CSV">
      <form onSubmit={e => { e.preventDefault(); save.mutate(); }} className="space-y-4">
        <Field label="What to export" hint={KINDS[kind].hint}>
          <select value={kind} onChange={e => setKind(e.target.value as ExportKind)}>
            {Object.entries(KINDS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
        <Field label="Number format" hint="Only change this if everything ends up in one column in Excel, or for a computer with other settings. In Google Sheets, use File → Import.">
          <select value={format} onChange={e => setChosen(e.target.value)} disabled={isPending}>
            {Object.entries(FORMATS).map(([value, { label, used }]) => (
              <option key={value} value={value}>{label} ({computer && keyOf(computer) === value ? 'this computer' : used})</option>
            ))}
          </select>
        </Field>
        {save.error && <p role="alert" className="text-sm text-red-400">{errorMessage(save.error)}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={save.isPending || isPending}><Download size={14} /> {save.isPending ? 'Preparing…' : 'Export'}</Button>
        </div>
      </form>
    </Modal>
  );
}
