import { MathInput } from '@/components/ui/MathInput';
import { LocationInput } from '@/components/ui/LocationInput';
import { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  blueprintsApi, runsApi, miningApi, tradingApi, salesApi, craftingApi,
  contractsApi, haulingApi, expensesApi, crewApi, inventoryApi, salvageApi,
} from '@/lib/api';
import { RecentMaterials } from '@/components/RecentMaterials';
import { SellPriceHint } from '@/components/SellPriceHint';
import { RunTitle } from '@/components/RunTitle';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { FinishJobModal, fmtAmount, InStock, MATERIAL_LIST, MaterialNames, MaterialsPreview, UndoFinishButton, UndoneNotice, useRefreshCrafting } from '@/components/CraftingJob';
import { SubmitButton } from '@/components/ui/SubmitButton';
import { Badge } from '@/components/ui/Badge';
import { RunMissions } from '@/components/RunMissions';
import { DeleteRunModal } from '@/components/DeleteRunModal';
import { Modal } from '@/components/ui/Modal';
import { StatCard } from '@/components/ui/StatCard';
import { Table, Th, Td, Tr } from '@/components/ui/Table';
import { fmtCurrency, fmtLabel, fmtDuration, fmtDatetime, profitColor, EXPENSE_CATEGORIES, CONTRACT_TYPES } from '@/lib/utils';
import { errorMessage, showError } from '@/lib/errors';
import { formProblem, isNumber } from '@/lib/formProblem';
import { mergeOreNames } from '@/lib/ores';
import { useTelemetry } from '@/hooks/useTelemetry';
import { Plus, CheckCircle, Trash2, ChevronLeft, ChevronRight, DollarSign, Clock, Users, Star, Copy, Pencil, RotateCcw, X } from 'lucide-react';

// ─── Mining form types — defined outside component so they never change identity ──
type MineLineForm = { material: string; scu: string; quality: string; is_inert: boolean };
type MineRefineForm = { outputMaterial: string; refineryName: string; refineryMethod: string; costToRefine: string; inputQuantity: string };
const DEFAULT_LINE: MineLineForm = { material: '', scu: '', quality: '', is_inert: false };
const DEFAULT_REFINE: MineRefineForm = { outputMaterial: '', refineryName: '', refineryMethod: '', costToRefine: '', inputQuantity: '' };

