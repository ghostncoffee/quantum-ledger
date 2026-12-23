import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, RotateCcw } from 'lucide-react';
import { craftingApi } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { fmt, fmtCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Notice } from '@/components/ui/Notice';
import { Table, Td, Th, Tr } from '@/components/ui/Table';

// What the Crafting page and a run's Crafting tab have in common.

export const MATERIAL_LIST = 'crafting-materials';

interface Input { id: number; material: string; quantity_required: number; unit: string | null; in_stock: number }
interface Job { id: number; output_item: string; output_quantity: number; inputs: Input[] }
interface JobMaterials {
  ambiguous: boolean;
  materials: { name: string; quantity: number; unit: string; inStock: number; unitCost: number | null }[];
}

export const fmtAmount = (n: number, unit?: string | null) => `${fmt(n, 3)}${unit ? ` ${unit === 'pieces' && n === 1 ? 'piece' : unit}` : ''}`;

export function InStock({ needed, inStock, unit }: { needed: number; inStock: number; unit?: string | null }) {
  return <span className={inStock >= needed ? 'text-emerald-400' : 'text-amber-400'}>{fmtAmount(inStock, unit)}</span>;
}

/** Everything a crafting job shows or changes. */
export function useRefreshCrafting() {
  const qc = useQueryClient();
  return () => {
    for (const key of ['crafting-jobs', 'crafting', 'crafting-materials', 'inventory', 'locations']) qc.invalidateQueries({ queryKey: [key] });
  };
}

/** Suggests the names of materials to an <input list={MATERIAL_LIST}>. */
export function MaterialNames() {
  const { data = [] } = useQuery<string[]>({ queryKey: ['crafting-material-names'], queryFn: craftingApi.materialNames, staleTime: 60 * 60 * 1000 });
  return <datalist id={MATERIAL_LIST}>{data.map(name => <option key={name} value={name} />)}</datalist>;
}

/** What a new job needs, before it is created. */
export function MaterialsPreview({ gameId, item, quantity, currency }: { gameId?: number; item: string; quantity: string; currency: string }) {
  const amount = Number(quantity) > 0 ? Number(quantity) : 1;
  const { data, isLoading } = useQuery<JobMaterials>({
    queryKey: ['crafting-materials', gameId, item.trim(), amount],
    queryFn: () => craftingApi.materials({ gameId, item: item.trim(), quantity: amount }),
    enabled: !!gameId && item.trim() !== '',
  });
  if (isLoading) return <p className="mt-3 text-sm text-slate-500">Looking up the materials…</p>;
  if (!data || !item.trim()) return null;
  if (data.ambiguous) {
    return (
      <p className="mt-3 text-sm text-slate-400">
        More than one blueprint has this name, and they need different materials. Create the job and add the materials yourself.
      </p>
    );
  }
  if (data.materials.length === 0) {
    return <p className="mt-3 text-sm text-slate-500">The materials for this item aren't known. Create the job and add them yourself.</p>;
  }
  return (
    <div className="mt-3">
      <p className="mb-1.5 text-xs text-slate-400">Materials for {fmt(amount, 3)}, added when you create the job</p>
      <Table>
        <thead><tr><Th>Material</Th><Th>Needed</Th><Th>In inventory</Th><Th>Cost/unit</Th></tr></thead>
        <tbody>
          {data.materials.map(m => (
            <Tr key={m.name}>
              <Td className="text-slate-200">{m.name}</Td>
              <Td>{fmtAmount(m.quantity, m.unit)}</Td>
              <Td><InStock needed={m.quantity} inStock={m.inStock} unit={m.unit} /></Td>
              <Td className="text-slate-400">{m.unitCost != null ? fmtCurrency(m.unitCost, currency) : '—'}</Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

/** Shows what finishing a job does to the inventory, and only does it when the user agrees. */
export function FinishJobModal({ job, onClose }: { job: Job; onClose: () => void }) {
  const refresh = useRefreshCrafting();
  const inStock = job.inputs.filter(i => i.in_stock > 0);
  const missing = job.inputs.filter(i => i.in_stock < i.quantity_required);
  const [takeMaterials, setTakeMaterials] = useState(inStock.length > 0);
  const [addOutput, setAddOutput] = useState(true);
  const finish = useMutation({
    mutationFn: () => craftingApi.finish(job.id, { takeMaterials, addOutput }),
    meta: { showsOwnError: true },
    onSuccess: () => { refresh(); onClose(); },
  });

  return (
    <Modal open onClose={onClose} title={`Finish: ${job.output_item}`}>
      <div className="space-y-4 text-sm text-slate-300">
        <div>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="h-4 w-4 accent-blue-500" checked={takeMaterials} disabled={inStock.length === 0}
              onChange={e => setTakeMaterials(e.target.checked)} />
            Take the materials out of your inventory
          </label>
          {inStock.length === 0 ? (
            <p className="mt-1 pl-6 text-slate-500">
              {job.inputs.length === 0 ? 'This job has no materials.' : 'None of them are in your inventory.'}
            </p>
          ) : (
            <ul className={`mt-1.5 max-h-56 space-y-0.5 overflow-y-auto pl-6 ${takeMaterials ? '' : 'opacity-40'}`}>
              {inStock.map(i => (
                <li key={i.id} className="flex justify-between gap-4">
                  <span>{i.material}</span>
                  <span>
                    {fmtAmount(i.in_stock, i.unit)} now, {fmtAmount(Math.max(0, i.in_stock - i.quantity_required), i.unit)} after
                  </span>
                </li>
              ))}
            </ul>
          )}
          {takeMaterials && missing.length > 0 && (
            <p className="mt-2 pl-6 text-amber-400">
              Your inventory has less than this job needs of {missing.map(i => i.material).join(', ')}. Only what is there is taken out.
            </p>
          )}
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-blue-500" checked={addOutput} onChange={e => setAddOutput(e.target.checked)} />
          <span>Add {fmt(job.output_quantity, 3)} × {job.output_item} to your inventory</span>
        </label>
        {finish.error && <Notice kind="error">{errorMessage(finish.error)}</Notice>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => finish.mutate()} disabled={finish.isPending}>
            <CheckCircle size={13} /> {finish.isPending ? 'Finishing…' : 'Finish job'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

interface Undone { item: string; stock: { id: number; item: string; from: number; to: number }[] }

export function UndoFinishButton({ job, onUndone }: { job: Job; onUndone: (undone: Undone) => void }) {
  const refresh = useRefreshCrafting();
  const undo = useMutation({
    mutationFn: () => craftingApi.undoFinish(job.id),
    onSuccess: ({ stock }: { stock: Undone['stock'] }) => { refresh(); onUndone({ item: job.output_item, stock }); },
  });
  return (
    <Button variant="secondary" size="sm" onClick={() => undo.mutate()} disabled={undo.isPending} title="Put this job back in progress and undo its inventory changes">
      <RotateCcw size={12} /> Undo
    </Button>
  );
}

export function UndoneNotice({ undone }: { undone: Undone }) {
  return (
    <Notice kind="success">
      {undone.item} is back in progress.{' '}
      {undone.stock.length === 0 ? 'Finishing it had not changed your inventory.'
        : `Your inventory now has ${undone.stock.map(s => `${fmt(s.to, 3)} × ${s.item}`).join(', ')}.`}
    </Notice>
  );
}
