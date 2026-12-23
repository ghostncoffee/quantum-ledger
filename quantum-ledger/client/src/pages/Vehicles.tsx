import { useRef, useState, type ChangeEvent } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { vehiclesApi, gamesApi } from '@/lib/api';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Notice';
import { Field } from '@/components/ui/Field';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { CategoryFilter } from '@/components/CategoryFilter';
import { Table, SortTh, Th, Td, Tr } from '@/components/ui/Table';
import { Plus, Trash2, FileSearch } from 'lucide-react';
import { errorMessage } from '@/lib/errors';
import { fmtLabel, VEHICLE_TYPES, findStarCitizenGame } from '@/lib/utils';
import { sortRows, type Sort } from '@/lib/sort';
import { parseHangarExport, SHIP_ORIGINS } from '@/lib/hangar';

const HANGARXPLOR_URL = 'https://github.com/dolkensp/HangarXPLOR';

function OriginOptions() {
  return (
    <>
      <option value="">Not set</option>
      {Object.entries(SHIP_ORIGINS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </>
  );
}

function NewVehicleModal({ open, onClose, defaultGameId }: { open: boolean; onClose: () => void; defaultGameId?: number }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: '', type: '', crewMin: '1', crewMax: '1', scuCapacity: '', origin: '' });
  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  const add = useMutation({
    mutationFn: (d: unknown) => vehiclesApi.create(d),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['vehicles'] }); onClose(); },
  });

  return (
    <Modal open={open} onClose={onClose} title="Add Vehicle / Ship">
      <form onSubmit={e => {
        e.preventDefault();
        add.mutate({
          name: form.name,
          type: form.type || 'other', // the app then finds out the type by itself
          crew_min: Number(form.crewMin) || 1,
          crew_max: Number(form.crewMax) || 1,
          scu_capacity: form.scuCapacity ? Number(form.scuCapacity) : undefined,
          origin: form.origin || null,
          gameId: defaultGameId,
        });
      }} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-slate-400 mb-1 block">Name *</label>
            <input value={form.name} onChange={e => set('name', e.target.value)} placeholder="e.g. MISC Prospector" required />
          </div>
          <div>
            <label className="text-xs text-slate-400 mb-1 block">Type</label>
            <select value={form.type} onChange={e => set('type', e.target.value)}>
              <option value="">Automatic</option>
              {VEHICLE_TYPES.filter(t => t !== 'other').map(t => <option key={t} value={t}>{fmtLabel(t)}</option>)}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="text-xs text-slate-400 mb-1 block">Crew min</label>
            <input
              type="number"
              min="1"
              value={form.crewMin}
              onChange={e => set('crewMin', e.target.value)}
              placeholder="1"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400 mb-1 block">Crew max</label>
            <input
              type="number"
              min="1"
              value={form.crewMax}
              onChange={e => set('crewMax', e.target.value)}
              placeholder="1"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400 mb-1 block">SCU capacity</label>
            <input
              type="number"
              min="0"
              value={form.scuCapacity}
              onChange={e => set('scuCapacity', e.target.value)}
              placeholder="Automatic"
              title="Leave empty to use the ship's cargo grid"
            />
          </div>
        </div>
        <Field label="Origin" hint="Pledge: on your RSI account. In-game: bought or earned while playing.">
          <select value={form.origin} onChange={e => set('origin', e.target.value)}><OriginOptions /></select>
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={add.isPending}><Plus size={14} /> Add</Button>
        </div>
      </form>
    </Modal>
  );
}