// ─── Sub-panel: Mining Pipeline ───────────────────────────────────────────────
function MiningPanel({ runId, currency }: { runId: number; currency: string }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['mining', runId], queryFn: () => miningApi.getPipeline(runId) });
  const { entries = [], bags = [] } = (data as any) || {};

  // Build autocomplete list: SC canonical names + names already used in this run
  const oreDatalist = mergeOreNames(
    (bags as any[]).flatMap((b: any) => (b.lines || []).map((l: any) => l.material as string).filter(Boolean))
  );

  const inv = () => {
    qc.invalidateQueries({ queryKey: ['mining', runId] });
    qc.invalidateQueries({ queryKey: ['recent-materials', 'mining'] });
  };

  const addBag = useMutation({ mutationFn: (d: unknown) => miningApi.addBag(d), onSuccess: inv });
  const commitBag = useMutation({
    mutationFn: ({ id, location }: { id: number; location: string }) =>
      miningApi.commitBag(id, { location }),
    onSuccess: inv,
  });
  const uncommitBag = useMutation({
    mutationFn: (id: number) => miningApi.uncommitBag(id),
    onSuccess: inv,
  });
  const updateBag = useMutation({
    mutationFn: ({ id, label, capacityScu }: { id: number; label: string; capacityScu?: number | null }) =>
      miningApi.updateBag(id, { label, capacityScu }),
    onSuccess: inv,
  });
  const removeBag = useMutation({ mutationFn: (id: number) => miningApi.removeBag(id), onSuccess: inv });
  const addOreLine = useMutation({
    mutationFn: (d: { bagId: number; runId: number; material: string; scu: number; quality?: number; isInert?: boolean }) =>
      miningApi.addOreLine(d.bagId, { runId: d.runId, material: d.material, scu: d.scu, quality: d.quality, isInert: d.isInert }),
    onSuccess: inv,
  });
  const removeOreLine = useMutation({ mutationFn: (id: number) => miningApi.removeOreLine(id), onSuccess: inv });
  // Legacy entries
  const addEntry = useMutation({ mutationFn: (d: unknown) => miningApi.addEntry(d), onSuccess: inv });
  const removeEntry = useMutation({ mutationFn: (id: number) => miningApi.removeEntry(id), onSuccess: inv });

  const [newBag, setNewBag] = useState({ label: '', capacity: '' });
  const [lineForm, setLineForm] = useState<Record<number, MineLineForm>>({});
  const [showLegacy, setShowLegacy] = useState(false);
  const [entryForm, setEntryForm] = useState({ rawMaterial: '', quantityRaw: '', location: '' });
  const [duplicating, setDuplicating] = useState<number | null>(null);
  const [collapsedBags, setCollapsedBags] = useState<Record<number, boolean>>({});
  const [commitLoc, setCommitLoc] = useState<Record<number, string>>({});
  const [editingBag, setEditingBag] = useState<Record<number, { label: string; capacity: string }>>({});
  const [selectedBags, setSelectedBags] = useState<Record<number, boolean>>({});
  const [batchLoc, setBatchLoc] = useState('');
  const [batchCommitting, setBatchCommitting] = useState(false);

  const startEditBag = (bag: any) =>
    setEditingBag(f => ({ ...f, [bag.id]: { label: bag.label, capacity: String(bag.capacity_scu ?? '') } }));
  const cancelEditBag = (id: number) =>
    setEditingBag(f => { const n = { ...f }; delete n[id]; return n; });
  const saveEditBag = (bagId: number) => {
    const e = editingBag[bagId];
    if (!e) return;
    if (!e.label.trim()) {
      showError('A bag needs a label, so the old one was kept.');
    } else {
      updateBag.mutate({ id: bagId, label: e.label.trim(), capacityScu: e.capacity ? Number(e.capacity) : null });
    }
    cancelEditBag(bagId);
  };

  const handleBatchCommit = async () => {
    const ids = Object.entries(selectedBags).filter(([, v]) => v).map(([id]) => Number(id));
    if (!ids.length) return;
    if (!batchLoc.trim()) return showError('Enter a location for the selected bags.');
    setBatchCommitting(true);
    try {
      await Promise.all(ids.map(id => miningApi.commitBag(id, { location: batchLoc.trim() })));
      setSelectedBags({});
      setBatchLoc('');
    } catch (err) {
      showError(errorMessage(err));
    } finally {
      inv(); // some bags may have been checked in before one failed
      setBatchCommitting(false);
    }
  };

  const qualityColor = (q: number | null | undefined) => {
    if (q == null) return 'text-slate-500';
    if (q >= 700) return 'text-emerald-400';
    if (q >= 400) return 'text-amber-400';
    return 'text-slate-400';
  };

  // Use f[id] (latest state) inside updaters — avoids stale closure on lineForm
  const getLF = (id: number): MineLineForm => lineForm[id] ?? DEFAULT_LINE;
  const setLF = (id: number, patch: Partial<MineLineForm>) =>
    setLineForm(f => ({ ...f, [id]: { ...(f[id] ?? DEFAULT_LINE), ...patch } }));

  const handleDuplicateBag = async (bag: any) => {
    setDuplicating(bag.id);
    try {
      // Strip any existing "(copy)" suffix so multiple duplicates don't stack
      const base = bag.label.replace(/\s*\(copy(?:\s*\d+)?\)\s*$/i, '').trim();
      const { id: newId } = await miningApi.addBag({
        runId,
        label: `${base} (copy)`,
        capacityScu: bag.capacity_scu ?? undefined,
      });
      for (const line of (bag.lines || [])) {
        await miningApi.addOreLine(newId, {
          runId,
          material: line.material,
          scu: line.scu,
          quality: line.quality ?? undefined,
          isInert: !!line.is_inert,
        });
      }
    } catch (err) {
      showError(errorMessage(err));
    } finally {
      inv(); // the copy may have been made before one of its ore lines failed
      setDuplicating(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* ── Add bag ── */}
      <Card>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium text-slate-400 shrink-0">New Bag</span>
          <input
            placeholder="Label (e.g. Golem #1)"
            className="flex-1 min-w-[140px]"
            value={newBag.label}
            onChange={e => setNewBag(f => ({ ...f, label: e.target.value }))}
          />
          <MathInput
            placeholder="Capacity SCU"
            className="w-28"
            value={newBag.capacity}
            onChange={e => setNewBag(f => ({ ...f, capacity: e.target.value }))}
          />
          <SubmitButton
            size="sm"
            disabled={addBag.isPending} problem={formProblem({
              text: { label: newBag.label },
              optional: { capacity: newBag.capacity },
            })} onSubmit={() => {
              addBag.mutate({ runId, label: newBag.label, capacityScu: newBag.capacity ? Number(newBag.capacity) : undefined }, { onSuccess: () => setNewBag({ label: '', capacity: '' }) });
            }}
          >
            <Plus size={13} /> Add Bag
          </SubmitButton>
        </div>
      </Card>

      {/* ── Bag cards ── */}
      {(bags as any[]).length === 0 && (entries as any[]).length === 0 && (
        <p className="text-sm text-slate-500 py-2">No bags yet — add one above to start tracking your cargo hold.</p>
      )}

      {/* ── Batch check-in toolbar ── */}
      {(() => {
        const uncommittedBags = (bags as any[]).filter((b: any) => !b.committed);
        const selectedCount = Object.values(selectedBags).filter(Boolean).length;
        const allSelected = uncommittedBags.length > 0 && uncommittedBags.every((b: any) => selectedBags[b.id]);
        if (uncommittedBags.length < 2) return null;
        return (
          <div className="flex items-center gap-2 flex-wrap px-1">
            <button
              className="text-xs text-slate-500 hover:text-slate-300 transition-colors shrink-0"
              onClick={() => {
                if (allSelected) {
                  setSelectedBags({});
                } else {
                  setSelectedBags(Object.fromEntries(uncommittedBags.map((b: any) => [b.id, true])));
                }
              }}
            >
              {allSelected ? 'Deselect all' : `Select all (${uncommittedBags.length})`}
            </button>
            {selectedCount > 0 && (
              <>
                <span className="text-slate-600">·</span>
                <span className="text-xs text-slate-400 shrink-0">{selectedCount} bag{selectedCount !== 1 ? 's' : ''} selected</span>
                <LocationInput
                  placeholder="Location for all (e.g. ARC-L1 Covalex)"
                  className="flex-1 min-w-[180px] text-sm"
                  value={batchLoc}
                  onChange={setBatchLoc}
                  onKeyDown={e => { if (e.key === 'Enter') handleBatchCommit(); }}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleBatchCommit}
                  disabled={batchCommitting}
                >
                  <CheckCircle size={12} /> Check In {selectedCount}
                </Button>
                <button
                  className="text-xs text-slate-500 hover:text-slate-300 transition-colors shrink-0"
                  onClick={() => setSelectedBags({})}
                >
                  Clear
                </button>
              </>
            )}
          </div>
        );
      })()}

      {(bags as any[]).map((bag: any) => {
        const lines: any[] = bag.lines || [];
        const usedScu = lines.reduce((s: number, l: any) => s + (Number(l.scu) || 0), 0);
        const nonInertScu = lines.filter((l: any) => !l.is_inert).reduce((s: number, l: any) => s + (Number(l.scu) || 0), 0);
        const fillPct = bag.capacity_scu ? Math.min((usedScu / bag.capacity_scu) * 100, 100) : 0;
        const lf = getLF(bag.id);
        const isCollapsed = collapsedBags[bag.id] ?? false;

        return (
          <Card key={bag.id}>
            {/* Header */}
            <div className="flex items-start justify-between mb-2 gap-2">
              <button
                onClick={() => setCollapsedBags(f => ({ ...f, [bag.id]: !isCollapsed }))}
                className="mt-0.5 shrink-0 text-slate-500 hover:text-slate-300 transition-colors"
                title={isCollapsed ? 'Expand' : 'Collapse'}
              >
                <ChevronRight size={14} className={`transition-transform duration-150 ${isCollapsed ? '' : 'rotate-90'}`} />
              </button>
              {!bag.committed && (
                <input
                  type="checkbox"
                  checked={!!selectedBags[bag.id]}
                  onChange={e => setSelectedBags(f => ({ ...f, [bag.id]: e.target.checked }))}
                  className="w-3.5 h-3.5 shrink-0 mt-1 cursor-pointer accent-blue-500"
                  title="Select for batch check-in"
                />
              )}
              {editingBag[bag.id] ? (
                /* ── Edit mode ── */
                <div className="flex items-center gap-2 flex-1 min-w-0 flex-wrap">
                  <input
                    autoFocus
                    className="font-semibold text-slate-200 flex-1 min-w-[120px]"
                    value={editingBag[bag.id].label}
                    onChange={e => setEditingBag(f => ({ ...f, [bag.id]: { ...f[bag.id], label: e.target.value } }))}
                    onKeyDown={e => {
                      if (e.key === 'Enter') saveEditBag(bag.id);
                      if (e.key === 'Escape') cancelEditBag(bag.id);
                    }}
                    onBlur={() => saveEditBag(bag.id)}
                  />
                  <MathInput
                    placeholder="Capacity SCU"
                    className="w-28 text-xs"
                    value={editingBag[bag.id].capacity}
                    onChange={e => setEditingBag(f => ({ ...f, [bag.id]: { ...f[bag.id], capacity: e.target.value } }))}
                    onBlur={() => saveEditBag(bag.id)}
                    onKeyDown={(e: React.KeyboardEvent) => {
                      if (e.key === 'Enter') saveEditBag(bag.id);
                      if (e.key === 'Escape') cancelEditBag(bag.id);
                    }}
                  />
                </div>
              ) : (
                /* ── Display mode — click pencil or label to edit ── */
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <button
                    onClick={() => startEditBag(bag)}
                    className="flex items-center gap-1.5 group text-left min-w-0"
                    title="Click to rename"
                  >
                    <span className="font-semibold text-slate-200">{bag.label}</span>
                    {bag.capacity_scu ? (
                      <span className="text-xs text-slate-500">
                        {usedScu.toFixed(2)} / {bag.capacity_scu} SCU
                      </span>
                    ) : lines.length > 0 ? (
                      <span className="text-xs text-slate-500">{usedScu.toFixed(2)} SCU</span>
                    ) : null}
                    <Pencil size={11} className="text-slate-600 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                  </button>
                  {!!bag.committed && (
                    <span className="text-xs bg-emerald-500/20 text-emerald-400 px-1.5 py-0.5 rounded shrink-0">
                      ✓ {bag.committed_location || 'checked in'}
                    </span>
                  )}
                </div>
              )}
              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleDuplicateBag(bag)}
                  disabled={duplicating === bag.id}
                  title="Duplicate bag"
                >
                  <Copy size={12} />
                </Button>
                <Button variant="danger" size="sm" onClick={() => removeBag.mutate(bag.id)}>
                  <Trash2 size={12} />
                </Button>
              </div>
            </div>

            {/* Collapsible body */}
            {!isCollapsed && (
              <>
                {/* Fill bar */}
                {bag.capacity_scu ? (
                  <div className="h-1.5 bg-[#0f1629] rounded-full mb-3 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        fillPct > 90 ? 'bg-red-500' : fillPct > 60 ? 'bg-amber-500' : 'bg-blue-500'
                      }`}
                      style={{ width: `${fillPct}%` }}
                    />
                  </div>
                ) : null}

                {/* Ore lines table */}
                {lines.length > 0 && (
                  <Table>
                    <thead>
                      <tr>
                        <Th>Material</Th>
                        <Th>SCU</Th>
                        <Th>Quality</Th>
                        <Th />
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line: any) => (
                        <Tr key={line.id}>
                          <Td className={line.is_inert ? 'text-slate-500' : 'text-slate-200'}>
                            <span className="font-medium">{line.material}</span>
                            {!!line.is_inert && (
                              <span className="ml-1.5 text-xs bg-[#1a2444] text-slate-400 px-1.5 py-0.5 rounded">inert</span>
                            )}
                          </Td>
                          <Td>{line.scu}</Td>
                          <Td className={qualityColor(line.quality)}>
                            {line.quality != null ? line.quality : '—'}
                          </Td>
                          <Td>
                            <Button variant="danger" size="sm" onClick={() => removeOreLine.mutate(line.id)}>
                              <Trash2 size={12} />
                            </Button>
                          </Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                )}

                {/* Add ore line */}
                <datalist id="sc-ores">
                  {oreDatalist.map(o => <option key={o} value={o} />)}
                </datalist>
                <RecentMaterials kind="mining" runId={runId} value={lf.material} amountId={`ore-scu-${bag.id}`}
                  onPick={material => setLF(bag.id, { material })} />
                <div className="flex gap-2 mt-2 flex-wrap items-center">
                  <input
                    list="sc-ores"
                    placeholder="Material"
                    className="flex-1 min-w-[130px]"
                    value={lf.material}
                    onChange={e => setLF(bag.id, { material: e.target.value })}
                  />
                  <MathInput
                    id={`ore-scu-${bag.id}`}
                    placeholder="SCU"
                    className="w-20"
                    value={lf.scu}
                    onChange={e => setLF(bag.id, { scu: e.target.value })}
                  />
                  <MathInput
                    placeholder="Quality"
                    className="w-20"
                    value={lf.quality}
                    onChange={e => setLF(bag.id, { quality: e.target.value })}
                  />
                  <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer select-none shrink-0">
                    <input
                      type="checkbox"
                      checked={lf.is_inert}
                      onChange={e => setLF(bag.id, { is_inert: e.target.checked })}
                      className="w-3 h-3"
                    />
                    Inert
                  </label>
                  <SubmitButton
                    size="sm"
                    disabled={addOreLine.isPending} problem={formProblem({
                      text: { material: lf.material },
                      amount: { SCU: lf.scu },
                      optional: { quality: lf.quality },
                    })} onSubmit={() => {
                      addOreLine.mutate({
                        bagId: bag.id,
                        runId,
                        material: lf.material,
                        scu: Number(lf.scu),
                        quality: lf.quality ? Number(lf.quality) : undefined,
                        isInert: lf.is_inert,
                      }, { onSuccess: () => setLF(bag.id, DEFAULT_LINE) });
                    }}
                  >
                    <Plus size={12} /> Add
                  </SubmitButton>
                </div>

                {/* ── Check-in / Refinery gate ── */}
                <div className="mt-3 pt-3 border-t border-[#1e2d4f]">
                  {bag.committed ? (
                    /* Committed — show location badge + pointer to Refining tab */
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs text-emerald-400 font-medium">
                        ✓ Checked in at <span className="font-semibold">{bag.committed_location || 'station'}</span>
                      </span>
                      <button
                        onClick={() => uncommitBag.mutate(bag.id)}
                        className="text-xs text-slate-500 hover:text-slate-300 transition-colors underline-offset-2 hover:underline"
                      >
                        move / undo
                      </button>
                      <span className="text-xs text-slate-600">→ use the Refining tab to queue a job</span>
                    </div>
                  ) : (
                    /* Not committed — show check-in form */
                    <div>
                      <p className="text-xs text-slate-500 mb-2">
                        Check in this bag at a station to enable refining.
                      </p>
                      <div className="flex gap-2 flex-wrap">
                        <LocationInput
                          placeholder="Location (e.g. ARC-L1 Covalex)"
                          className="flex-1 min-w-[180px]"
                          value={commitLoc[bag.id] || ''}
                          onChange={v => setCommitLoc(f => ({ ...f, [bag.id]: v }))}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              commitBag.mutate({ id: bag.id, location: commitLoc[bag.id] || '' }, {
                                onSuccess: () => setCommitLoc(f => ({ ...f, [bag.id]: '' })),
                              });
                            }
                          }}
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            commitBag.mutate({ id: bag.id, location: commitLoc[bag.id] || '' }, {
                              onSuccess: () => setCommitLoc(f => ({ ...f, [bag.id]: '' })),
                            });
                          }}
                        >
                          <CheckCircle size={12} /> Check In
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </Card>
        );
      })}

      {/* ── Legacy entries (backward compat) ── */}
      {(entries as any[]).length > 0 && (
        <div>
          <button
            onClick={() => setShowLegacy(v => !v)}
            className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-300 transition-colors mb-2"
          >
            <ChevronRight size={11} className={`transition-transform duration-150 ${showLegacy ? 'rotate-90' : ''}`} />
            {showLegacy ? 'Hide' : 'Show'} {(entries as any[]).length} legacy ore entr{(entries as any[]).length === 1 ? 'y' : 'ies'}
          </button>
          {showLegacy && (
            <Card>
              <CardHeader><CardTitle>Legacy Ore Entries</CardTitle></CardHeader>
              <Table>
                <thead><tr><Th>Material</Th><Th>Qty (SCU)</Th><Th>Location</Th><Th /></tr></thead>
                <tbody>
                  {(entries as any[]).map((e: any) => (
                    <Tr key={e.id}>
                      <Td className="font-medium text-slate-200">{e.raw_material}</Td>
                      <Td>{e.quantity_raw}</Td>
                      <Td className="text-slate-500">{e.location || '—'}</Td>
                      <Td>
                        <Button variant="danger" size="sm" onClick={() => removeEntry.mutate(e.id)}>
                          <Trash2 size={12} />
                        </Button>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
              <div className="mt-3 pt-3 border-t border-[#1e2d4f] grid grid-cols-3 gap-2">
                <input placeholder="Material" value={entryForm.rawMaterial} onChange={e => setEntryForm(f => ({ ...f, rawMaterial: e.target.value }))} />
                <MathInput placeholder="Quantity (SCU)" value={entryForm.quantityRaw} onChange={e => setEntryForm(f => ({ ...f, quantityRaw: e.target.value }))} />
                <LocationInput placeholder="Location" value={entryForm.location} onChange={v => setEntryForm(f => ({ ...f, location: v }))} />
                <SubmitButton size="sm" className="col-span-3 sm:col-span-1" disabled={addEntry.isPending} problem={formProblem({
                  text: { material: entryForm.rawMaterial },
                  amount: { quantity: entryForm.quantityRaw },
                })} onSubmit={() => {
                  addEntry.mutate({ runId, rawMaterial: entryForm.rawMaterial, quantityRaw: Number(entryForm.quantityRaw), location: entryForm.location || undefined }, { onSuccess: () => setEntryForm({ rawMaterial: '', quantityRaw: '', location: '' }) });
                }}><Plus size={13} /> Add Legacy Entry</SubmitButton>
              </div>
            </Card>
          )}
        </div>
      )}

    </div>
  );
}

// ─── Sub-panel: Refining ──────────────────────────────────────────────────────
function RefiningPanel({ runId, currency }: { runId: number; currency: string }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['mining', runId], queryFn: () => miningApi.getPipeline(runId) });
  const { bags = [], refiningJobs = [], sales = [] } = (data as any) || {};

  const inv = () => {
    qc.invalidateQueries({ queryKey: ['mining', runId] });
    qc.invalidateQueries({ queryKey: ['run', runId] });
  };
  const invAll = () => {
    qc.invalidateQueries({ queryKey: ['mining', runId] });
    qc.invalidateQueries({ queryKey: ['run', runId] });
    qc.invalidateQueries({ queryKey: ['inventory'] });
  };

  const addRefining  = useMutation({ mutationFn: (d: unknown) => miningApi.addRefining(d), onSuccess: inv });
  const editRefining = useMutation({
    mutationFn: ({ id, d }: { id: number; d: unknown }) => miningApi.updateRefining(id, d),
    onSuccess: () => { inv(); qc.invalidateQueries({ queryKey: ['inventory'] }); },
  });
  const removeRefining = useMutation({ mutationFn: (id: number) => miningApi.removeRefining(id), onSuccess: inv });
  const addSale    = useMutation({ mutationFn: (d: unknown) => salesApi.create(d), onSuccess: invAll });
  const editSale   = useMutation({ mutationFn: ({ id, d }: { id: number; d: unknown }) => salesApi.update(id, d), onSuccess: invAll });
  const removeSale = useMutation({ mutationFn: (id: number) => salesApi.remove(id), onSuccess: invAll });

  // Per-location form for queueing a new job
  type LocForm = { outputMaterial: string; refineryMethod: string; inputScu: string; outputScu: string; costToRefine: string };
  const DEFAULT_LOC_FORM: LocForm = { outputMaterial: '', refineryMethod: '', inputScu: '', outputScu: '', costToRefine: '' };
  const [locOpen, setLocOpen] = useState<Record<string, boolean>>({});
  const [locForm, setLocForm] = useState<Record<string, LocForm>>({});
  const setLF = (loc: string, patch: Partial<LocForm>) =>
    setLocForm(f => ({ ...f, [loc]: { ...(f[loc] ?? DEFAULT_LOC_FORM), ...patch } }));

  // Per-job inline edit
  const [editingJob, setEditingJob] = useState<Record<number, any>>({});
  // Per-job output (complete)
  const [finishForm, setFinishForm] = useState<Record<number, { qty: string; eff: string }>>({});
  // Per-job quick-sale
  type QuickSaleForm = { commodity: string; qty: string; price: string; location: string };
  const [quickSale, setQuickSale] = useState<Record<number, QuickSaleForm | null>>({});
  // Per-sale inline edit
  const [editingSale, setEditingSale] = useState<Record<number, any>>({});

  // Manual sale form
  const [saleForm, setSaleForm] = useState({ refiningJobId: '', commodity: '', quantitySold: '', pricePerUnit: '', location: '' });

  const openQuickSale = (rj: any) =>
    setQuickSale(f => ({
      ...f,
      [rj.id]: { commodity: rj.output_material || '', qty: String(rj.output_quantity ?? ''), price: '', location: '' },
    }));

  // Group committed bags by station
  const committedBags = (bags as any[]).filter((b: any) => b.committed);
  const bagsByLocation = committedBags.reduce((acc: Record<string, any[]>, bag: any) => {
    const loc = bag.committed_location || 'Unknown Station';
    if (!acc[loc]) acc[loc] = [];
    acc[loc].push(bag);
    return acc;
  }, {} as Record<string, any[]>);

  return (
    <div className="space-y-4">

      {/* ── Empty state ── */}
      {committedBags.length === 0 && (refiningJobs as any[]).length === 0 && (sales as any[]).length === 0 && (
        <div className="text-center py-10">
          <p className="text-slate-400 font-medium">No refining activity yet</p>
          <p className="text-sm text-slate-600 mt-1">Check in your mining bags from the Mining tab first, then queue jobs here.</p>
        </div>
      )}

      {/* ── Queue refining job — one form per station ── */}
      {Object.keys(bagsByLocation).length > 0 && (
        <Card>
          <CardHeader><CardTitle>Queue Refining Job</CardTitle></CardHeader>
          <div className="divide-y divide-[#1e2d4f]">
            {Object.entries(bagsByLocation).map(([location, locBags]) => {
              const allLines = locBags.flatMap((b: any) => (b.lines || []).filter((l: any) => !l.is_inert));
              const totalOreScu = allLines.reduce((s: number, l: any) => s + (Number(l.scu) || 0), 0);
              const isOpen = locOpen[location] ?? false;
              const lf = locForm[location] ?? DEFAULT_LOC_FORM;

              // Unique materials across all bags at this station
              const materials = [...new Set(allLines.map((l: any) => l.material as string))];

              return (
                <div key={location} className="py-3 first:pt-0 last:pb-0">
                  <button
                    onClick={() => setLocOpen(f => ({ ...f, [location]: !isOpen }))}
                    className="flex items-center gap-2 w-full text-left group"
                  >
                    <ChevronRight size={13} className={`shrink-0 text-slate-500 transition-transform duration-150 ${isOpen ? 'rotate-90' : ''}`} />
                    <span className="font-semibold text-slate-200 text-sm">{location}</span>
                    <span className="text-xs text-slate-500">{locBags.length} bag{locBags.length !== 1 ? 's' : ''}</span>
                    {totalOreScu > 0 && <span className="text-xs text-orange-400 font-medium">{totalOreScu.toFixed(2)} SCU ore</span>}
                    {materials.map(m => <span key={m} className="text-xs text-slate-600">{m}</span>)}
                  </button>
                  {isOpen && (
                    <div className="mt-3 ml-5 space-y-2">
                      {/* Show bags at this station */}
                      <div className="flex flex-wrap gap-1.5 mb-1">
                        {locBags.map((b: any) => (
                          <span key={b.id} className="text-xs bg-[#0f1629] px-2 py-0.5 rounded text-slate-400">{b.label}</span>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <input
                          placeholder="Output material *"
                          value={lf.outputMaterial}
                          onChange={e => setLF(location, { outputMaterial: e.target.value })}
                        />
                        <input
                          placeholder="Method (e.g. Dinyx)"
                          value={lf.refineryMethod}
                          onChange={e => setLF(location, { refineryMethod: e.target.value })}
                        />
                        <MathInput
                          placeholder={totalOreScu > 0 ? `Input SCU (${totalOreScu.toFixed(2)})` : 'Input SCU *'}
                          value={lf.inputScu}
                          onChange={e => setLF(location, { inputScu: e.target.value })}
                        />
                        <MathInput
                          placeholder="Expected output SCU"
                          value={lf.outputScu}
                          onChange={e => setLF(location, { outputScu: e.target.value })}
                        />
                        <MathInput
                          placeholder="Refining cost"
                          value={lf.costToRefine}
                          onChange={e => setLF(location, { costToRefine: e.target.value })}
                        />
                        <SubmitButton
                          size="sm"
                          disabled={addRefining.isPending} problem={formProblem({
                            text: { 'output material': lf.outputMaterial },
                            amount: { 'input SCU': lf.inputScu || totalOreScu || '' },
                            optional: { 'expected output SCU': lf.outputScu, 'refining cost': lf.costToRefine },
                          })} onSubmit={() => {
                            const inputQty = lf.inputScu ? Number(lf.inputScu) : totalOreScu;
                            addRefining.mutate({
                              bagId: locBags[0].id, // first bag as anchor
                              inputQuantity: inputQty,
                              outputMaterial: lf.outputMaterial,
                              outputQuantity: lf.outputScu ? Number(lf.outputScu) : undefined,
                              refineryName: location,
                              refineryMethod: lf.refineryMethod || undefined,
                              costToRefine: Number(lf.costToRefine) || 0,
                            }, {
                              onSuccess: () => {
                                setLocOpen(f => ({ ...f, [location]: false }));
                                setLocForm(f => ({ ...f, [location]: DEFAULT_LOC_FORM }));
                              },
                            });
                          }}
                        >
                          <Plus size={13} /> Queue Job
                        </SubmitButton>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* ── Refining jobs ── */}
      {(refiningJobs as any[]).length > 0 && (
        <Card>
          <CardHeader><CardTitle>Refining Jobs</CardTitle></CardHeader>
          <div className="space-y-0 divide-y divide-[#1e2d4f]">
            {(refiningJobs as any[]).map((rj: any) => {
              const isSold = (rj.sale_revenue ?? 0) > 0;
              const needsSale = rj.status === 'done' && !isSold;
              const qs = quickSale[rj.id];
              const editing = editingJob[rj.id];

              return (
                <div key={rj.id} className={`py-2.5 ${needsSale ? 'bg-amber-500/5' : ''}`}>
                  {editing ? (
                    /* ── Inline edit mode ── */
                    <div className="px-3 space-y-2">
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <div>
                          <p className="text-xs text-slate-500 mb-1">Output material</p>
                          <input value={editing.output_material} onChange={e => setEditingJob(f => ({ ...f, [rj.id]: { ...f[rj.id], output_material: e.target.value } }))} />
                        </div>
                        <div>
                          <p className="text-xs text-slate-500 mb-1">Refinery / station</p>
                          <input value={editing.refinery_name || ''} onChange={e => setEditingJob(f => ({ ...f, [rj.id]: { ...f[rj.id], refinery_name: e.target.value } }))} />
                        </div>
                        <div>
                          <p className="text-xs text-slate-500 mb-1">Method</p>
                          <input value={editing.refinery_method || ''} onChange={e => setEditingJob(f => ({ ...f, [rj.id]: { ...f[rj.id], refinery_method: e.target.value } }))} />
                        </div>
                        <div>
                          <p className="text-xs text-slate-500 mb-1">Input SCU</p>
                          <MathInput value={String(editing.input_quantity)} onChange={e => setEditingJob(f => ({ ...f, [rj.id]: { ...f[rj.id], input_quantity: e.target.value } }))} />
                        </div>
                        <div>
                          <p className="text-xs text-slate-500 mb-1">Output SCU</p>
                          <MathInput value={editing.output_quantity != null ? String(editing.output_quantity) : ''} onChange={e => setEditingJob(f => ({ ...f, [rj.id]: { ...f[rj.id], output_quantity: e.target.value } }))} placeholder="—" />
                        </div>
                        {/* A job from the Refining page shares the fee of its session, which is edited there. */}
                        {rj.session_id == null && (
                          <div>
                            <p className="text-xs text-slate-500 mb-1">Refining cost</p>
                            <MathInput value={String(editing.cost_to_refine || 0)} onChange={e => setEditingJob(f => ({ ...f, [rj.id]: { ...f[rj.id], cost_to_refine: e.target.value } }))} />
                          </div>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <SubmitButton size="sm" disabled={editRefining.isPending} problem={formProblem({
                          text: { 'output material': editing.output_material },
                          amount: { 'input SCU': editing.input_quantity },
                          optional: { 'output SCU': editing.output_quantity, 'refining cost': editing.cost_to_refine },
                        })} onSubmit={() => {
                          editRefining.mutate({ id: rj.id, d: {
                            outputMaterial: editing.output_material,
                            refineryName: editing.refinery_name || undefined,
                            refineryMethod: editing.refinery_method || undefined,
                            inputQuantity: Number(editing.input_quantity),
                            outputQuantity: editing.output_quantity !== '' && editing.output_quantity != null ? Number(editing.output_quantity) : undefined,
                            costToRefine: Number(editing.cost_to_refine) || 0,
                          }}, { onSuccess: () => setEditingJob(f => { const n = { ...f }; delete n[rj.id]; return n; }) });
                        }}><CheckCircle size={12} /> Save</SubmitButton>
                        <Button size="sm" variant="secondary" onClick={() => setEditingJob(f => { const n = { ...f }; delete n[rj.id]; return n; })}>Cancel</Button>
                      </div>
                    </div>
                  ) : (
                    /* ── Display mode ── */
                    <div className="grid grid-cols-[1fr_auto] gap-2 px-3 items-start">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-medium text-slate-200 text-sm">{rj.output_material}</span>
                          <Badge label={rj.status} />
                          {rj.refinery_name && <span className="text-xs text-slate-500">{rj.refinery_name}{rj.refinery_method ? ` · ${rj.refinery_method}` : ''}</span>}
                        </div>
                        <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap">
                          <span>In: <span className="text-slate-300">{rj.input_quantity} SCU</span></span>
                          {rj.output_quantity != null
                            ? <span>Out: <span className="text-emerald-400">{rj.output_quantity} SCU</span></span>
                            : <span className="text-slate-600">Out: pending</span>
                          }
                          {rj.efficiency != null && <span>Yield: {rj.efficiency}%</span>}
                          <span className="text-red-400">Cost: {fmtCurrency(rj.fee, currency)}</span>
                          {isSold && <span className="text-emerald-400 font-medium">Sold: {fmtCurrency(rj.sale_revenue, currency)}</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                        <Button size="sm" variant="secondary" onClick={() => setEditingJob(f => ({ ...f, [rj.id]: { ...rj } }))}>
                          <Pencil size={11} />
                        </Button>
                        {rj.status !== 'done' && (
                          <>
                            <MathInput
                              placeholder="Out SCU"
                              className="w-20"
                              value={finishForm[rj.id]?.qty || ''}
                              onChange={e => setFinishForm(f => ({ ...f, [rj.id]: { ...f[rj.id], qty: e.target.value } }))}
                            />
                            <MathInput
                              placeholder="Yield %"
                              className="w-14"
                              value={finishForm[rj.id]?.eff || ''}
                              onChange={e => setFinishForm(f => ({ ...f, [rj.id]: { ...f[rj.id], eff: e.target.value } }))}
                            />
                            <SubmitButton size="sm" variant="secondary" disabled={editRefining.isPending} problem={formProblem({
                              amount: { 'output SCU': finishForm[rj.id]?.qty },
                              optional: { yield: finishForm[rj.id]?.eff },
                            })} onSubmit={() => {
                              const f = finishForm[rj.id];
                              editRefining.mutate({ id: rj.id, d: { outputQuantity: Number(f.qty), efficiency: Number(f.eff) || 0, status: 'done', completedAt: new Date().toISOString() } }, { onSuccess: () => setFinishForm(f2 => { const n = { ...f2 }; delete n[rj.id]; return n; }) });
                            }}><CheckCircle size={12} /> Done</SubmitButton>
                          </>
                        )}
                        {needsSale && (
                          <Button size="sm" variant="secondary" onClick={() => openQuickSale(rj)}>
                            <DollarSign size={12} /> Sell
                          </Button>
                        )}
                        <Button variant="danger" size="sm" onClick={() => removeRefining.mutate(rj.id)}>
                          <Trash2 size={12} />
                        </Button>
                      </div>
                    </div>
                  )}

                  {qs && (
                    <div className="mx-3 mt-2 p-3 bg-[#0f1629] rounded-lg border border-[#1e2d4f]">
                      <p className="text-xs text-slate-400 mb-2">Record the sale for this refined ore</p>
                      <div className="flex gap-2 flex-wrap items-end">
                        <div className="flex-1 min-w-[130px]">
                          <p className="text-xs text-slate-500 mb-1">Commodity</p>
                          <input value={qs.commodity} onChange={e => setQuickSale(f => ({ ...f, [rj.id]: { ...f[rj.id]!, commodity: e.target.value } }))} placeholder="e.g. Quantanium" />
                        </div>
                        <div className="w-24">
                          <p className="text-xs text-slate-500 mb-1">Qty (SCU)</p>
                          <MathInput value={qs.qty} onChange={e => setQuickSale(f => ({ ...f, [rj.id]: { ...f[rj.id]!, qty: e.target.value } }))} placeholder="SCU" />
                        </div>
                        <div className="w-32">
                          <p className="text-xs text-slate-500 mb-1">Price / unit</p>
                          <MathInput value={qs.price} onChange={e => setQuickSale(f => ({ ...f, [rj.id]: { ...f[rj.id]!, price: e.target.value } }))} placeholder={currency} />
                        </div>
                        <div className="w-36">
                          <p className="text-xs text-slate-500 mb-1">Location (opt.)</p>
                          <LocationInput value={qs.location} onChange={v => setQuickSale(f => ({ ...f, [rj.id]: { ...f[rj.id]!, location: v } }))} placeholder="Where sold" />
                        </div>
                        {qs.qty && qs.price && (
                          <span className="text-sm text-emerald-400 font-semibold pb-0.5">
                            = {fmtCurrency(Number(qs.qty) * Number(qs.price), currency)}
                          </span>
                        )}
                        <div className="flex gap-1.5 pb-0.5">
                          <SubmitButton size="sm" disabled={addSale.isPending} problem={formProblem({
                            text: { commodity: qs.commodity },
                            amount: { quantity: qs.qty },
                            number: { price: qs.price },
                          })} onSubmit={() => {
                            addSale.mutate({ runId, refiningJobId: rj.id, commodity: qs.commodity, quantitySold: Number(qs.qty), pricePerUnit: Number(qs.price), location: qs.location || undefined }, { onSuccess: () => setQuickSale(f => ({ ...f, [rj.id]: null })) });
                          }}><CheckCircle size={12} /> Save</SubmitButton>
                          <Button size="sm" variant="secondary" onClick={() => setQuickSale(f => ({ ...f, [rj.id]: null }))}>Cancel</Button>
                        </div>
                      </div>
                      <SellPriceHint className="mt-2" commodity={qs.commodity} currency={currency}
                        onUse={o => setQuickSale(f => ({ ...f, [rj.id]: { ...f[rj.id]!, price: String(o.price), location: o.terminal } }))} />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* ── Manual sale (not linked to a refining job) ── */}
      <Card>
        <CardHeader><CardTitle>Record Sale</CardTitle></CardHeader>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <select value={saleForm.refiningJobId} onChange={e => setSaleForm(f => ({ ...f, refiningJobId: e.target.value }))}>
            <option value="">Link refining job (optional)</option>
            {(refiningJobs as any[]).filter((rj: any) => rj.status === 'done').map((rj: any) => (
              <option key={rj.id} value={rj.id}>{rj.output_material} — {rj.input_quantity} SCU in</option>
            ))}
          </select>
          <input placeholder="Commodity" value={saleForm.commodity} onChange={e => setSaleForm(f => ({ ...f, commodity: e.target.value }))} />
          <MathInput placeholder="Qty sold (SCU)" value={saleForm.quantitySold} onChange={e => setSaleForm(f => ({ ...f, quantitySold: e.target.value }))} />
          <MathInput placeholder="Price per unit" value={saleForm.pricePerUnit} onChange={e => setSaleForm(f => ({ ...f, pricePerUnit: e.target.value }))} />
          <LocationInput placeholder="Location (optional)" value={saleForm.location} onChange={v => setSaleForm(f => ({ ...f, location: v }))} />
          {saleForm.quantitySold && saleForm.pricePerUnit && (
            <div className="flex items-center text-emerald-400 text-sm font-semibold">
              = {fmtCurrency(Number(saleForm.quantitySold) * Number(saleForm.pricePerUnit), currency)}
            </div>
          )}
        </div>
        <SellPriceHint className="mt-2" commodity={saleForm.commodity} currency={currency}
          onUse={o => setSaleForm(f => ({ ...f, pricePerUnit: String(o.price), location: o.terminal }))} />
        <SubmitButton className="mt-2" size="sm" disabled={addSale.isPending} problem={formProblem({
          text: { commodity: saleForm.commodity },
          amount: { quantity: saleForm.quantitySold },
          number: { price: saleForm.pricePerUnit },
        })} onSubmit={() => {
          addSale.mutate({ runId, refiningJobId: saleForm.refiningJobId ? Number(saleForm.refiningJobId) : undefined, commodity: saleForm.commodity, quantitySold: Number(saleForm.quantitySold), pricePerUnit: Number(saleForm.pricePerUnit), location: saleForm.location || undefined }, { onSuccess: () => setSaleForm({ refiningJobId: '', commodity: '', quantitySold: '', pricePerUnit: '', location: '' }) });
        }}><DollarSign size={13} /> Record Sale</SubmitButton>
      </Card>

      {/* ── Sales log ── */}
      {(sales as any[]).length > 0 && (
        <Card>
          <CardHeader><CardTitle>Sales</CardTitle></CardHeader>
          <Table>
            <thead><tr><Th>Commodity</Th><Th>Qty</Th><Th>Price/unit</Th><Th>Revenue</Th><Th>Location</Th><Th /></tr></thead>
            <tbody>
              {(sales as any[]).map((s: any) => {
                const es = editingSale[s.id];
                return (
                  <Tr key={s.id}>
                    {es ? (
                      <>
                        <Td><input className="w-full" value={es.commodity} onChange={e => setEditingSale(f => ({ ...f, [s.id]: { ...f[s.id], commodity: e.target.value } }))} /></Td>
                        <Td><MathInput className="w-20" value={String(es.quantity_sold)} onChange={e => setEditingSale(f => ({ ...f, [s.id]: { ...f[s.id], quantity_sold: e.target.value } }))} /></Td>
                        <Td><MathInput className="w-24" value={String(es.price_per_unit)} onChange={e => setEditingSale(f => ({ ...f, [s.id]: { ...f[s.id], price_per_unit: e.target.value } }))} /></Td>
                        <Td className="text-emerald-400">{fmtCurrency(Number(es.quantity_sold) * Number(es.price_per_unit), currency)}</Td>
                        <Td><input className="w-full" value={es.location || ''} onChange={e => setEditingSale(f => ({ ...f, [s.id]: { ...f[s.id], location: e.target.value } }))} placeholder="Optional" /></Td>
                        <Td>
                          <div className="flex gap-1">
                            <SubmitButton size="sm" disabled={editSale.isPending} problem={formProblem({
                              text: { commodity: es.commodity },
                              amount: { quantity: es.quantity_sold },
                              number: { price: es.price_per_unit },
                            })} onSubmit={() => {
                              editSale.mutate({ id: s.id, d: { commodity: es.commodity, quantitySold: Number(es.quantity_sold), pricePerUnit: Number(es.price_per_unit), location: es.location || undefined } }, { onSuccess: () => setEditingSale(f => { const n = { ...f }; delete n[s.id]; return n; }) });
                            }}><CheckCircle size={12} /></SubmitButton>
                            <Button size="sm" variant="secondary" onClick={() => setEditingSale(f => { const n = { ...f }; delete n[s.id]; return n; })}>✕</Button>
                          </div>
                        </Td>
                      </>
                    ) : (
                      <>
                        <Td className="font-medium text-slate-200">{s.commodity}</Td>
                        <Td>{s.quantity_sold}</Td>
                        <Td>{fmtCurrency(s.price_per_unit, currency)}</Td>
                        <Td className="text-emerald-400 font-semibold">{fmtCurrency(s.total_revenue, currency)}</Td>
                        <Td className="text-slate-500">{s.location || '—'}</Td>
                        <Td>
                          <div className="flex gap-1">
                            <Button size="sm" variant="secondary" onClick={() => setEditingSale(f => ({ ...f, [s.id]: { ...s } }))}><Pencil size={11} /></Button>
                            <Button variant="danger" size="sm" onClick={() => removeSale.mutate(s.id)}><Trash2 size={12} /></Button>
                          </div>
                        </Td>
                      </>
                    )}
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
      )}
    </div>
  );
}

// ─── Sub-panel: Trading ───────────────────────────────────────────────────────
function TradingPanel({ runId, currency }: { runId: number; currency: string }) {
  const qc = useQueryClient();
  const { data: entries = [] } = useQuery({ queryKey: ['trading', runId], queryFn: () => tradingApi.getForRun(runId) });

  const [buyForm, setBuyForm] = useState({ commodity: '', boxQuantity: '', scuPerBox: '', buyPricePerUnit: '', buyLocation: '', sellLocation: '' });
  const [sellForm, setSellForm] = useState<{ [entryId: number]: { qty: string; price: string; location: string } }>({});

  const addEntry = useMutation({
    mutationFn: (d: unknown) => tradingApi.create(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['trading', runId] });
      qc.invalidateQueries({ queryKey: ['run', runId] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
  const removeEntry = useMutation({
    mutationFn: (id: number) => tradingApi.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['trading', runId] });
      qc.invalidateQueries({ queryKey: ['run', runId] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });
  const recordSale = useMutation({
    mutationFn: (d: unknown) => salesApi.create(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['trading', runId] });
      qc.invalidateQueries({ queryKey: ['run', runId] });
      qc.invalidateQueries({ queryKey: ['inventory'] });
    },
  });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>Buy Commodity</CardTitle></CardHeader>
        <div className="grid grid-cols-3 gap-2">
          <input placeholder="Commodity" value={buyForm.commodity} onChange={e => setBuyForm(f => ({ ...f, commodity: e.target.value }))} />
          <div className="flex items-center gap-1.5 col-span-2">
            <MathInput placeholder="Boxes" className="flex-1" value={buyForm.boxQuantity} onChange={e => setBuyForm(f => ({ ...f, boxQuantity: e.target.value }))} />
            <span className="text-slate-600 text-xs shrink-0">×</span>
            <MathInput placeholder="SCU ea" className="flex-1" value={buyForm.scuPerBox} onChange={e => setBuyForm(f => ({ ...f, scuPerBox: e.target.value }))} />
            {buyForm.boxQuantity && buyForm.scuPerBox && (
              <span className="text-orange-400 text-xs font-medium shrink-0">
                = {Number(buyForm.boxQuantity) * Number(buyForm.scuPerBox)} SCU
              </span>
            )}
          </div>
          <MathInput placeholder="Price per box" value={buyForm.buyPricePerUnit} onChange={e => setBuyForm(f => ({ ...f, buyPricePerUnit: e.target.value }))} />
          <LocationInput placeholder="Buy location" value={buyForm.buyLocation} onChange={v => setBuyForm(f => ({ ...f, buyLocation: v }))} />
          <input placeholder="Planned sell location" value={buyForm.sellLocation} onChange={e => setBuyForm(f => ({ ...f, sellLocation: e.target.value }))} />
          {buyForm.boxQuantity && buyForm.buyPricePerUnit && (
            <div className="flex items-center text-red-400 text-sm font-semibold col-span-3">
              Cost: {fmtCurrency(Number(buyForm.boxQuantity) * Number(buyForm.buyPricePerUnit), currency)}
            </div>
          )}
        </div>
        <SellPriceHint className="mt-2" commodity={buyForm.commodity} currency={currency} useLabel="Plan to sell here"
          onUse={o => setBuyForm(f => ({ ...f, sellLocation: o.terminal }))} />
        <SubmitButton className="mt-2" size="sm" disabled={addEntry.isPending} problem={formProblem({
          text: { commodity: buyForm.commodity },
          amount: { boxes: buyForm.boxQuantity, 'SCU each': buyForm.scuPerBox },
          number: { 'price per box': buyForm.buyPricePerUnit },
        })} onSubmit={() => {
          addEntry.mutate({
            runId,
            commodity:       buyForm.commodity,
            boxQuantity:     Number(buyForm.boxQuantity),
            scuPerBox:       Number(buyForm.scuPerBox),
            buyPricePerUnit: Number(buyForm.buyPricePerUnit),
            buyLocation:     buyForm.buyLocation  || undefined,
            sellLocation:    buyForm.sellLocation || undefined,
          }, { onSuccess: () => setBuyForm({ commodity: '', boxQuantity: '', scuPerBox: '', buyPricePerUnit: '', buyLocation: '', sellLocation: '' }) });
        }}><Plus size={13} /> Record Purchase</SubmitButton>
      </Card>

      {(entries as any[]).length > 0 && (
        <div className="space-y-3">
          {(entries as any[]).map((e: any) => {
            const remaining = e.quantity_bought - (e.sold_quantity ?? 0);
            const margin = e.revenue > 0 ? e.revenue - e.total_cost : null;
            const sf = sellForm[e.id] || { qty: '', price: '', location: '' };
            return (
              <Card key={e.id}>
                <div className="flex items-start justify-between mb-2">
                  <div>
                    <span className="font-semibold text-slate-200">{e.commodity}</span>
                    <span className="ml-2 text-xs text-slate-500">{e.buy_location || '?'} → {e.sell_location || '?'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge label={e.status} />
                    <Button variant="danger" size="sm" onClick={() => removeEntry.mutate(e.id)}><Trash2 size={12} /></Button>
                  </div>
                </div>
                <div className="grid grid-cols-4 gap-3 text-sm mb-3">
                  <div>
                    <p className="text-xs text-slate-500">Bought</p>
                    {e.box_quantity != null && e.scu_per_box != null
                      ? <p className="text-orange-400 font-medium">{e.box_quantity} × {e.scu_per_box} = {e.quantity_bought} SCU</p>
                      : <p className="text-slate-200">{e.quantity_bought} SCU</p>
                    }
                    <p className="text-xs text-slate-500">@ {fmtCurrency(e.buy_price_per_unit, currency)}/{e.box_quantity != null ? 'box' : 'SCU'}</p>
                  </div>
                  <div><p className="text-xs text-slate-500">Cost</p><p className="text-red-400">{fmtCurrency(e.total_cost, currency)}</p></div>
                  <div><p className="text-xs text-slate-500">Revenue</p><p className="text-emerald-400">{fmtCurrency(e.revenue, currency)}</p></div>
                  <div><p className="text-xs text-slate-500">Margin</p><p className={margin != null ? profitColor(margin) : 'text-slate-500'}>{margin != null ? fmtCurrency(margin, currency) : '—'}</p></div>
                </div>
                {remaining > 0 && (
                  <div className="border-t border-[#1e2d4f] pt-2">
                    <p className="text-xs text-slate-500 mb-1.5">Record sale ({remaining} remaining)</p>
                    <div className="flex gap-2">
                      <MathInput placeholder={`Qty (max ${remaining})`} className="w-28" value={sf.qty} onChange={ev => setSellForm(f => ({ ...f, [e.id]: { ...f[e.id], qty: ev.target.value } }))} />
                      <MathInput placeholder="Price/unit" className="w-28" value={sf.price} onChange={ev => setSellForm(f => ({ ...f, [e.id]: { ...f[e.id], price: ev.target.value } }))} />
                      <LocationInput placeholder="Location" className="w-32" value={sf.location ?? ''} onChange={v => setSellForm(f => ({ ...f, [e.id]: { ...sf, ...f[e.id], location: v } }))} />
                      <SubmitButton size="sm" disabled={recordSale.isPending} problem={formProblem({
                        amount: { quantity: sf.qty },
                        number: { price: sf.price },
                      })} onSubmit={() => {
                        recordSale.mutate({ runId, tradingEntryId: e.id, commodity: e.commodity, quantitySold: Number(sf.qty), pricePerUnit: Number(sf.price), location: sf.location || undefined }, { onSuccess: () => setSellForm(f => ({ ...f, [e.id]: { qty: '', price: '', location: '' } })) });
                      }}><DollarSign size={12} /> Sell</SubmitButton>
                    </div>
                    <SellPriceHint className="mt-2" commodity={e.commodity} currency={currency}
                      onUse={o => setSellForm(f => ({ ...f, [e.id]: { ...sf, ...f[e.id], price: String(o.price), location: o.terminal } }))} />
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Sub-panel: Hauling ───────────────────────────────────────────────────────
function HaulingPanel({ runId, currency }: { runId: number; currency: string }) {
  const qc = useQueryClient();
  const { data: jobs = [] } = useQuery({
    queryKey: ['hauling', runId],
    queryFn: () => haulingApi.getForRun(runId),
  });

  type LegDraft = { key: string; cargoType: string; quantity: string; scuAmount: string; pickupLocation: string; dropoffLocation: string };
  const newLeg = (): LegDraft => ({ key: Math.random().toString(36).slice(2), cargoType: '', quantity: '', scuAmount: '', pickupLocation: '', dropoffLocation: '' });

  const [form, setForm] = useState({ agreedPayout: '', bonusPayout: '', notes: '', defaultPickup: '', defaultDropoff: '', legs: [newLeg()] });
  const [addingLeg,     setAddingLeg]     = useState<Record<number, LegDraft>>({});
  const [editingJob,    setEditingJob]    = useState<Record<number, any>>({});
  const [editingLeg,    setEditingLeg]    = useState<Record<number, any>>({});
  const [openJobs,      setOpenJobs]      = useState<Record<number, boolean>>({});
  const [openDoneLegs,  setOpenDoneLegs]  = useState<Record<number, boolean>>({});
  const [doneJobsOpen,  setDoneJobsOpen]  = useState(false);

  const inv = () => {
    qc.invalidateQueries({ queryKey: ['hauling', runId] });
    qc.invalidateQueries({ queryKey: ['run', runId] });
  };
  const add       = useMutation({ mutationFn: (d: unknown)                              => haulingApi.create(d),                onSuccess: inv });
  const remove    = useMutation({ mutationFn: (id: number)                              => haulingApi.remove(id),               onSuccess: inv });
  const updateJob = useMutation({ mutationFn: ({ id, d }: { id: number; d: unknown })   => haulingApi.update(id, d),            onSuccess: inv });
  const addLeg    = useMutation({ mutationFn: ({ jobId, d }: { jobId: number; d: unknown }) => haulingApi.addLeg(jobId, d),     onSuccess: inv });
  const updLeg    = useMutation({ mutationFn: ({ id, d }: { id: number; d: unknown })   => haulingApi.updateLeg(id, d),        onSuccess: inv });
  const delLeg    = useMutation({ mutationFn: (id: number)                              => haulingApi.removeLeg(id),           onSuccess: inv });

  const totalEarned  = (jobs as any[]).filter((j: any) => j.status === 'delivered').reduce((s: number, j: any) => s + j.agreed_payout + (j.bonus_payout || 0), 0);
  const totalPending = (jobs as any[]).filter((j: any) => j.status !== 'delivered').reduce((s: number, j: any) => s + j.agreed_payout, 0);

  const NEXT: Record<string, { status: string; label: string }> = {
    pending:    { status: 'in_transit', label: 'Mark Picked Up' },
    in_transit: { status: 'delivered',  label: 'Mark Delivered' },
  };

  const setLegForm   = (key: string, p: Partial<LegDraft>) =>
    setForm(f => ({ ...f, legs: f.legs.map(l => l.key === key ? { ...l, ...p } : l) }));
  const removeFormLeg = (key: string) =>
    setForm(f => ({ ...f, legs: f.legs.filter(l => l.key !== key) }));

  const submitForm = () => {
    const legs = form.legs.filter(l => l.cargoType || l.pickupLocation || l.dropoffLocation || l.scuAmount);
    add.mutate({
      runId,
      agreedPayout:     Number(form.agreedPayout),
      bonusPayout:      Number(form.bonusPayout) || 0,
      notes:            form.notes || undefined,
      pickupLocation:   form.defaultPickup   || undefined,
      deliveryLocation: form.defaultDropoff  || undefined,
      legs: legs.map(l => ({
        cargoType:       l.cargoType       || undefined,
        quantity:        l.quantity        ? Number(l.quantity)  : undefined,
        scuAmount:       l.scuAmount       ? Number(l.scuAmount) : undefined,
        pickupLocation:  l.pickupLocation  || undefined,
        dropoffLocation: l.dropoffLocation || undefined,
      })),
    }, {
      onSuccess: () => setForm({ agreedPayout: '', bonusPayout: '', notes: '', defaultPickup: '', defaultDropoff: '', legs: [newLeg()] }),
    });
  };

  return (
    <div className="space-y-4">
      {(jobs as any[]).length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          <StatCard label="Contracts"   value={String((jobs as any[]).length)} />
          <StatCard label="Earned"      value={fmtCurrency(totalEarned,  currency)} trend="up" />
          <StatCard label="Pending"     value={fmtCurrency(totalPending, currency)} />
        </div>
      )}

      {/* ── Add Contract Form ── */}
      <Card>
        <CardHeader><CardTitle>Add Hauling Contract</CardTitle></CardHeader>

        {/* Job-level fields */}
        <div className="grid grid-cols-3 gap-2 mb-3">
          <MathInput placeholder="Agreed payout *" value={form.agreedPayout}
            onChange={e => setForm(f => ({ ...f, agreedPayout: e.target.value }))} />
          <MathInput placeholder="Bonus (optional)" value={form.bonusPayout}
            onChange={e => setForm(f => ({ ...f, bonusPayout: e.target.value }))} />
          <input placeholder="Notes (optional)" value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
        </div>

        {/* Default route — propagates to all legs */}
        <div className="flex items-center gap-2 mb-3">
          <span className="text-xs text-slate-500 shrink-0">Default route:</span>
          <input placeholder="Default pickup" className="flex-1 min-w-[110px]" value={form.defaultPickup}
            onChange={e => {
              const val = e.target.value;
              setForm(f => ({
                ...f,
                defaultPickup: val,
                legs: f.legs.map(l =>
                  (!l.pickupLocation || l.pickupLocation === f.defaultPickup)
                    ? { ...l, pickupLocation: val } : l
                ),
              }));
            }} />
          <span className="text-slate-600 text-xs shrink-0">→</span>
          <input placeholder="Default drop-off" className="flex-1 min-w-[110px]" value={form.defaultDropoff}
            onChange={e => {
              const val = e.target.value;
              setForm(f => ({
                ...f,
                defaultDropoff: val,
                legs: f.legs.map(l =>
                  (!l.dropoffLocation || l.dropoffLocation === f.defaultDropoff)
                    ? { ...l, dropoffLocation: val } : l
                ),
              }));
            }} />
        </div>

        {/* Leg rows */}
        <div className="mb-3">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Pickup &amp; Delivery Legs</p>
            <Button size="sm" variant="secondary"
              onClick={() => setForm(f => ({ ...f, legs: [...f.legs, { ...newLeg(), pickupLocation: f.defaultPickup, dropoffLocation: f.defaultDropoff }] }))}>
              <Plus size={11} /> Add leg
            </Button>
          </div>
          <div className="space-y-2">
            {form.legs.map((leg, idx) => (
              <div key={leg.key} className="flex items-center gap-1.5 flex-wrap">
                <span className="text-xs text-slate-600 w-4 shrink-0">{idx + 1}.</span>
                <div className="flex-1 min-w-[120px]">
                  <input placeholder="Cargo type" value={leg.cargoType}
                    onChange={e => setLegForm(leg.key, { cargoType: e.target.value })} />
                </div>
                <div className="w-14">
                  <MathInput placeholder="Qty" value={leg.quantity}
                    onChange={e => setLegForm(leg.key, { quantity: e.target.value })} />
                </div>
                <span className="text-slate-600 text-xs shrink-0">×</span>
                <div className="w-20">
                  <MathInput placeholder="SCU ea" value={leg.scuAmount}
                    onChange={e => setLegForm(leg.key, { scuAmount: e.target.value })} />
                </div>
                <div className="flex-1 min-w-[110px]">
                  <input placeholder="Pickup location" value={leg.pickupLocation}
                    onChange={e => setLegForm(leg.key, { pickupLocation: e.target.value })} />
                </div>
                <span className="text-slate-600 text-xs shrink-0">→</span>
                <div className="flex-1 min-w-[110px]">
                  <input placeholder="Drop-off location" value={leg.dropoffLocation}
                    onChange={e => setLegForm(leg.key, { dropoffLocation: e.target.value })} />
                </div>
                {form.legs.length > 1 && (
                  <button onClick={() => removeFormLeg(leg.key)}
                    className="text-slate-600 hover:text-red-400 shrink-0">
                    <X size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        <SubmitButton size="sm" onSubmit={submitForm} disabled={add.isPending} problem={formProblem({
          number: { 'agreed payout': form.agreedPayout },
          optional: {
            bonus: form.bonusPayout,
            'leg quantity': form.legs.find(l => l.quantity && !isNumber(l.quantity))?.quantity,
            'leg SCU': form.legs.find(l => l.scuAmount && !isNumber(l.scuAmount))?.scuAmount,
          },
        })}>
          <Plus size={13} /> Add Contract
        </SubmitButton>
      </Card>

      {/* ── Job cards (shared renderer) ── */}
      {(() => {
        const activeJobs = (jobs as any[]).filter((j: any) => j.status !== 'delivered');
        const doneJobs   = (jobs as any[]).filter((j: any) => j.status === 'delivered');

        const renderJobCard = (j: any) => {
          const legs    = j.legs || [];
          const hasLegs = legs.length > 0;
          const ej      = editingJob[j.id];
          const addingL = addingLeg[j.id];

          const isOpen   = openJobs[j.id] !== undefined ? openJobs[j.id] : true;
          const toggleOpen = () => setOpenJobs(f => ({ ...f, [j.id]: !isOpen }));

          const activeLegs  = legs.filter((l: any) => l.status !== 'delivered');
          const doneLegs    = legs.filter((l: any) => l.status === 'delivered');
          const doneLegsOpen = openDoneLegs[j.id] ?? false;

          return (
            <Card key={j.id}>
              {ej ? (
                /* ── Edit job ── */
                <div className="space-y-2">
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <p className="text-xs text-slate-500 mb-1">Agreed payout</p>
                      <MathInput value={String(ej.agreed_payout ?? '')}
                        onChange={e => setEditingJob(f => ({ ...f, [j.id]: { ...f[j.id], agreed_payout: e.target.value } }))} />
                    </div>
                    <div>
                      <p className="text-xs text-slate-500 mb-1">Bonus</p>
                      <MathInput value={ej.bonus_payout != null ? String(ej.bonus_payout) : ''} placeholder="0"
                        onChange={e => setEditingJob(f => ({ ...f, [j.id]: { ...f[j.id], bonus_payout: e.target.value } }))} />
                    </div>
                    <div>
                      <p className="text-xs text-slate-500 mb-1">Notes</p>
                      <input value={ej.notes || ''} placeholder="Notes"
                        onChange={e => setEditingJob(f => ({ ...f, [j.id]: { ...f[j.id], notes: e.target.value } }))} />
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <SubmitButton size="sm" disabled={updateJob.isPending} problem={formProblem({
                      number: { 'agreed payout': ej.agreed_payout },
                      optional: { bonus: ej.bonus_payout },
                    })} onSubmit={() => {
                      updateJob.mutate({ id: j.id, d: {
                        agreedPayout: Number(ej.agreed_payout),
                        bonusPayout:  Number(ej.bonus_payout) || 0,
                        notes:        ej.notes || undefined,
                      }}, { onSuccess: () => setEditingJob(f => { const n = { ...f }; delete n[j.id]; return n; }) });
                    }}><CheckCircle size={12} /> Save</SubmitButton>
                    <Button size="sm" variant="secondary"
                      onClick={() => setEditingJob(f => { const n = { ...f }; delete n[j.id]; return n; })}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  {/* ── Collapsible header ── */}
                  <div className="flex items-center gap-2">
                    <button onClick={toggleOpen} className="flex items-center gap-1.5 flex-1 min-w-0 text-left">
                      <ChevronRight size={13} className={`text-slate-500 shrink-0 transition-transform duration-150 ${isOpen ? 'rotate-90' : ''}`} />
                      <span className="font-semibold text-slate-200 truncate">
                        {hasLegs
                          ? `${activeLegs.length}/${legs.length} legs remaining${(() => { const t = legs.reduce((s: number, l: any) => s + ((l.quantity || 1) * (l.scu_amount || 0)), 0); return t > 0 ? ` · ${t} SCU` : ''; })()}`
                          : (j.cargo_type || 'Unnamed cargo')}
                      </span>
                      <Badge label={j.status} />
                    </button>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-sm text-emerald-400 font-semibold mr-1">
                        {fmtCurrency(j.agreed_payout + (j.bonus_payout || 0), currency)}
                      </span>
                      <Button size="sm" variant="secondary"
                        onClick={() => setEditingJob(f => ({ ...f, [j.id]: { ...j } }))} title="Edit">
                        <Pencil size={11} />
                      </Button>
                      <Button variant="danger" size="sm" onClick={() => remove.mutate(j.id)}>
                        <Trash2 size={12} />
                      </Button>
                    </div>
                  </div>

                  {/* ── Collapsible body ── */}
                  {isOpen && (
                    <div className="mt-3">
                      {/* Payout strip */}
                      <div className="flex gap-4 text-sm mb-3 flex-wrap">
                        <div>
                          <p className="text-xs text-slate-500">Payout</p>
                          <p className="text-emerald-400 font-semibold">{fmtCurrency(j.agreed_payout, currency)}</p>
                        </div>
                        {(j.bonus_payout || 0) > 0 && (
                          <div>
                            <p className="text-xs text-slate-500">Bonus</p>
                            <p className="text-amber-400">{fmtCurrency(j.bonus_payout, currency)}</p>
                          </div>
                        )}
                        {(j.pickup_location || j.delivery_location) && (
                          <div>
                            <p className="text-xs text-slate-500">Route</p>
                            <p className="text-xs text-slate-400">{j.pickup_location || '?'} → {j.delivery_location || '?'}</p>
                          </div>
                        )}
                        {j.notes && (
                          <div>
                            <p className="text-xs text-slate-500">Notes</p>
                            <p className="text-xs text-slate-400 italic">{j.notes}</p>
                          </div>
                        )}
                      </div>

                      {/* Active legs */}
                      {hasLegs && (
                        <div className="space-y-0.5 border-t border-[#1e2d4f] pt-2 mb-2">
                          {activeLegs.map((leg: any) => {
                            const el       = editingLeg[leg.id];
                            const nextStep = NEXT[leg.status];
                            if (el) {
                              return (
                                <div key={leg.id} className="flex items-center gap-1.5 flex-wrap py-1.5">
                                  <div className="flex-1 min-w-[120px]">
                                    <input placeholder="Cargo" value={el.cargo_type || ''}
                                      onChange={e => setEditingLeg(f => ({ ...f, [leg.id]: { ...f[leg.id], cargo_type: e.target.value } }))} />
                                  </div>
                                  <div className="w-14">
                                    <MathInput placeholder="Qty" value={el.quantity != null ? String(el.quantity) : ''}
                                      onChange={e => setEditingLeg(f => ({ ...f, [leg.id]: { ...f[leg.id], quantity: e.target.value } }))} />
                                  </div>
                                  <span className="text-slate-600 text-xs shrink-0">×</span>
                                  <div className="w-20">
                                    <MathInput placeholder="SCU ea" value={el.scu_amount != null ? String(el.scu_amount) : ''}
                                      onChange={e => setEditingLeg(f => ({ ...f, [leg.id]: { ...f[leg.id], scu_amount: e.target.value } }))} />
                                  </div>
                                  <div className="flex-1 min-w-[110px]">
                                    <input placeholder="Pickup" value={el.pickup_location || ''}
                                      onChange={e => setEditingLeg(f => ({ ...f, [leg.id]: { ...f[leg.id], pickup_location: e.target.value } }))} />
                                  </div>
                                  <div className="flex-1 min-w-[110px]">
                                    <input placeholder="Drop-off" value={el.dropoff_location || ''}
                                      onChange={e => setEditingLeg(f => ({ ...f, [leg.id]: { ...f[leg.id], dropoff_location: e.target.value } }))} />
                                  </div>
                                  <div className="flex gap-1 shrink-0">
                                    <SubmitButton size="sm" disabled={updLeg.isPending} problem={formProblem({
                                      optional: { quantity: el.quantity, SCU: el.scu_amount },
                                    })} onSubmit={() => {
                                      updLeg.mutate({ id: leg.id, d: {
                                        cargoType:       el.cargo_type       || undefined,
                                        quantity:        el.quantity !== '' && el.quantity != null ? Number(el.quantity) : undefined,
                                        scuAmount:       el.scu_amount !== '' && el.scu_amount != null ? Number(el.scu_amount) : undefined,
                                        pickupLocation:  el.pickup_location  || undefined,
                                        dropoffLocation: el.dropoff_location || undefined,
                                      }}, { onSuccess: () => setEditingLeg(f => { const n = { ...f }; delete n[leg.id]; return n; }) });
                                    }}><CheckCircle size={11} /></SubmitButton>
                                    <Button size="sm" variant="secondary"
                                      onClick={() => setEditingLeg(f => { const n = { ...f }; delete n[leg.id]; return n; })}>
                                      <X size={11} />
                                    </Button>
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <div key={leg.id} className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-[#1a2444] transition-colors">
                                <div className={`w-2 h-2 rounded-full shrink-0 ${leg.status === 'in_transit' ? 'bg-amber-400 animate-pulse' : 'bg-slate-600'}`} />
                                <div className="flex-1 min-w-0 text-xs flex items-center gap-1.5 flex-wrap">
                                  {leg.cargo_type && <span className="font-medium text-slate-200">{leg.cargo_type}</span>}
                                  {leg.scu_amount != null && (
                                    <span className="text-orange-400">
                                      {leg.quantity != null
                                        ? `${leg.quantity} × ${leg.scu_amount} = ${leg.quantity * leg.scu_amount} SCU`
                                        : `${leg.scu_amount} SCU`}
                                    </span>
                                  )}
                                  {(leg.pickup_location || leg.dropoff_location) && (
                                    <span className="text-slate-500">{leg.pickup_location || '?'} → {leg.dropoff_location || '?'}</span>
                                  )}
                                  {leg.status === 'in_transit' && <Badge label="picked up" />}
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {nextStep && (
                                    <Button size="sm" variant={leg.status === 'in_transit' ? 'primary' : 'secondary'}
                                      onClick={() => updLeg.mutate({ id: leg.id, d: { status: nextStep.status } })}>
                                      <CheckCircle size={10} /> {nextStep.label}
                                    </Button>
                                  )}
                                  <Button size="sm" variant="secondary"
                                    onClick={() => setEditingLeg(f => ({ ...f, [leg.id]: { ...leg } }))}>
                                    <Pencil size={10} />
                                  </Button>
                                  <Button variant="danger" size="sm" onClick={() => delLeg.mutate(leg.id)}>
                                    <Trash2 size={10} />
                                  </Button>
                                </div>
                              </div>
                            );
                          })}

                          {/* Delivered legs — collapsed sub-section */}
                          {doneLegs.length > 0 && (
                            <div className="mt-1">
                              <button
                                onClick={() => setOpenDoneLegs(f => ({ ...f, [j.id]: !doneLegsOpen }))}
                                className="flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-400 pl-1 py-1">
                                <ChevronRight size={11} className={`transition-transform ${doneLegsOpen ? 'rotate-90' : ''}`} />
                                Delivered ({doneLegs.length})
                              </button>
                              {doneLegsOpen && (
                                <div className="space-y-0.5 ml-2 mt-0.5">
                                  {doneLegs.map((leg: any) => {
                                    const el = editingLeg[leg.id];
                                    if (el) {
                                      return (
                                        <div key={leg.id} className="flex items-center gap-1.5 flex-wrap py-1.5">
                                          <div className="flex-1 min-w-[120px]">
                                            <input placeholder="Cargo" value={el.cargo_type || ''}
                                              onChange={e => setEditingLeg(f => ({ ...f, [leg.id]: { ...f[leg.id], cargo_type: e.target.value } }))} />
                                          </div>
                                          <div className="w-14">
                                            <MathInput placeholder="Qty" value={el.quantity != null ? String(el.quantity) : ''}
                                              onChange={e => setEditingLeg(f => ({ ...f, [leg.id]: { ...f[leg.id], quantity: e.target.value } }))} />
                                          </div>
                                          <span className="text-slate-600 text-xs shrink-0">×</span>
                                          <div className="w-20">
                                            <MathInput placeholder="SCU ea" value={el.scu_amount != null ? String(el.scu_amount) : ''}
                                              onChange={e => setEditingLeg(f => ({ ...f, [leg.id]: { ...f[leg.id], scu_amount: e.target.value } }))} />
                                          </div>
                                          <div className="flex-1 min-w-[110px]">
                                            <input placeholder="Pickup" value={el.pickup_location || ''}
                                              onChange={e => setEditingLeg(f => ({ ...f, [leg.id]: { ...f[leg.id], pickup_location: e.target.value } }))} />
                                          </div>
                                          <div className="flex-1 min-w-[110px]">
                                            <input placeholder="Drop-off" value={el.dropoff_location || ''}
                                              onChange={e => setEditingLeg(f => ({ ...f, [leg.id]: { ...f[leg.id], dropoff_location: e.target.value } }))} />
                                          </div>
                                          <div className="flex gap-1 shrink-0">
                                            <SubmitButton size="sm" disabled={updLeg.isPending} problem={formProblem({
                                              optional: { quantity: el.quantity, SCU: el.scu_amount },
                                            })} onSubmit={() => {
                                              updLeg.mutate({ id: leg.id, d: {
                                                cargoType:       el.cargo_type       || undefined,
                                                quantity:        el.quantity !== '' && el.quantity != null ? Number(el.quantity) : undefined,
                                                scuAmount:       el.scu_amount !== '' && el.scu_amount != null ? Number(el.scu_amount) : undefined,
                                                pickupLocation:  el.pickup_location  || undefined,
                                                dropoffLocation: el.dropoff_location || undefined,
                                              }}, { onSuccess: () => setEditingLeg(f => { const n = { ...f }; delete n[leg.id]; return n; }) });
                                            }}><CheckCircle size={11} /></SubmitButton>
                                            <Button size="sm" variant="secondary"
                                              onClick={() => setEditingLeg(f => { const n = { ...f }; delete n[leg.id]; return n; })}>
                                              <X size={11} />
                                            </Button>
                                          </div>
                                        </div>
                                      );
                                    }
                                    return (
                                      <div key={leg.id} className="flex items-center gap-2 px-2 py-1 rounded-lg opacity-50">
                                        <div className="w-2 h-2 rounded-full shrink-0 bg-emerald-400" />
                                        <div className="flex-1 min-w-0 text-xs flex items-center gap-1.5 flex-wrap">
                                          {leg.cargo_type && <span className="line-through text-slate-500">{leg.cargo_type}</span>}
                                          {leg.scu_amount != null && (
                                            <span className="text-slate-500">
                                              {leg.quantity != null
                                                ? `${leg.quantity} × ${leg.scu_amount} = ${leg.quantity * leg.scu_amount} SCU`
                                                : `${leg.scu_amount} SCU`}
                                            </span>
                                          )}
                                          {(leg.pickup_location || leg.dropoff_location) && (
                                            <span className="text-slate-600">{leg.pickup_location || '?'} → {leg.dropoff_location || '?'}</span>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                          <Button size="sm" variant="secondary"
                                            onClick={() => setEditingLeg(f => ({ ...f, [leg.id]: { ...leg } }))}>
                                            <Pencil size={10} />
                                          </Button>
                                          <Button variant="danger" size="sm" onClick={() => delLeg.mutate(leg.id)}>
                                            <Trash2 size={10} />
                                          </Button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Legacy single-loc fallback */}
                      {!hasLegs && (j.pickup_location || j.delivery_location) && (
                        <p className="text-xs text-slate-500 mb-2">
                          {j.pickup_location || '?'} → {j.delivery_location || '?'}
                          {j.scu_amount != null && ` · ${j.scu_amount} SCU`}
                        </p>
                      )}
                      {!hasLegs && j.status !== 'delivered' && NEXT[j.status] && (
                        <Button size="sm" variant={j.status === 'in_transit' ? 'primary' : 'secondary'}
                          onClick={() => updateJob.mutate({ id: j.id, d: { status: NEXT[j.status].status } })}>
                          <CheckCircle size={12} /> {NEXT[j.status].label}
                        </Button>
                      )}

                      {/* Add leg inline */}
                      {addingL ? (
                        <div className={`flex items-center gap-1.5 flex-wrap pt-2 ${hasLegs ? 'border-t border-[#1e2d4f]' : ''}`}>
                          <div className="flex-1 min-w-[120px]">
                            <input placeholder="Cargo type" value={addingL.cargoType}
                              onChange={e => setAddingLeg(f => ({ ...f, [j.id]: { ...f[j.id], cargoType: e.target.value } }))} />
                          </div>
                          <div className="w-14">
                            <MathInput placeholder="Qty" value={addingL.quantity}
                              onChange={e => setAddingLeg(f => ({ ...f, [j.id]: { ...f[j.id], quantity: e.target.value } }))} />
                          </div>
                          <span className="text-slate-600 text-xs shrink-0">×</span>
                          <div className="w-20">
                            <MathInput placeholder="SCU ea" value={addingL.scuAmount}
                              onChange={e => setAddingLeg(f => ({ ...f, [j.id]: { ...f[j.id], scuAmount: e.target.value } }))} />
                          </div>
                          <div className="flex-1 min-w-[110px]">
                            <input placeholder="Pickup" value={addingL.pickupLocation}
                              onChange={e => setAddingLeg(f => ({ ...f, [j.id]: { ...f[j.id], pickupLocation: e.target.value } }))} />
                          </div>
                          <div className="flex-1 min-w-[110px]">
                            <input placeholder="Drop-off" value={addingL.dropoffLocation}
                              onChange={e => setAddingLeg(f => ({ ...f, [j.id]: { ...f[j.id], dropoffLocation: e.target.value } }))} />
                          </div>
                          <div className="flex gap-1 shrink-0">
                            <SubmitButton size="sm" disabled={addLeg.isPending} problem={formProblem({
                              optional: { quantity: addingL.quantity, SCU: addingL.scuAmount },
                            })} onSubmit={() => {
                              addLeg.mutate({ jobId: j.id, d: {
                                cargoType:       addingL.cargoType       || undefined,
                                quantity:        addingL.quantity        ? Number(addingL.quantity) : undefined,
                                scuAmount:       addingL.scuAmount       ? Number(addingL.scuAmount) : undefined,
                                pickupLocation:  addingL.pickupLocation  || undefined,
                                dropoffLocation: addingL.dropoffLocation || undefined,
                              }}, { onSuccess: () => setAddingLeg(f => { const n = { ...f }; delete n[j.id]; return n; }) });
                            }}><CheckCircle size={11} /> Add</SubmitButton>
                            <Button size="sm" variant="secondary"
                              onClick={() => setAddingLeg(f => { const n = { ...f }; delete n[j.id]; return n; })}>
                              <X size={11} />
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className={`mt-1 ${hasLegs ? 'border-t border-[#1e2d4f] pt-2' : ''}`}>
                          <Button size="sm" variant="secondary"
                            onClick={() => setAddingLeg(f => ({
                              ...f,
                              [j.id]: { key: '', cargoType: '', quantity: '', scuAmount: '', pickupLocation: j.pickup_location || '', dropoffLocation: j.delivery_location || '' },
                            }))}>
                            <Plus size={11} /> Add Leg
                          </Button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </Card>
          );
        };

        return (
          <>
            {/* Active contracts */}
            {activeJobs.length > 0 && (
              <div className="space-y-3">
                {activeJobs.map(renderJobCard)}
              </div>
            )}

            {/* Completed contracts — collapsed card */}
            {doneJobs.length > 0 && (
              <Card>
                <button className="flex items-center gap-2 w-full text-left"
                  onClick={() => setDoneJobsOpen(v => !v)}>
                  <ChevronRight size={13} className={`text-slate-500 transition-transform ${doneJobsOpen ? 'rotate-90' : ''}`} />
                  <CardTitle>Completed ({doneJobs.length})</CardTitle>
                  <span className="text-xs text-emerald-400 ml-1">
                    {fmtCurrency(doneJobs.reduce((s: number, j: any) => s + j.agreed_payout + (j.bonus_payout || 0), 0), currency)} earned
                  </span>
                </button>
                {doneJobsOpen && (
                  <div className="mt-3 space-y-3">
                    {doneJobs.map(renderJobCard)}
                  </div>
                )}
              </Card>
            )}

            {(jobs as any[]).length === 0 && (
              <div className="text-center py-8">
                <p className="text-slate-500 text-sm">No hauling contracts yet — add one above.</p>
              </div>
            )}
          </>
        );
      })()}
    </div>
  );
}

// ─── Sub-panel: Crafting ──────────────────────────────────────────────────────
function CraftingPanel({ runId, currency, gameId }: { runId: number; currency: string; gameId: number }) {
  const qc = useQueryClient();
  const { data: jobs = [] } = useQuery({ queryKey: ['crafting', runId], queryFn: () => craftingApi.getForRun(runId) });
  const { data: inventory = [] } = useQuery({ queryKey: ['inventory', gameId], queryFn: () => inventoryApi.list({ gameId }) });

  type InputForm = { invItemId: string; material: string; quantityRequired: string; costPerUnit: string };
  const DEFAULT_INPUT: InputForm = { invItemId: '', material: '', quantityRequired: '', costPerUnit: '' };

  const [jobForm, setJobForm] = useState({ outputItem: '', outputQuantity: '', estimatedValue: '' });
  const [inputForms, setInputForms] = useState<Record<number, InputForm>>({});
  const [expandedJobs, setExpandedJobs] = useState<Record<number, boolean>>({});
  const [finishing, setFinishing] = useState<any>(null);
  const [undone, setUndone] = useState<any>(null);
  const { data: blueprints = [] } = useQuery({ queryKey: ['blueprints-matrix'], queryFn: blueprintsApi.matrix, staleTime: 60 * 60 * 1000 });
  const blueprintNames = [...new Set((blueprints as any[]).map(b => String(b.output_name)))].sort();

  const refreshCrafting = useRefreshCrafting();
  const invAll = () => {
    refreshCrafting();
    qc.invalidateQueries({ queryKey: ['run', runId] });
  };

  const addJob = useMutation({ mutationFn: (d: unknown) => craftingApi.createJob(d), onSuccess: refreshCrafting });
  const removeJob = useMutation({ mutationFn: (id: number) => craftingApi.removeJob(id), onSuccess: invAll });
  const addInput = useMutation({
    mutationFn: ({ jobId, d }: { jobId: number; d: unknown }) => craftingApi.addInput(jobId, d),
    onSuccess: refreshCrafting,
  });
  const removeInput = useMutation({ mutationFn: (id: number) => craftingApi.removeInput(id), onSuccess: refreshCrafting });

  const inProgress = (jobs as any[]).filter((j: any) => j.status === 'in_progress');
  const completed  = (jobs as any[]).filter((j: any) => j.status === 'complete');

  // When user picks an inventory item, pre-fill material name + cost/unit
  const handleInvSelect = (jobId: number, invId: string) => {
    const item = (inventory as any[]).find((i: any) => String(i.id) === invId);
    if (item) {
      setInputForms(f => ({
        ...f,
        [jobId]: {
          ...(f[jobId] ?? DEFAULT_INPUT),
          invItemId: invId,
          material: item.item,
          costPerUnit: item.unit_cost != null ? String(item.unit_cost) : (f[jobId]?.costPerUnit ?? ''),
        },
      }));
    } else {
      setInputForms(f => ({ ...f, [jobId]: { ...(f[jobId] ?? DEFAULT_INPUT), invItemId: '' } }));
    }
  };

  return (
    <div className="space-y-4">
      {/* ── New job ── */}
      <Card>
        <CardHeader><CardTitle>New Crafting Job</CardTitle></CardHeader>
        <div className="grid grid-cols-3 gap-2">
          <input placeholder="Output item *" list="crafting-blueprints" value={jobForm.outputItem} onChange={e => setJobForm(f => ({ ...f, outputItem: e.target.value }))} />
          <MathInput placeholder="Output quantity *" value={jobForm.outputQuantity} onChange={e => setJobForm(f => ({ ...f, outputQuantity: e.target.value }))} />
          <MathInput placeholder="Est. sell value" value={jobForm.estimatedValue} onChange={e => setJobForm(f => ({ ...f, estimatedValue: e.target.value }))} />
        </div>
        <datalist id="crafting-blueprints">{blueprintNames.map(name => <option key={name} value={name} />)}</datalist>
        <MaterialsPreview gameId={gameId} item={jobForm.outputItem} quantity={jobForm.outputQuantity} currency={currency} />
        <SubmitButton className="mt-2" size="sm" disabled={addJob.isPending} problem={formProblem({
          text: { 'output item': jobForm.outputItem },
          amount: { 'output quantity': jobForm.outputQuantity },
          optional: { 'estimated sell value': jobForm.estimatedValue },
        })} onSubmit={() => {
          addJob.mutate({ runId, fillMaterials: true, outputItem: jobForm.outputItem, outputQuantity: Number(jobForm.outputQuantity), estimatedValue: jobForm.estimatedValue ? Number(jobForm.estimatedValue) : undefined }, { onSuccess: () => setJobForm({ outputItem: '', outputQuantity: '', estimatedValue: '' }) });
        }}><Plus size={13} /> Create Job</SubmitButton>
      </Card>

      <MaterialNames />
      {finishing && <FinishJobModal job={finishing} onClose={() => setFinishing(null)} />}
      {undone && <UndoneNotice undone={undone} />}

      {(jobs as any[]).length === 0 && (
        <p className="text-sm text-slate-500">No crafting jobs yet — create one above.</p>
      )}

      {/* ── In-progress jobs ── */}
      {inProgress.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wide">In Progress</h2>
          {inProgress.map((job: any) => {
            const inf = inputForms[job.id] ?? DEFAULT_INPUT;
            const totalInputCost = (job.inputs || []).reduce((s: number, i: any) => s + (i.total_cost ?? 0), 0);
            const margin = job.estimated_value != null ? job.estimated_value - totalInputCost : null;
            const expanded = expandedJobs[job.id] ?? true;
            return (
              <Card key={job.id}>
                {/* Header */}
                <div className="flex items-start justify-between mb-2">
                  <button
                    className="flex items-center gap-1.5 text-left min-w-0"
                    onClick={() => setExpandedJobs(f => ({ ...f, [job.id]: !expanded }))}
                  >
                    <ChevronRight size={13} className={`shrink-0 text-slate-500 transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`} />
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-200">{job.output_item}</span>
                      <span className="ml-2 text-sm text-slate-400">× {job.output_quantity}</span>
                    </div>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                    <Badge label={job.status} />
                    <Button size="sm" variant="secondary" onClick={() => { setUndone(null); setFinishing(job); }}>
                      <CheckCircle size={12} /> Finish…
                    </Button>
                    <Button variant="danger" size="sm" onClick={() => removeJob.mutate(job.id)}><Trash2 size={12} /></Button>
                  </div>
                </div>

                {expanded && (
                  <>
                    {/* Summary */}
                    <div className="grid grid-cols-3 gap-3 text-sm mb-3">
                      <div><p className="text-xs text-slate-500">Input cost</p><p className="text-red-400">{fmtCurrency(totalInputCost, currency)}</p></div>
                      <div><p className="text-xs text-slate-500">Est. value</p><p className="text-slate-200">{job.estimated_value != null ? fmtCurrency(job.estimated_value, currency) : '—'}</p></div>
                      <div><p className="text-xs text-slate-500">Est. margin</p><p className={margin != null ? profitColor(margin) : 'text-slate-500'}>{margin != null ? fmtCurrency(margin, currency) : '—'}</p></div>
                    </div>

                    {/* Inputs table */}
                    {(job.inputs || []).length > 0 && (
                      <Table>
                        <thead><tr><Th>Material</Th><Th>Needed</Th><Th>In inventory</Th><Th>Cost/unit</Th><Th>Total</Th><Th /></tr></thead>
                        <tbody>
                          {(job.inputs as any[]).map((inp: any) => (
                            <Tr key={inp.id}>
                              <Td className="text-slate-200">{inp.material}</Td>
                              <Td>{fmtAmount(inp.quantity_required, inp.unit)}</Td>
                              <Td><InStock needed={inp.quantity_required} inStock={inp.in_stock} unit={inp.unit} /></Td>
                              <Td className="text-slate-400">{inp.cost_per_unit != null ? fmtCurrency(inp.cost_per_unit, currency) : '—'}</Td>
                              <Td className="text-red-400">{inp.total_cost != null ? fmtCurrency(inp.total_cost, currency) : '—'}</Td>
                              <Td><Button variant="danger" size="sm" onClick={() => removeInput.mutate(inp.id)}><Trash2 size={12} /></Button></Td>
                            </Tr>
                          ))}
                        </tbody>
                      </Table>
                    )}

                    {/* Add input — inventory picker or free-text */}
                    <div className="mt-2 pt-2 border-t border-[#1e2d4f] space-y-1.5">
                      <p className="text-xs text-slate-500 font-medium">Add input material</p>
                      <div className="flex gap-2 flex-wrap items-end">
                        {(inventory as any[]).length > 0 && (
                          <div className="min-w-[180px] flex-1">
                            <p className="text-xs text-slate-400 mb-0.5">From inventory</p>
                            <select
                              className="text-xs w-full"
                              value={inf.invItemId}
                              onChange={e => handleInvSelect(job.id, e.target.value)}
                            >
                              <option value="">Pick item to pre-fill…</option>
                              {(inventory as any[]).map((item: any) => (
                                <option key={item.id} value={item.id}>
                                  {item.item} — {item.quantity} avail{item.unit_cost != null ? ` · ${fmtCurrency(item.unit_cost, currency)}/ea` : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <div className="min-w-[120px] flex-1">
                          <p className="text-xs text-slate-400 mb-0.5">Material</p>
                          <input
                            placeholder="Name"
                            list={MATERIAL_LIST}
                            value={inf.material}
                            onChange={e => setInputForms(f => ({ ...f, [job.id]: { ...(f[job.id] ?? DEFAULT_INPUT), material: e.target.value, invItemId: '' } }))}
                          />
                        </div>
                        <div className="w-20">
                          <p className="text-xs text-slate-400 mb-0.5">Qty</p>
                          <MathInput placeholder="Qty" value={inf.quantityRequired} onChange={e => setInputForms(f => ({ ...f, [job.id]: { ...(f[job.id] ?? DEFAULT_INPUT), quantityRequired: e.target.value } }))} />
                        </div>
                        <div className="w-24">
                          <p className="text-xs text-slate-400 mb-0.5">Cost/unit</p>
                          <MathInput placeholder={currency} value={inf.costPerUnit} onChange={e => setInputForms(f => ({ ...f, [job.id]: { ...(f[job.id] ?? DEFAULT_INPUT), costPerUnit: e.target.value } }))} />
                        </div>
                        <SubmitButton size="sm" disabled={addInput.isPending} problem={formProblem({
                          text: { material: inf.material },
                          amount: { quantity: inf.quantityRequired },
                          optional: { 'cost per unit': inf.costPerUnit },
                        })} onSubmit={() => {
                          addInput.mutate({ jobId: job.id, d: { material: inf.material, quantityRequired: Number(inf.quantityRequired), costPerUnit: inf.costPerUnit ? Number(inf.costPerUnit) : undefined } }, { onSuccess: () => setInputForms(f => ({ ...f, [job.id]: DEFAULT_INPUT })) });
                        }}><Plus size={12} /> Add</SubmitButton>
                      </div>
                    </div>
                  </>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* ── Completed jobs ── */}
      {completed.length > 0 && (
        <div className="space-y-2">
          <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wide">Completed ({completed.length})</h2>
          <Card className="p-0">
            <Table>
              <thead><tr><Th>Item</Th><Th>Qty</Th><Th>Input cost</Th><Th>Est. value</Th><Th>Margin</Th><Th /></tr></thead>
              <tbody>
                {completed.map((job: any) => {
                  const totalInputCost = (job.inputs || []).reduce((s: number, i: any) => s + (i.total_cost ?? 0), 0);
                  const margin = job.estimated_value != null ? job.estimated_value - totalInputCost : null;
                  return (
                    <Tr key={job.id} className="opacity-70">
                      <Td className="font-medium text-slate-300">{job.output_item}</Td>
                      <Td>{job.output_quantity}</Td>
                      <Td className="text-red-400">{fmtCurrency(totalInputCost, currency)}</Td>
                      <Td>{job.estimated_value != null ? fmtCurrency(job.estimated_value, currency) : '—'}</Td>
                      <Td className={margin != null ? profitColor(margin) : 'text-slate-500'}>{margin != null ? fmtCurrency(margin, currency) : '—'}</Td>
                      <Td><div className="flex justify-end gap-1"><UndoFinishButton job={job} onUndone={setUndone} /><Button variant="danger" size="sm" onClick={() => removeJob.mutate(job.id)}><Trash2 size={12} /></Button></div></Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>
        </div>
      )}
    </div>
  );
}

// ─── Sub-panel: Expenses ──────────────────────────────────────────────────────
function ExpensesPanel({ runId, currency }: { runId: number; currency: string }) {
  const qc = useQueryClient();
  const { data: expenses = [] } = useQuery({ queryKey: ['expenses', runId], queryFn: () => expensesApi.list({ runId }) });
  const [form, setForm] = useState({ category: 'fuel', itemName: '', quantity: '', unitPrice: '', notes: '' });
  const [editingExpense, setEditingExpense] = useState<Record<number, any>>({});

  const add = useMutation({
    mutationFn: (d: unknown) => expensesApi.create(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['expenses', runId] }); qc.invalidateQueries({ queryKey: ['run', runId] }); },
  });
  const editExp = useMutation({
    mutationFn: ({ id, d }: { id: number; d: unknown }) => expensesApi.update(id, d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['expenses', runId] }); qc.invalidateQueries({ queryKey: ['run', runId] }); },
  });
  const remove = useMutation({
    mutationFn: (id: number) => expensesApi.remove(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['expenses', runId] }); qc.invalidateQueries({ queryKey: ['run', runId] }); },
  });

  const runningTotal = (expenses as any[]).reduce((s: number, e: any) => s + e.amount, 0);

  const qty = Number(form.quantity) || 1;
  const unitPrice = Number(form.unitPrice) || 0;
  const lineTotal = qty * unitPrice;
  const showTotal = unitPrice > 0 && Number(form.quantity) > 1;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Add Expense / Investment</CardTitle>
          <span className="text-sm text-red-400 font-semibold">Total: {fmtCurrency(runningTotal, currency)}</span>
        </CardHeader>
        <div className="grid grid-cols-5 gap-2">
          <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))}>
            {EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{fmtLabel(c)}</option>)}
          </select>
          <input placeholder="Item name (e.g. Rieger C3)" value={form.itemName} onChange={e => setForm(f => ({ ...f, itemName: e.target.value }))} />
          <MathInput placeholder="Qty (optional)" value={form.quantity} onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))} />
          <MathInput placeholder="Unit price" value={form.unitPrice} onChange={e => setForm(f => ({ ...f, unitPrice: e.target.value }))} />
          <input placeholder="Notes" value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
        </div>
        <div className="flex items-center gap-4 mt-2">
          <SubmitButton size="sm" disabled={add.isPending} problem={formProblem({
            number: { 'unit price': form.unitPrice },
            optional: { quantity: form.quantity },
          })} onSubmit={() => {
            add.mutate({ runId, category: form.category, itemName: form.itemName || undefined, amount: lineTotal, notes: form.notes || undefined }, { onSuccess: () => setForm({ category: 'fuel', itemName: '', quantity: '', unitPrice: '', notes: '' }) });
          }}><Plus size={13} /> Add</SubmitButton>
          {showTotal && (
            <span className="text-sm text-slate-400">
              {Number(form.quantity).toLocaleString()} × {fmtCurrency(unitPrice, currency)}
              {' = '}
              <span className="text-red-400 font-semibold">{fmtCurrency(lineTotal, currency)}</span>
            </span>
          )}
        </div>
      </Card>

      {(expenses as any[]).length > 0 && (
        <Table>
          <thead><tr><Th>Category</Th><Th>Item</Th><Th>Amount</Th><Th>Date</Th><Th /></tr></thead>
          <tbody>
            {(expenses as any[]).map((e: any) => {
              const ee = editingExpense[e.id];
              return (
                <Tr key={e.id}>
                  {ee ? (
                    <>
                      <Td>
                        <select className="text-xs" value={ee.category} onChange={ev => setEditingExpense(f => ({ ...f, [e.id]: { ...f[e.id], category: ev.target.value } }))}>
                          {EXPENSE_CATEGORIES.map(c => <option key={c} value={c}>{fmtLabel(c)}</option>)}
                        </select>
                      </Td>
                      <Td><input className="w-full" value={ee.item_name || ''} placeholder="Item name" onChange={ev => setEditingExpense(f => ({ ...f, [e.id]: { ...f[e.id], item_name: ev.target.value } }))} /></Td>
                      <Td><MathInput className="w-28" value={String(ee.amount)} onChange={ev => setEditingExpense(f => ({ ...f, [e.id]: { ...f[e.id], amount: ev.target.value } }))} /></Td>
                      <Td><input type="date" className="text-xs w-32" value={ee.date || ''} onChange={ev => setEditingExpense(f => ({ ...f, [e.id]: { ...f[e.id], date: ev.target.value } }))} /></Td>
                      <Td>
                        <div className="flex gap-1">
                          <SubmitButton size="sm" disabled={editExp.isPending} problem={formProblem({
                            number: { amount: ee.amount },
                          })} onSubmit={() => {
                            editExp.mutate({ id: e.id, d: { category: ee.category, itemName: ee.item_name || undefined, amount: Number(ee.amount), notes: ee.notes || undefined, date: ee.date || undefined } }, { onSuccess: () => setEditingExpense(f => { const n = { ...f }; delete n[e.id]; return n; }) });
                          }}><CheckCircle size={12} /></SubmitButton>
                          <Button size="sm" variant="secondary" onClick={() => setEditingExpense(f => { const n = { ...f }; delete n[e.id]; return n; })}>✕</Button>
                        </div>
                      </Td>
                    </>
                  ) : (
                    <>
                      <Td><Badge label={e.category} /></Td>
                      <Td className="text-slate-300">{e.item_name || '—'}</Td>
                      <Td className="text-red-400 font-semibold">{fmtCurrency(e.amount, currency)}</Td>
                      <Td className="text-slate-500 text-xs">{e.date}</Td>
                      <Td>
                        <div className="flex gap-1">
                          <Button size="sm" variant="secondary" onClick={() => setEditingExpense(f => ({ ...f, [e.id]: { ...e } }))}><Pencil size={11} /></Button>
                          <Button variant="danger" size="sm" onClick={() => remove.mutate(e.id)}><Trash2 size={12} /></Button>
                        </div>
                      </Td>
                    </>
                  )}
                </Tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </div>
  );
}

// ─── Sub-panel: Crew Payouts ──────────────────────────────────────────────────
function CrewPanel({ runId, currency, profit, playerCrewMemberId }: {
  runId: number;
  currency: string;
  profit: number;
  playerCrewMemberId: number | null;
}) {
  const qc = useQueryClient();
  const { data: crewList = [] } = useQuery({ queryKey: ['run-crew', runId], queryFn: () => runsApi.getCrew(runId) });
  const { data: allCrew = [] } = useQuery({ queryKey: ['crew'], queryFn: () => crewApi.list() });

  const [form, setForm] = useState({ crewMemberId: '', role: '', payoutType: 'percentage', payoutValue: '' });

  const add = useMutation({
    mutationFn: (d: unknown) => runsApi.addCrew(runId, d),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['run-crew', runId] }),
  });
  const settle = useMutation({
    mutationFn: ({ id, amount }: { id: number; amount: number }) =>
      runsApi.updateCrew(runId, id, { payoutSettled: true, actualPayout: amount }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['run-crew', runId] }),
  });
  const remove = useMutation({
    mutationFn: (id: number) => runsApi.removeCrew(runId, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['run-crew', runId] }),
  });

  const calcPayout = (c: any) => {
    if (c.payout_type === 'percentage') return (profit * c.payout_value) / 100;
    return c.payout_value;
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>Add Crew Member</CardTitle></CardHeader>
        <div className="grid grid-cols-4 gap-2">
          <select value={form.crewMemberId} onChange={e => setForm(f => ({ ...f, crewMemberId: e.target.value }))}>
            <option value="">Select member</option>
            {(allCrew as any[]).map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <input placeholder="Role (e.g. Pilot)" value={form.role} onChange={e => setForm(f => ({ ...f, role: e.target.value }))} />
          <select value={form.payoutType} onChange={e => setForm(f => ({ ...f, payoutType: e.target.value }))}>
            <option value="percentage">% of profit</option>
            <option value="fixed">Fixed amount</option>
          </select>
          <MathInput placeholder={form.payoutType === 'percentage' ? '25 (%)' : '50000'} value={form.payoutValue} onChange={e => setForm(f => ({ ...f, payoutValue: e.target.value }))} />
        </div>
        <SubmitButton className="mt-2" size="sm" disabled={add.isPending} problem={form.crewMemberId ? formProblem({
          optional: { payout: form.payoutValue },
        }) : 'Choose a crew member.'} onSubmit={() => {
          add.mutate({ crewMemberId: Number(form.crewMemberId), role: form.role || undefined, payoutType: form.payoutType, payoutValue: Number(form.payoutValue) || 0 }, { onSuccess: () => setForm({ crewMemberId: '', role: '', payoutType: 'percentage', payoutValue: '' }) });
        }}><Plus size={13} /> Add</SubmitButton>
      </Card>

      <p className="text-xs text-slate-500">Run profit: <span className={profitColor(profit)}>{fmtCurrency(profit, currency)}</span></p>

      {(crewList as any[]).length > 0 && (
        <Table>
          <thead><tr><Th>Member</Th><Th>Role</Th><Th>Payout</Th><Th>Calculated</Th><Th>Settled</Th><Th /></tr></thead>
          <tbody>
            {[...(crewList as any[])]
              .sort((a, b) => {
                // Player row first
                const aIsPlayer = a.crew_member_id === playerCrewMemberId;
                const bIsPlayer = b.crew_member_id === playerCrewMemberId;
                if (aIsPlayer && !bIsPlayer) return -1;
                if (!aIsPlayer && bIsPlayer) return 1;
                return 0;
              })
              .map((c: any) => {
                const calc = calcPayout(c);
                const isPlayer = c.crew_member_id === playerCrewMemberId;
                return (
                  <Tr key={c.id} className={isPlayer ? 'bg-amber-900/10' : ''}>
                    <Td className="font-medium text-slate-200">
                      <span className="flex items-center gap-1.5">
                        <Link
                          to={`/crew/${c.crew_member_id}`}
                          className="hover:text-blue-300 transition-colors"
                        >
                          {c.member_name}
                        </Link>
                        {isPlayer && (
                          <span className="inline-flex items-center gap-0.5 text-xs px-1 py-0.5 rounded bg-amber-500/20 text-amber-400">
                            <Star size={9} className="fill-amber-400" /> you
                          </span>
                        )}
                      </span>
                    </Td>
                    <Td className="text-slate-500">{c.role || '—'}</Td>
                    <Td>{c.payout_type === 'percentage' ? `${c.payout_value}% of profit` : fmtCurrency(c.payout_value, currency)}</Td>
                    <Td className={isPlayer ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>{fmtCurrency(calc, currency)}</Td>
                    <Td>
                      {c.payout_settled
                        ? <span className="text-emerald-400 text-xs">✓ {fmtCurrency(c.actual_payout, currency)}</span>
                        : <Button size="sm" variant="secondary" onClick={() => settle.mutate({ id: c.id, amount: calc })}>
                            <CheckCircle size={12} /> Mark paid
                          </Button>
                      }
                    </Td>
                    <Td><Button variant="danger" size="sm" onClick={() => remove.mutate(c.id)}><Trash2 size={12} /></Button></Td>
                  </Tr>
                );
              })}
          </tbody>
        </Table>
      )}
    </div>
  );
}

// ─── Contract "your cut" summary (always visible, shares query key with expanded section) ──
function ContractYourCut({ contractId, contractTotal, currency, playerCrewMemberId, isShared, sharedPlayerCount }: {
  contractId: number;
  contractTotal: number;
  currency: string;
  playerCrewMemberId: number | null;
  isShared: boolean;
  sharedPlayerCount: number | null;
}) {
  const { data: crew = [] } = useQuery({
    queryKey: ['contract-crew', contractId],
    queryFn: () => contractsApi.getCrew(contractId),
    enabled: !!playerCrewMemberId && !isShared,
  });

  if (!playerCrewMemberId) return null;

  // Shared contract: game splits equally, user gets 1/N
  if (isShared && sharedPlayerCount && sharedPlayerCount > 0) {
    const myCut = contractTotal / sharedPlayerCount;
    return (
      <div className="flex items-center gap-1.5 text-xs">
        <Star size={10} className="fill-amber-400 text-amber-400 shrink-0" />
        <span className="text-slate-500">Your cut:</span>
        <span className={`font-semibold ${profitColor(myCut)}`}>{fmtCurrency(myCut, currency)}</span>
        <span className="text-slate-600">· game splits {sharedPlayerCount} ways</span>
      </div>
    );
  }

  const calcPayout = (c: any) =>
    c.payout_type === 'percentage' ? (contractTotal * c.payout_value) / 100 : c.payout_value;

  const nonPlayerCrew = (crew as any[]).filter((c: any) => c.crew_member_id !== playerCrewMemberId);
  const playerEntry = (crew as any[]).find((c: any) => c.crew_member_id === playerCrewMemberId);
  const othersPaid = nonPlayerCrew.reduce((s: number, c: any) => s + calcPayout(c), 0);
  const myCut = playerEntry ? calcPayout(playerEntry) : contractTotal - othersPaid;

  return (
    <div className="flex items-center gap-1.5 text-xs">
      <Star size={10} className="fill-amber-400 text-amber-400 shrink-0" />
      <span className="text-slate-500">Your cut:</span>
      <span className={`font-semibold ${profitColor(myCut)}`}>{fmtCurrency(myCut, currency)}</span>
      {othersPaid > 0 && (
        <span className="text-slate-600">· paying out {fmtCurrency(othersPaid, currency)} to crew</span>
      )}
    </div>
  );
}

// ─── Sub-panel: Contract crew ─────────────────────────────────────────────────
function ContractCrewSection({
  contractId, contractTotal, currency, runCrew, playerCrewMemberId, isShared,
}: {
  contractId: number;
  contractTotal: number;
  currency: string;
  runCrew: any[];
  playerCrewMemberId: number | null;
  isShared: boolean;
}) {
  const qc = useQueryClient();
  const { data: crew = [] } = useQuery({
    queryKey: ['contract-crew', contractId],
    queryFn: () => contractsApi.getCrew(contractId),
  });
  const [addForm, setAddForm] = useState({ crewMemberId: '', payoutType: 'percentage', payoutValue: '' });

  const addCrew = useMutation({
    mutationFn: (d: unknown) => contractsApi.addCrew(contractId, d),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['contract-crew', contractId] }),
  });
  const removeCrew = useMutation({
    mutationFn: (rowId: number) => contractsApi.removeCrew(contractId, rowId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['contract-crew', contractId] }),
  });
  const settleCrew = useMutation({
    mutationFn: ({ rowId, amount }: { rowId: number; amount: number }) =>
      contractsApi.updateCrew(contractId, rowId, { payoutSettled: true, actualPayout: amount }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['contract-crew', contractId] }),
  });

  const calcPayout = (c: any) =>
    c.payout_type === 'percentage' ? (contractTotal * c.payout_value) / 100 : c.payout_value;

  return (
    <div className="space-y-1.5">
      {(crew as any[]).map((c: any) => {
        const calc = calcPayout(c);
        return (
          <div key={c.id} className={`flex items-center justify-between text-sm rounded-lg px-3 py-2 ${c.crew_member_id === playerCrewMemberId ? 'bg-amber-900/15' : 'bg-[#0f1629]'}`}>
            <div>
              <span className="text-slate-200 font-medium">{c.member_name}</span>
              {c.crew_member_id === playerCrewMemberId && (
                <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs px-1 py-0.5 rounded bg-amber-500/20 text-amber-400">
                  <Star size={9} className="fill-amber-400" /> you
                </span>
              )}
              {c.role && <span className="ml-1.5 text-xs text-slate-500">{c.role}</span>}
              <span className="ml-2 text-xs text-slate-500">
                {c.payout_type === 'percentage' ? `${c.payout_value}% of contract` : fmtCurrency(c.payout_value, currency)}
                {' → '}<span className="text-amber-400">{fmtCurrency(calc, currency)}</span>
              </span>
            </div>
            <div className="flex items-center gap-1">
              {c.payout_settled
                ? <span className="text-emerald-400 text-xs mr-1">✓ {fmtCurrency(c.actual_payout, currency)}</span>
                : isShared
                  ? <span className="text-xs text-slate-500 mr-1">game auto-pays</span>
                  : <Button size="sm" variant="secondary" onClick={() => settleCrew.mutate({ rowId: c.id, amount: calc })}>
                      <CheckCircle size={11} /> Settle
                    </Button>
              }
              <Button size="sm" variant="danger" onClick={() => removeCrew.mutate(c.id)}><Trash2 size={11} /></Button>
            </div>
          </div>
        );
      })}

      {/* Add from run crew pool */}
      <div className="flex gap-2 flex-wrap pt-1">
        <select
          className="text-xs"
          value={addForm.crewMemberId}
          onChange={e => setAddForm(f => ({ ...f, crewMemberId: e.target.value }))}
        >
          <option value="">Add from run crew…</option>
          {runCrew.map((m: any) => (
            <option key={m.id} value={m.crew_member_id}>{m.member_name}</option>
          ))}
        </select>
        <select
          className="text-xs w-32"
          value={addForm.payoutType}
          onChange={e => setAddForm(f => ({ ...f, payoutType: e.target.value }))}
        >
          <option value="percentage">% of contract</option>
          <option value="fixed">Fixed amount</option>
        </select>
        <input
          type="number"
          className="text-xs w-20"
          placeholder={addForm.payoutType === 'percentage' ? '% share' : 'Amount'}
          value={addForm.payoutValue}
          onChange={e => setAddForm(f => ({ ...f, payoutValue: e.target.value }))}
        />
        <SubmitButton size="sm" variant="secondary" problem={!runCrew.length
          ? "Nobody is on this run yet. Add them on the run's Crew tab first."
          : addForm.crewMemberId ? null : 'Choose a crew member.'} disabled={addCrew.isPending} onSubmit={() => {
          addCrew.mutate({
            crewMemberId: Number(addForm.crewMemberId),
            payoutType: addForm.payoutType,
            payoutValue: Number(addForm.payoutValue) || 0,
          }, { onSuccess: () => setAddForm({ crewMemberId: '', payoutType: 'percentage', payoutValue: '' }) });
        }}><Plus size={11} /> Add</SubmitButton>
      </div>
    </div>
  );
}

// ─── Sub-panel: Contracts ─────────────────────────────────────────────────────
function ContractsPanel({ runId, currency, gameId, playerCrewMemberId }: {
  runId: number;
  currency: string;
  gameId: number;
  playerCrewMemberId: number | null;
}) {
  const qc = useQueryClient();
  const { data: contracts = [] } = useQuery({ queryKey: ['contracts', runId], queryFn: () => contractsApi.getForRun(runId) });
  const { data: runCrew = [] } = useQuery({ queryKey: ['run-crew', runId], queryFn: () => runsApi.getCrew(runId) });
  const { data: clientSuggestions = [] } = useQuery({
    queryKey: ['contract-clients', gameId],
    queryFn: () => contractsApi.getClients(gameId),
  });

  const [form, setForm] = useState({
    type: 'combat', clientName: '', description: '', agreedPayout: '', bonusPayout: '',
    cargoType: '', scuAmount: '', pickupLocation: '', deliveryLocation: '',
    isShared: false, sharedPlayerCount: '',
  });
  const [expandedCrewId, setExpandedCrewId] = useState<number | null>(null);
  const [showClosedContracts, setShowClosedContracts] = useState(false);

  const add = useMutation({
    mutationFn: (d: unknown) => contractsApi.create(d),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contracts', runId] });
      qc.invalidateQueries({ queryKey: ['run', runId] });
      qc.invalidateQueries({ queryKey: ['contract-clients', gameId] });
    },
  });
  const complete = useMutation({
    mutationFn: (id: number) => contractsApi.complete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contracts', runId] });
      qc.invalidateQueries({ queryKey: ['run', runId] });
    },
  });
  const remove = useMutation({
    mutationFn: (id: number) => contractsApi.remove(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contracts', runId] });
      qc.invalidateQueries({ queryKey: ['run', runId] });
    },
  });

  const isHauling = form.type === 'hauling';
  const activeContracts = (contracts as any[]).filter((c: any) => c.status === 'active');
  const closedContracts = (contracts as any[]).filter((c: any) => c.status !== 'active');
  const completedTotal = closedContracts
    .filter((c: any) => c.status === 'complete')
    .reduce((s: number, c: any) => s + c.agreed_payout + (c.bonus_payout || 0), 0);

  return (
    <div className="space-y-4">
      {/* Running totals */}
      {(contracts as any[]).length > 0 && (
        <div className="grid grid-cols-3 gap-3">
          <StatCard label="Active" value={String(activeContracts.length)} />
          <StatCard label="Earned" value={fmtCurrency(completedTotal, currency)} trend="up" />
          <StatCard label="Total" value={String((contracts as any[]).length)} />
        </div>
      )}

      {/* Add contract form */}
      <Card>
        <CardHeader><CardTitle>Add Contract</CardTitle></CardHeader>
        <datalist id="contract-clients">
          {(clientSuggestions as string[]).map(name => <option key={name} value={name} />)}
        </datalist>
        <div className="grid grid-cols-3 gap-2">
          <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))}>
            {CONTRACT_TYPES.map(t => <option key={t} value={t}>{fmtLabel(t)}</option>)}
          </select>
          <input
            list="contract-clients"
            placeholder="Client name"
            value={form.clientName}
            onChange={e => setForm(f => ({ ...f, clientName: e.target.value }))}
          />
          <input placeholder="Description" value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
          <MathInput placeholder="Agreed payout" value={form.agreedPayout} onChange={e => setForm(f => ({ ...f, agreedPayout: e.target.value }))} />
          <MathInput placeholder="Bonus (optional)" value={form.bonusPayout} onChange={e => setForm(f => ({ ...f, bonusPayout: e.target.value }))} />
          {/* Shared contract toggle */}
          <div className="col-span-3 flex items-center gap-4 py-1">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                className="w-4 h-4 accent-blue-500"
                checked={form.isShared}
                onChange={e => setForm(f => ({ ...f, isShared: e.target.checked }))}
              />
              <span className="text-sm text-slate-300">Shared contract</span>
              <span className="text-xs text-slate-500">(game auto-splits payout equally)</span>
            </label>
            {form.isShared && (
              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-400">Players (inc. you):</label>
                <input
                  type="number"
                  min="2"
                  placeholder="e.g. 4"
                  className="w-20 text-sm"
                  value={form.sharedPlayerCount}
                  onChange={e => setForm(f => ({ ...f, sharedPlayerCount: e.target.value }))}
                />
              </div>
            )}
          </div>
          {isHauling && (
            <div className="col-span-3 border-t border-[#1e2d4f] pt-2">
              <p className="text-xs text-slate-500 mb-2">Hauling details</p>
              <div className="grid grid-cols-3 gap-2">
                <input placeholder="Cargo type (e.g. Medical Supplies)" value={form.cargoType} onChange={e => setForm(f => ({ ...f, cargoType: e.target.value }))} />
                <MathInput placeholder="SCU amount" value={form.scuAmount} onChange={e => setForm(f => ({ ...f, scuAmount: e.target.value }))} />
                <div />
                <input placeholder="Pickup location" value={form.pickupLocation} onChange={e => setForm(f => ({ ...f, pickupLocation: e.target.value }))} />
                <input placeholder="Delivery location" value={form.deliveryLocation} onChange={e => setForm(f => ({ ...f, deliveryLocation: e.target.value }))} />
              </div>
            </div>
          )}
        </div>
        <SubmitButton className="mt-2" size="sm" disabled={add.isPending} problem={formProblem({
          number: { 'agreed payout': form.agreedPayout, ...(form.isShared && { 'number of players': form.sharedPlayerCount }) },
          optional: { bonus: form.bonusPayout, ...(isHauling && { SCU: form.scuAmount }) },
        })} onSubmit={() => {
          add.mutate({
            runId, type: form.type,
            clientName: form.clientName || undefined,
            description: form.description || undefined,
            agreedPayout: Number(form.agreedPayout),
            bonusPayout: Number(form.bonusPayout) || 0,
            isShared: form.isShared,
            sharedPlayerCount: form.isShared && form.sharedPlayerCount ? Number(form.sharedPlayerCount) : undefined,
            ...(isHauling && {
              cargoType: form.cargoType || undefined,
              scuAmount: form.scuAmount ? Number(form.scuAmount) : undefined,
              pickupLocation: form.pickupLocation || undefined,
              deliveryLocation: form.deliveryLocation || undefined,
            }),
          }, { onSuccess: () => setForm({ type: 'combat', clientName: '', description: '', agreedPayout: '', bonusPayout: '', cargoType: '', scuAmount: '', pickupLocation: '', deliveryLocation: '', isShared: false, sharedPlayerCount: '' }) });
        }}><Plus size={13} /> Add</SubmitButton>
      </Card>

      {/* Active contract cards */}
      {activeContracts.length === 0 && closedContracts.length === 0 && (
        <p className="text-sm text-slate-500">No contracts yet.</p>
      )}
      {activeContracts.length === 0 && closedContracts.length > 0 && (
        <p className="text-sm text-slate-500">No open contracts.</p>
      )}

      {activeContracts.map((c: any) => {
        const total = c.agreed_payout + (c.bonus_payout || 0);
        const crewExpanded = expandedCrewId === c.id;
        const isShared = !!c.is_shared;
        const sharedN: number | null = c.shared_player_count ?? null;
        return (
          <Card key={c.id}>
            {/* Header row */}
            <div className="flex items-start justify-between mb-2">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge label={c.type} />
                  <span className="font-semibold text-slate-200">{c.client_name || 'Unknown client'}</span>
                  <Badge label={c.status} />
                  {isShared && (
                    <span className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-400 font-medium">
                      SHARED{sharedN ? ` · ${sharedN}` : ''}
                    </span>
                  )}
                </div>
                {c.description && <p className="text-xs text-slate-500 mt-0.5">{c.description}</p>}
                {c.type === 'hauling' && (c.cargo_type || c.scu_amount) && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    {c.cargo_type}{c.scu_amount != null ? ` · ${c.scu_amount} SCU` : ''}
                    {c.pickup_location && ` · ${c.pickup_location} → ${c.delivery_location || '?'}`}
                  </p>
                )}
              </div>
              <div className="flex gap-1 shrink-0">
                {c.status === 'active' && (
                  <Button size="sm" variant="secondary" onClick={() => complete.mutate(c.id)}>
                    <CheckCircle size={12} /> Complete
                  </Button>
                )}
                <Button variant="danger" size="sm" onClick={() => remove.mutate(c.id)}><Trash2 size={12} /></Button>
              </div>
            </div>

            {/* Payout summary */}
            <div className="grid grid-cols-3 gap-3 text-sm mb-2">
              <div><p className="text-xs text-slate-500">Payout</p><p className="text-emerald-400 font-semibold">{fmtCurrency(c.agreed_payout, currency)}</p></div>
              <div><p className="text-xs text-slate-500">Bonus</p><p className="text-amber-400">{c.bonus_payout ? fmtCurrency(c.bonus_payout, currency) : '—'}</p></div>
              <div><p className="text-xs text-slate-500">Total</p><p className="text-emerald-400 font-semibold">{fmtCurrency(total, currency)}</p></div>
            </div>

            {/* Your cut (always visible when player is defined) */}
            <ContractYourCut
              contractId={c.id}
              contractTotal={total}
              currency={currency}
              playerCrewMemberId={playerCrewMemberId}
              isShared={isShared}
              sharedPlayerCount={sharedN}
            />

            {/* Crew section (collapsible) */}
            <div className="border-t border-[#1e2d4f] pt-2 mt-2">
              <button
                className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200 transition-colors mb-2"
                onClick={() => setExpandedCrewId(crewExpanded ? null : c.id)}
              >
                <Users size={11} />
                <span>Crew</span>
                <ChevronRight size={11} className={`transition-transform duration-150 ${crewExpanded ? 'rotate-90' : ''}`} />
              </button>
              {crewExpanded && (
                <ContractCrewSection
                  contractId={c.id}
                  contractTotal={total}
                  currency={currency}
                  runCrew={runCrew as any[]}
                  playerCrewMemberId={playerCrewMemberId}
                  isShared={isShared}
                />
              )}
            </div>
          </Card>
        );
      })}

      {/* Closed contracts (completed / failed) — collapsible archive */}
      {closedContracts.length > 0 && (
        <div>
          <button
            onClick={() => setShowClosedContracts(v => !v)}
            className="flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-300 transition-colors py-1"
          >
            <ChevronRight size={11} className={`transition-transform duration-150 ${showClosedContracts ? 'rotate-90' : ''}`} />
            {showClosedContracts ? 'Hide' : 'Show'} {closedContracts.length} closed contract{closedContracts.length !== 1 ? 's' : ''}
            <span className="ml-1 text-emerald-500">{fmtCurrency(completedTotal, currency)}</span>
          </button>

          {showClosedContracts && (
            <div className="space-y-3 mt-2">
              {closedContracts.map((c: any) => {
                const total = c.agreed_payout + (c.bonus_payout || 0);
                return (
                  <Card key={c.id} className="opacity-70">
                    <div className="flex items-start justify-between mb-2">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge label={c.type} />
                          <span className="font-semibold text-slate-300">{c.client_name || 'Unknown client'}</span>
                          <Badge label={c.status} />
                        </div>
                        {c.description && <p className="text-xs text-slate-600 mt-0.5">{c.description}</p>}
                      </div>
                      <Button variant="danger" size="sm" onClick={() => remove.mutate(c.id)}><Trash2 size={12} /></Button>
                    </div>
                    <div className="grid grid-cols-3 gap-3 text-sm">
                      <div><p className="text-xs text-slate-500">Payout</p><p className="text-emerald-400">{fmtCurrency(c.agreed_payout, currency)}</p></div>
                      <div><p className="text-xs text-slate-500">Bonus</p><p className="text-amber-400">{c.bonus_payout ? fmtCurrency(c.bonus_payout, currency) : '—'}</p></div>
                      <div><p className="text-xs text-slate-500">Total</p><p className="text-emerald-400 font-semibold">{fmtCurrency(total, currency)}</p></div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Sub-panel: Salvage ───────────────────────────────────────────────────────
function SalvagePanel({ runId, currency: _currency }: { runId: number; currency: string }) {
  const qc = useQueryClient();
  const { data: hauls = [] } = useQuery({
    queryKey: ['salvage', runId],
    queryFn: () => salvageApi.getForRun(runId),
  });
  const inv = () => {
    qc.invalidateQueries({ queryKey: ['salvage', runId] });
    qc.invalidateQueries({ queryKey: ['recent-materials', 'salvage'] });
    qc.invalidateQueries({ queryKey: ['salvage-hauls'] });
    qc.invalidateQueries({ queryKey: ['inventory'] });
  };

  const addHaul    = useMutation({ mutationFn: (d: unknown) => salvageApi.addHaul(d), onSuccess: inv });
  const removeHaul = useMutation({ mutationFn: (id: number) => salvageApi.removeHaul(id), onSuccess: inv });
  const commitHaul = useMutation({ mutationFn: ({ id, loc }: { id: number; loc: string }) => salvageApi.commitHaul(id, loc), onSuccess: inv });
  const uncommit   = useMutation({ mutationFn: (id: number) => salvageApi.uncommitHaul(id), onSuccess: inv });
  const addLine    = useMutation({ mutationFn: ({ haulId, d }: { haulId: number; d: unknown }) => salvageApi.addLine(haulId, d), onSuccess: inv });
  const removeLine = useMutation({ mutationFn: (id: number) => salvageApi.removeLine(id), onSuccess: inv });

  const [newLabel,    setNewLabel]    = useState('');
  const [lineForm,    setLineForm]    = useState<Record<number, { material: string; scu: string }>>({});
  const [commitLoc,   setCommitLoc]   = useState<Record<number, string>>({});
  const [committing,  setCommitting]  = useState<Record<number, boolean>>({});
  const [collapsed,   setCollapsed]   = useState<Record<number, boolean>>({});

  const nextLabel = () => `Haul ${(hauls as any[]).length + 1}`;
  const submitHaul = () =>
    addHaul.mutate({ runId, label: newLabel.trim() || nextLabel() }, { onSuccess: () => setNewLabel('') });

  return (
    <div className="space-y-4">
      {/* Add haul */}
      <Card>
        <CardHeader><CardTitle>Add Salvage Haul</CardTitle></CardHeader>
        <div className="flex gap-2">
          <input
            className="flex-1"
            placeholder={`e.g. "${nextLabel()}" or "Reclaimer run"`}
            value={newLabel}
            onChange={e => setNewLabel(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') submitHaul();
            }}
          />
          <Button size="sm" onClick={submitHaul}><Plus size={13} /> Add Haul</Button>
        </div>
      </Card>

      {/* Haul list */}
      {(hauls as any[]).length === 0 && (
        <p className="text-sm text-slate-500 text-center py-4">No hauls yet — add one above.</p>
      )}

      {(hauls as any[]).map((h: any) => {
        const lf          = lineForm[h.id] ?? { material: '', scu: '' };
        const isCollapsed = collapsed[h.id] ?? false;
        const isCommitting = committing[h.id] ?? false;
        const totalScu    = (h.lines || []).reduce((s: number, l: any) => s + (l.quantity_scu || 0), 0);

        return (
          <Card key={h.id} className={h.committed ? 'opacity-70' : ''}>
            {/* Header */}
            <div className="flex items-center justify-between mb-2">
              <button
                onClick={() => setCollapsed(f => ({ ...f, [h.id]: !isCollapsed }))}
                className="flex items-center gap-2 flex-1 text-left min-w-0"
              >
                <ChevronRight size={13} className={`shrink-0 text-slate-500 transition-transform ${isCollapsed ? '' : 'rotate-90'}`} />
                <span className="font-semibold text-slate-200 text-sm truncate">{h.label}</span>
                <span className="text-xs text-orange-400 shrink-0">{totalScu.toFixed(2)} SCU</span>
                {!!h.committed && <span className="text-xs text-emerald-400 shrink-0">✓ checked in{h.committed_location ? ` @ ${h.committed_location}` : ''}</span>}
              </button>
              <div className="flex items-center gap-1 shrink-0 ml-2">
                {h.committed ? (
                  <Button size="sm" variant="secondary" onClick={() => uncommit.mutate(h.id)}>
                    <RotateCcw size={11} /> Undo
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary"
                    onClick={() => setCommitting(f => ({ ...f, [h.id]: !isCommitting }))}>
                    <CheckCircle size={11} /> {isCommitting ? 'Cancel' : 'Check In'}
                  </Button>
                )}
                <Button variant="danger" size="sm" onClick={() => removeHaul.mutate(h.id)}>
                  <Trash2 size={12} />
                </Button>
              </div>
            </div>

            {/* Check-in form */}
            {isCommitting && (
              <div className="flex gap-2 items-center mb-3 ml-5">
                <LocationInput
                  className="flex-1"
                  placeholder="Station / location (optional)"
                  value={commitLoc[h.id] || ''}
                  onChange={v => setCommitLoc(f => ({ ...f, [h.id]: v }))}
                />
                <Button size="sm" onClick={() => {
                  commitHaul.mutate({ id: h.id, loc: commitLoc[h.id] || '' }, {
                    onSuccess: () => {
                      setCommitting(f => { const n = { ...f }; delete n[h.id]; return n; });
                      setCommitLoc(f => { const n = { ...f }; delete n[h.id]; return n; });
                    },
                  });
                }}><CheckCircle size={12} /> Confirm — add to inventory</Button>
              </div>
            )}

            {!isCollapsed && (
              <div className="ml-5">
                {/* Existing lines */}
                {(h.lines || []).length > 0 && (
                  <Table className="mb-3">
                    <thead>
                      <tr>
                        <Th>Material</Th>
                        <Th className="text-right">SCU</Th>
                        <Th />
                      </tr>
                    </thead>
                    <tbody>
                      {(h.lines || []).map((l: any) => (
                        <Tr key={l.id}>
                          <Td className="font-medium text-slate-200">{l.material}</Td>
                          <Td className="text-right text-orange-300">{l.quantity_scu.toFixed(2)}</Td>
                          <Td className="text-right">
                            {!h.committed && (
                              <button onClick={() => removeLine.mutate(l.id)}
                                className="text-slate-600 hover:text-red-400">
                                <Trash2 size={13} />
                              </button>
                            )}
                          </Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                )}

                {/* Add line */}
                {!h.committed && (<>
                  <RecentMaterials kind="salvage" runId={runId} value={lf.material} amountId={`salvage-scu-${h.id}`}
                    onPick={material => setLineForm(f => ({ ...f, [h.id]: { ...lf, material } }))} />
                  <div className="flex gap-2 mt-2 flex-wrap items-center">
                    <input
                      list="salvage-materials"
                      placeholder="Material (e.g. RMC)"
                      className="flex-1 min-w-[130px]"
                      value={lf.material}
                      onChange={e => setLineForm(f => ({ ...f, [h.id]: { ...lf, material: e.target.value } }))}
                    />
                    <MathInput
                      id={`salvage-scu-${h.id}`}
                      placeholder="SCU"
                      className="w-20"
                      value={lf.scu}
                      onChange={e => setLineForm(f => ({ ...f, [h.id]: { ...lf, scu: e.target.value } }))}
                    />
                    <SubmitButton size="sm" disabled={addLine.isPending} problem={formProblem({
                      text: { material: lf.material },
                      amount: { SCU: lf.scu },
                    })} onSubmit={() => {
                      addLine.mutate({ haulId: h.id, d: { runId, material: lf.material, quantityScu: Number(lf.scu) } }, { onSuccess: () => setLineForm(f => ({ ...f, [h.id]: { material: '', scu: '' } })) });
                    }}><Plus size={13} /> Add</SubmitButton>
                  </div>
                </>)}
              </div>
            )}
          </Card>
        );
      })}

      {/* Datalist for common salvage materials */}
      <datalist id="salvage-materials">
        {['Construction Pieces', 'Construction Materials', 'RMC', 'Recycled Material Composite',
          'CDM', 'Armor', 'Ship Components', 'Medical Supplies', 'Food Supplies',
          'Electronics', 'Titanium', 'Aluminum', 'Iron', 'Gold', 'Copper'].map(m => (
          <option key={m} value={m} />
        ))}
      </datalist>
    </div>
  );
}

// ─── In-game balance compared with what the run has logged ────────────────────
function BalanceCheck({ start, latest, logged, active, currency }: {
  start: number; latest: number; logged: number; active: boolean; currency: string;
}) {
  const actual = latest - start;
  const gap = actual - logged;
  const signed = (n: number) => `${n > 0 ? '+' : ''}${fmtCurrency(n, currency)}`;
  return (
    <Card className="text-sm">
      <CardHeader className="mb-2"><CardTitle>Balance check</CardTitle></CardHeader>
      <div className="flex flex-wrap gap-x-8 gap-y-2">
        <div><p className="text-xs text-slate-500">In game, start to {active ? 'now' : 'end'}</p><p className={profitColor(actual)}>{signed(actual)}</p></div>
        <div><p className="text-xs text-slate-500">Logged on this run</p><p className={profitColor(logged)}>{signed(logged)}</p></div>
        <div>
          <p className="text-xs text-slate-500">Not logged</p>
          <p className={Math.abs(gap) < 1 ? 'text-emerald-400' : 'text-amber-400'}>{Math.abs(gap) < 1 ? 'Nothing, it matches' : signed(gap)}</p>
        </div>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Logged is revenue minus expenses, refinery fees and trade cargo bought, plus this run's balance changes recorded in Accounting. Crew payouts and money moved outside this run also show up as not logged.
      </p>
    </Card>
  );
}

// ─── Main RunDetail page ──────────────────────────────────────────────────────
const TABS = ['overview', 'mining', 'refining', 'salvage', 'trading', 'hauling', 'crafting', 'contracts', 'expenses', 'crew'] as const;
type Tab = typeof TABS[number];

export function RunDetail() {
  const { id } = useParams<{ id: string }>();
  const runId = Number(id);
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>('overview');
  const navigate = useNavigate();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const telemetry = useTelemetry();

  const { data: run, isLoading } = useQuery({
    queryKey: ['run', runId],
    queryFn: () => runsApi.get(runId),
    // Missions from the game log are added to a run while you play.
    refetchInterval: q => ((q.state.data as any)?.status === 'active' ? 15_000 : false),
  });
  const { data: allCrew = [] } = useQuery({ queryKey: ['crew'], queryFn: () => crewApi.list() });

  const completeMut = useMutation({
    mutationFn: () => runsApi.complete(runId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['run', runId] }),
  });
  const reopenMut = useMutation({
    mutationFn: () => runsApi.update(runId, { status: 'active' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['run', runId] });
      qc.invalidateQueries({ queryKey: ['runs'] });
    },
  });

  if (isLoading) return <div className="text-slate-500 p-8">Loading…</div>;
  if (!run) return <div className="text-red-400 p-8">Run not found</div>;

  const r = run as any;
  const currency = r.currency || 'UEC';
  // The live figure while playing, otherwise the last one the server has for this run
  const latestBalance: number | null =
    (r.status === 'active' && telemetry.inGame ? telemetry.balance : null) ?? r.latestBalance;

  const otherCosts = r.costs - r.cargoCost - r.refineryFees;
  const costLines = ([
    ['Cargo bought', r.cargoCost],
    ['Refinery fees', r.refineryFees],
    [r.cargoCost > 0 || r.refineryFees > 0 ? 'Other expenses' : 'Expenses', otherCosts],
  ] as [string, number][]).filter(([label, amount]) => label === 'Expenses' || Math.abs(amount) >= 0.5);

  // ── Player identity & My Earnings ──────────────────────────────────────────
  const playerCrewMember = (allCrew as any[]).find((m: any) => m.is_player === 1);
  const playerCrewMemberId: number | null = playerCrewMember?.id ?? null;

  const calcRunCrewPayout = (c: any) =>
    c.payout_type === 'percentage' ? (r.profit * c.payout_value) / 100 : c.payout_value;

  const nonPlayerRunCrew = (r.crew || []).filter((c: any) => c.crew_member_id !== playerCrewMemberId);
  const playerRunCrewEntry = playerCrewMemberId
    ? (r.crew || []).find((c: any) => c.crew_member_id === playerCrewMemberId)
    : null;

  const otherCrewTotal = nonPlayerRunCrew.reduce(
    (s: number, c: any) => s + calcRunCrewPayout(c), 0
  );
  // My net: if I have an explicit payout entry use that; otherwise take the remainder after paying others
  const myNet = playerRunCrewEntry
    ? calcRunCrewPayout(playerRunCrewEntry)
    : r.profit - otherCrewTotal;

  const unsettledOtherCrew = nonPlayerRunCrew.filter((c: any) => !c.payout_settled);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <Link to="/runs" className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-300 mb-2">
            <ChevronLeft size={14} /> All Runs
          </Link>
          <RunTitle key={r.id} runId={r.id} title={r.title} />
          <div className="flex items-center gap-2 mt-1">
            <Badge label={r.type} />
            <Badge label={r.status} />
            {r.vehicle_name && <span className="text-sm text-slate-500">{r.vehicle_name}</span>}
            {r.location && <span className="text-sm text-slate-500">· {r.location}</span>}
          </div>
        </div>
        <div className="flex gap-2">
          {r.status === 'active' ? (
            <Button onClick={() => completeMut.mutate()} disabled={completeMut.isPending}>
              <CheckCircle size={14} /> End Run
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => reopenMut.mutate()} disabled={reopenMut.isPending}>
              <RotateCcw size={14} /> Reopen Run
            </Button>
          )}
          <Button variant="danger" onClick={() => setDeleteOpen(true)}>
            <Trash2 size={14} /> Delete
          </Button>
        </div>
      </div>

      {/* Timing */}
      <div className="flex items-center gap-4 text-sm text-slate-500">
        <span className="flex items-center gap-1"><Clock size={13} /> Started: {fmtDatetime(r.started_at)}</span>
        {r.ended_at && <span>Ended: {fmtDatetime(r.ended_at)}</span>}
        {r.durationHours != null && <span>Duration: <strong className="text-slate-300">{fmtDuration(r.durationHours)}</strong></span>}
      </div>

      {/* P&L summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Revenue" value={fmtCurrency(r.revenue, currency)} trend="up" />
        <StatCard label="Expenses" value={fmtCurrency(r.costs, currency)} trend="down"
          sub={[
            r.cargoCost > 0 && `${fmtCurrency(r.cargoCost, currency)} for cargo`,
            r.refineryFees > 0 && `${fmtCurrency(r.refineryFees, currency)} for refining`,
          ].filter(Boolean).join(', ') || undefined} />
        <StatCard label="Net Profit" value={fmtCurrency(r.profit, currency)} trend={r.profit >= 0 ? 'up' : 'down'} />
        <StatCard
          label={r.durationHours ? `${currency}/hr` : 'Crew'}
          value={r.durationHours
            ? fmtCurrency(Math.round(r.profit / r.durationHours), currency)
            : `${(r.crew || []).length} member(s)`}
          sub={r.durationHours ? fmtDuration(r.durationHours) : undefined}
        />
      </div>

      {r.start_balance != null && latestBalance != null && (
        <BalanceCheck
          start={r.start_balance} latest={latestBalance} logged={r.loggedChange}
          active={r.status === 'active'} currency={currency}
        />
      )}

      {/* Tab nav */}
      <div className="flex gap-1 border-b border-[#1e2d4f] overflow-x-auto">
        {TABS.map(t => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-3 py-2 text-sm font-medium capitalize transition-colors border-b-2 -mb-px whitespace-nowrap ${
              tab === t
                ? 'border-blue-500 text-blue-300'
                : 'border-transparent text-slate-500 hover:text-slate-300'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div>
        {tab === 'overview' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <Card>
                <CardHeader><CardTitle>Run Details</CardTitle></CardHeader>
                <dl className="space-y-2 text-sm">
                  {[
                      ['Vehicle', r.vehicle_name || '—'],
                    ['Location', r.location || '—'],
                    ['Notes', r.notes || '—'],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between">
                      <dt className="text-slate-500">{k}</dt>
                      <dd className="text-slate-200">{v}</dd>
                    </div>
                  ))}
                </dl>
              </Card>

              {/* My Earnings reconciliation — only shown when player is defined */}
              {playerCrewMemberId ? (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-1.5">
                      <Star size={13} className="fill-amber-400 text-amber-400" /> My Earnings
                    </CardTitle>
                  </CardHeader>
                  <div className="space-y-1.5 text-sm">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Revenue</span>
                      <span className="text-slate-200">{fmtCurrency(r.revenue, currency)}</span>
                    </div>
                    {costLines.map(([label, amount]) => (
                      <div key={label} className="flex justify-between">
                        <span className="text-slate-500">{label}</span>
                        <span className="text-red-400">−{fmtCurrency(amount, currency)}</span>
                      </div>
                    ))}
                    <div className="flex justify-between border-t border-[#1e2d4f] pt-1.5">
                      <span className="text-slate-400">Profit</span>
                      <span className={profitColor(r.profit)}>{fmtCurrency(r.profit, currency)}</span>
                    </div>
                    {otherCrewTotal > 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-500">
                          Crew payouts
                          {nonPlayerRunCrew.length > 0 && (
                            <span className="ml-1 text-slate-600">({nonPlayerRunCrew.length})</span>
                          )}
                        </span>
                        <span className="text-red-400">−{fmtCurrency(otherCrewTotal, currency)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-[#1e2d4f] pt-1.5">
                      <span className="text-slate-200 font-semibold">Your net</span>
                      <span className={`font-bold text-base ${profitColor(myNet)}`}>{fmtCurrency(myNet, currency)}</span>
                    </div>
                    {unsettledOtherCrew.length > 0 && (
                      <p className="text-xs text-amber-500 pt-0.5">
                        ⏳ {unsettledOtherCrew.length} crew member{unsettledOtherCrew.length !== 1 ? 's' : ''} awaiting payout
                      </p>
                    )}
                  </div>
                </Card>
              ) : (
                <Card>
                  <CardHeader><CardTitle>Crew ({(r.crew || []).length})</CardTitle></CardHeader>
                  {(r.crew || []).length === 0 ? (
                    <p className="text-sm text-slate-500">No crew assigned.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {(r.crew || []).map((c: any) => (
                        <div key={c.id} className="flex items-center justify-between rounded-lg bg-[#0f1629] px-3 py-2">
                          <div>
                            <span className="text-sm font-medium text-slate-200">{c.member_name}</span>
                            {c.role && <span className="ml-2 text-xs text-slate-500">{c.role}</span>}
                          </div>
                          <span className="text-xs text-amber-400">
                            {c.payout_type === 'percentage' ? `${c.payout_value}%` : fmtCurrency(c.payout_value, currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-slate-600 mt-3 pt-2 border-t border-[#1e2d4f]">
                    <Link to="/crew" className="text-blue-500 hover:text-blue-400">Mark yourself on the Crew page</Link> to see your personal earnings.
                  </p>
                </Card>
              )}
            </div>
          </div>
        )}
        {tab === 'mining' && <MiningPanel runId={runId} currency={currency} />}
        {tab === 'salvage' && <SalvagePanel runId={runId} currency={currency} />}
        {tab === 'refining' && <RefiningPanel runId={runId} currency={currency} />}
        {tab === 'trading' && <TradingPanel runId={runId} currency={currency} />}
        {tab === 'hauling' && <HaulingPanel runId={runId} currency={currency} />}
        {tab === 'crafting' && <CraftingPanel runId={runId} currency={currency} gameId={r.game_id} />}
        {tab === 'contracts' && (
          <div className="space-y-4">
            <ContractsPanel runId={runId} currency={currency} gameId={r.game_id} playerCrewMemberId={playerCrewMemberId} />
            <RunMissions runId={runId} />
          </div>
        )}
        {tab === 'expenses' && <ExpensesPanel runId={runId} currency={currency} />}
        {tab === 'crew' && <CrewPanel runId={runId} currency={currency} profit={r.profit} playerCrewMemberId={playerCrewMemberId} />}
      </div>

      {deleteOpen && <DeleteRunModal run={r} onClose={() => setDeleteOpen(false)} onDeleted={() => navigate('/runs')} />}
    </div>
  );
}



