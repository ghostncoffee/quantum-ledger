import { MathInput } from '@/components/ui/MathInput';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { accountingApi, gamesApi } from '@/lib/api';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { StatCard } from '@/components/ui/StatCard';
import { ExportModal } from '@/components/ExportModal';
import { ProfitCharts } from '@/components/ProfitCharts';
import { Table, Th, Td, Tr } from '@/components/ui/Table';
import { cn, fmtCurrency, fmtLabel, fmtDatetime, profitColor, findStarCitizenGame } from '@/lib/utils';
import { useBalanceChanges, type BalanceChange } from '@/hooks/useTelemetry';
import { Plus, Trash2, BookOpen, Download } from 'lucide-react';

const LEDGER_TYPES = ['income', 'expense', 'investment', 'crew_payout'] as const;
const INCOME_CATS = ['mining_sale', 'trading_sale', 'contract', 'crafting_sale', 'other'];
const EXPENSE_CATS = ['fuel', 'repairs', 'equipment', 'ammo', 'fees', 'other'];

const CHANGES_SHOWN = 8;

/** The player's own calendar day, in the format a date input uses. */
function localDay(iso: string): string {
  const d = new Date(iso);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
}

/** Recent in-game balance changes to start an entry from. Shows nothing when there are none. */
function ChangePicker({ changes, selected, onPick }: { changes: BalanceChange[]; selected: number | null; onPick: (c: BalanceChange | null) => void }) {
  if (changes.length === 0) return null;
  return (
    <div>
      <p className="text-xs text-slate-400 mb-1">Recent balance changes in the game</p>
      <div className="max-h-40 overflow-y-auto rounded-lg border border-[#1e2d4f] divide-y divide-[#1e2d4f]">
        {changes.slice(0, CHANGES_SHOWN).map(c => (
          <button
            key={c.id}
            type="button"
            aria-pressed={selected === c.id}
            onClick={() => onPick(selected === c.id ? null : c)}
            className={cn('flex w-full items-center gap-3 px-3 py-2 text-left text-sm', selected === c.id ? 'bg-blue-600/20' : 'hover:bg-[#141c35]')}
          >
            <span className={cn('w-28 shrink-0 font-semibold', profitColor(c.amount))}>
              {c.amount > 0 ? '+' : ''}{fmtCurrency(c.amount, c.currency)}
            </span>
            <span className="min-w-0 flex-1 truncate text-slate-300">
              {c.location || 'Unknown location'}
              {c.run_id != null && <span className="text-slate-500"> · {c.run_title || `Run #${c.run_id}`}</span>}
            </span>
            <span className="shrink-0 text-xs text-slate-500">{fmtDatetime(c.occurred_at)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

const emptyEntry = () => ({ type: 'income', category: 'other', amount: '', description: '', date: localDay(new Date().toISOString()) });

function NewEntryModal({ open, onClose, defaultGameId }: { open: boolean; onClose: () => void; defaultGameId?: number }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(emptyEntry);
  const [changeId, setChangeId] = useState<number | null>(null);
  const changes = useBalanceChanges();
  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  const add = useMutation({
    mutationFn: (d: unknown) => accountingApi.create(d),
    onSuccess: () => {
      for (const key of ['ledger', 'accounting-summary', 'telemetry', 'run']) qc.invalidateQueries({ queryKey: [key] });
      close();
    },
    // The change may already have been recorded, through the prompt for example
    onError: () => qc.invalidateQueries({ queryKey: ['telemetry'] }),
  });
  const error = (add.error as any)?.response?.data?.error ?? (add.error ? 'Could not record the entry.' : null);

  const close = () => {
    setForm(emptyEntry());
    setChangeId(null);
    add.reset();
    onClose();
  };

  const pick = (c: BalanceChange | null) => {
    add.reset();
    setChangeId(c?.id ?? null);
    setForm(c ? {
      type: c.amount > 0 ? 'income' : 'expense',
      category: 'other',
      amount: String(Math.abs(c.amount)),
      description: c.location ? `At ${c.location}` : '',
      date: localDay(c.occurred_at),
    } : emptyEntry());
  };

  const cats = form.type === 'income' ? INCOME_CATS : EXPENSE_CATS;

  return (
    <Modal open={open} onClose={close} title="Add Ledger Entry" className="max-w-xl">
      <form onSubmit={e => { e.preventDefault(); add.mutate({ gameId: defaultGameId, type: form.type, category: form.category, amount: Number(form.amount), description: form.description, date: form.date, balanceChangeId: changeId ?? undefined }); }} className="space-y-3">
        <ChangePicker changes={changes} selected={changeId} onPick={pick} />
        <div className="grid grid-cols-1 gap-3">
          <div>
            <label className="text-xs text-slate-400 mb-1 block">Type *</label>
            <select value={form.type} onChange={e => { set('type', e.target.value); set('category', 'other'); }}>
              {LEDGER_TYPES.map(t => <option key={t} value={t}>{fmtLabel(t)}</option>)}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-slate-400 mb-1 block">Category *</label>
            <select value={form.category} onChange={e => set('category', e.target.value)}>
              {cats.map(c => <option key={c} value={c}>{fmtLabel(c)}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-slate-400 mb-1 block">Amount *</label>
            <MathInput placeholder="Amount" value={form.amount} onChange={e => set('amount', e.target.value)} required />
          </div>
        </div>
        <div>
          <label className="text-xs text-slate-400 mb-1 block">Description *</label>
          <input placeholder="e.g. Rieger C3 mining laser" value={form.description} onChange={e => set('description', e.target.value)} required />
        </div>
        <div>
          <label className="text-xs text-slate-400 mb-1 block">Date</label>
          <input type="date" value={form.date} onChange={e => set('date', e.target.value)} />
        </div>
        {error && <p className="text-sm text-red-400">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={close}>Cancel</Button>
          <Button type="submit" disabled={add.isPending}><BookOpen size={14} /> Record</Button>
        </div>
      </form>
    </Modal>
  );
}

export function Accounting() {
  const qc = useQueryClient();
  const [newOpen, setNewOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const { data: games = [] } = useQuery({ queryKey: ['games'], queryFn: gamesApi.list });
  const scGame = findStarCitizenGame(games as any[]);
  const scGameId = scGame?.id;

  const { data: summary = [] } = useQuery({ queryKey: ['accounting-summary', scGameId], queryFn: () => accountingApi.summary(scGameId ? { gameId: scGameId } : undefined) });
  const { data: ledger = [] } = useQuery({ queryKey: ['ledger', scGameId], queryFn: () => accountingApi.list(scGameId ? { gameId: scGameId } : undefined) });
  const { data: runReport = [] } = useQuery({ queryKey: ['runs-report', scGameId], queryFn: () => accountingApi.runsReport(scGameId ? { gameId: scGameId } : undefined) });

  const remove = useMutation({
    mutationFn: (id: number) => accountingApi.remove(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ledger'] }); qc.invalidateQueries({ queryKey: ['accounting-summary'] }); qc.invalidateQueries({ queryKey: ['runs-report'] }); },
  });

  const curr = scGame?.currency || 'UEC';
  const totals = (summary as any[])[0] ||
    { total_income: (summary as any[]).reduce((s: number, g: any) => s + g.total_income, 0), total_expenses: (summary as any[]).reduce((s: number, g: any) => s + g.total_expenses, 0), total_investment: (summary as any[]).reduce((s: number, g: any) => s + g.total_investment, 0), total_crew_payouts: (summary as any[]).reduce((s: number, g: any) => s + g.total_crew_payouts, 0), net: (summary as any[]).reduce((s: number, g: any) => s + g.net, 0) };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">Accounting</h1>
          <p className="text-sm text-slate-500 mt-0.5">Full ledger & P&L</p>
        </div>
        <div className="flex gap-2">
          {scGameId && <Button variant="secondary" onClick={() => setExportOpen(true)}><Download size={15} /> Export…</Button>}
          <Button onClick={() => setNewOpen(true)}><Plus size={15} /> Add Entry</Button>
        </div>
      </div>

      {/* Summary stats */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Total Revenue" value={fmtCurrency(totals.total_income, curr)} trend="up" />
        <StatCard label="Expenses" value={fmtCurrency(totals.total_expenses, curr)} trend="down" />
        <StatCard label="Investment" value={fmtCurrency(totals.total_investment, curr)} trend="down" />
        <StatCard label="Crew Payouts" value={fmtCurrency(totals.total_crew_payouts, curr)} />
        <StatCard label="Net Profit" value={fmtCurrency(totals.net, curr)} trend={totals.net >= 0 ? 'up' : 'down'} />
      </div>

      {scGameId && <ProfitCharts gameId={scGameId} currency={curr} />}

      {/* Per-run P&L */}
      <Card>
        <CardHeader><CardTitle>P&L by Run</CardTitle></CardHeader>
        <Table>
          <thead>
            <tr>
              <Th>Run</Th><Th>Type</Th><Th>Revenue</Th><Th>Expenses</Th><Th>Crew</Th><Th>Profit</Th><Th>Duration</Th><Th>/hr</Th>
            </tr>
          </thead>
          <tbody>
            {(runReport as any[]).length === 0 ? (
              <Tr><Td colSpan={8} className="text-center text-slate-500">No run data yet.</Td></Tr>
            ) : (
              (runReport as any[]).slice(0, 20).map((r: any) => (
                <Tr key={r.id}>
                  <Td className="font-medium text-slate-200">{r.title || `Run #${r.id}`}</Td>
                  <Td><Badge label={r.type} /></Td>
                  <Td className="text-emerald-400">{fmtCurrency(r.revenue)}</Td>
                  <Td className="text-red-400">{fmtCurrency(r.expenses)}</Td>
                  <Td className="text-amber-400">{fmtCurrency(r.crew_payouts)}</Td>
                  <Td className={profitColor(r.profit)}>{fmtCurrency(r.profit)}</Td>
                  <Td className="text-slate-400">{r.duration_hours != null ? `${r.duration_hours}h` : '—'}</Td>
                  <Td className={r.profitPerHour != null ? profitColor(r.profitPerHour) : 'text-slate-500'}>
                    {r.profitPerHour != null ? fmtCurrency(r.profitPerHour) : '—'}
                  </Td>
                </Tr>
              ))
            )}
          </tbody>
        </Table>
      </Card>

      {/* Ledger */}
      <Card>
        <CardHeader><CardTitle>Ledger Entries</CardTitle></CardHeader>
        <Table>
          <thead><tr><Th>Date</Th><Th>Type</Th><Th>Category</Th><Th>Description</Th><Th>Amount</Th><Th /></tr></thead>
          <tbody>
            {(ledger as any[]).length === 0 ? (
              <Tr><Td colSpan={6} className="text-center text-slate-500">No entries yet.</Td></Tr>
            ) : (
              (ledger as any[]).map((e: any) => (
                <Tr key={e.id}>
                  <Td className="text-xs text-slate-500">{e.date}</Td>
                  <Td><Badge label={e.type} /></Td>
                  <Td className="text-slate-400 text-xs">{fmtLabel(e.category)}</Td>
                  <Td className="text-slate-200">{e.description}</Td>
                  <Td className={e.type === 'income' ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                    {e.type === 'income' ? '+' : '-'}{fmtCurrency(e.amount, e.currency)}
                  </Td>
                  <Td><Button variant="danger" size="sm" onClick={() => remove.mutate(e.id)}><Trash2 size={12} /></Button></Td>
                </Tr>
              ))
            )}
          </tbody>
        </Table>
      </Card>

      <NewEntryModal open={newOpen} onClose={() => setNewOpen(false)} defaultGameId={scGameId} />
      {exportOpen && scGameId && <ExportModal gameId={scGameId} kind="accounting" onClose={() => setExportOpen(false)} />}
    </div>
  );
}