export function Vehicles() {
  const qc = useQueryClient();
  const [category, setCategory] = useState('');
  const [sort, setSort] = useState<Sort>({ key: 'name', descending: false });
  const [newOpen, setNewOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { data: games = [] } = useQuery({ queryKey: ['games'], queryFn: gamesApi.list });
  const scGame = findStarCitizenGame(games as any[]);
  const scGameId = scGame?.id;
  const { data: vehicles = [] } = useQuery({ queryKey: ['vehicles', scGameId], queryFn: () => vehiclesApi.list(scGameId ? { gameId: scGameId } : undefined) });
  const { data: shipMatrix = [] } = useQuery({
    queryKey: ['ship-matrix'],
    queryFn: vehiclesApi.shipMatrix,
    staleTime: 60 * 60 * 1000,
  });
  const matrixByName = new Map((shipMatrix as any[]).map(s => [String(s.name).toLowerCase(), s]));

  const shown = sortRows((vehicles as any[]).filter(v => !category || v.type === category), sort);

  const remove = useMutation({
    mutationFn: (id: number) => vehiclesApi.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vehicles'] }),
  });

  const setOrigin = useMutation({
    mutationFn: ({ id, origin }: { id: number; origin: string | null }) => vehiclesApi.update(id, { origin }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vehicles'] }),
  });

  const countOrigin = (origin: string | null) => (vehicles as any[]).filter(v => (v.origin ?? null) === origin).length;
  const pledged = countOrigin('pledge');
  const inGame = countOrigin('in_game');
  const notSet = countOrigin(null);

  const handleHangarFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (pledged + notSet > 0) {
      const replaced = [pledged && `${pledged} marked Pledge`, notSet && `${notSet} with no origin set`].filter(Boolean).join(' and ');
      const advice = notSet ? ' If any of those were bought in game, cancel and mark them In-game first.' : '';
      if (!window.confirm(`This import replaces the ships already here: ${replaced}. Ships marked In-game are kept.${advice} Continue?`)) {
        event.target.value = '';
        return;
      }
    }

    setImportError(null);
    setImportSuccess(null);
    setImporting(true);

    try {
      const ships = parseHangarExport(await file.text());
      await vehiclesApi.importHangar(scGameId!, ships);
      qc.invalidateQueries({ queryKey: ['vehicles'] });
      const unknown = ships.filter(s => !s.origin).length;
      setImportSuccess(`Imported ${ships.length} ${ships.length === 1 ? 'ship' : 'ships'} from HangarXPLOR.${unknown ? ` The file doesn't say where ${unknown} came from, so set the origin below.` : ' All are marked Pledge.'}`);
    } catch (err) {
      setImportError(errorMessage(err));
    } finally {
      setImporting(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const openHangarImport = () => fileInputRef.current?.click();

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">Vehicles</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {[`${(vehicles as any[]).length} registered`, pledged && `${pledged} pledged`, inGame && `${inGame} in-game`, notSet && `${notSet} not set`].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json"
            onChange={handleHangarFile}
            className="hidden"
          />
          <Button onClick={openHangarImport} disabled={importing}>
            <FileSearch size={15} /> Import HangarXPLOR .json
          </Button>
          <Button onClick={() => setNewOpen(true)}>
            <Plus size={15} /> Add Vehicle
          </Button>
        </div>
      </div>

      <p className="text-sm text-slate-400">
        Import your pledged ships with the <a href={HANGARXPLOR_URL} target="_blank" rel="noreferrer" className="text-blue-400 hover:underline">HangarXPLOR</a> browser
        extension: on your hangar page on the RSI website, choose <strong>Download JSON</strong>, then open that file here. It lists only pledges, so add ships you bought in game with <strong>Add Vehicle</strong>.
      </p>

      {importError && <Notice kind="error">Import failed: {importError}</Notice>}
      {importSuccess && <Notice kind="success">{importSuccess}</Notice>}

      <CategoryFilter categories={VEHICLE_TYPES} items={(vehicles as any[]).map(v => v.type)} value={category} onChange={setCategory} />

      <Card className="p-0">
        <Table>
          <thead><tr><SortTh name="name" sort={sort} onSort={setSort}>Name</SortTh><SortTh name="type" sort={sort} onSort={setSort}>Type</SortTh><Th>Origin</Th><Th>Foci</Th><Th>Crew</Th><SortTh name="scu_capacity" sort={sort} onSort={setSort}>Cargo (SCU)</SortTh><Th /></tr></thead>
          <tbody>
            {shown.length === 0 ? (
              <Tr><Td colSpan={7} className="text-center text-slate-500">{category ? `No ${fmtLabel(category).toLowerCase()} ships.` : 'No vehicles yet.'}</Td></Tr>
            ) : (
              shown.map((v: any) => {
                const matrix = matrixByName.get(String(v.name).toLowerCase());
                const crewMin = matrix?.crewMin ?? v.crew_min ?? 1;
                const crewMax = matrix?.crewMax ?? v.crew_max ?? 1;
                const cargo = v.scu_capacity ?? matrix?.cargo;
                const foci = matrix?.foci?.length ? matrix.foci.join(', ') : '—';
                return (
                  <Tr key={v.id}>
                    <Td className="font-medium text-slate-200">
                    {v.name}
                    {v.nickname && <span className="italic font-normal text-slate-400"> – {v.nickname}</span>}
                  </Td>
                    <Td><Badge label={v.type} /></Td>
                    <Td>
                      <select
                        aria-label={`Origin of ${v.name}`}
                        className="min-w-[6.5rem]"
                        value={v.origin ?? ''}
                        onChange={e => setOrigin.mutate({ id: v.id, origin: e.target.value || null })}
                      >
                        <OriginOptions />
                      </select>
                    </Td>
                    <Td className="text-slate-400">{foci}</Td>
                    <Td className="text-slate-400">{crewMin}–{crewMax}</Td>
                    <Td className="text-slate-400">{cargo || '—'}</Td>
                    <Td><Button variant="danger" size="sm" onClick={() => remove.mutate(v.id)}><Trash2 size={12} /></Button></Td>
                  </Tr>
                );
              })
            )}
          </tbody>
        </Table>
      </Card>

      <NewVehicleModal open={newOpen} onClose={() => setNewOpen(false)} defaultGameId={scGameId} />
    </div>
  );
}
