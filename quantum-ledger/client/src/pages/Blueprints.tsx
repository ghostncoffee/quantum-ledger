import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { blueprintsApi, gamesApi } from '@/lib/api';
import { findStarCitizenGame, fmtDatetime } from '@/lib/utils';
import { useLogImport } from '@/hooks/useLogImport';
import { OldLogsNotice } from '@/components/OldLogsNotice';
import { TestVersionNotice } from '@/components/TestVersionNotice';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Table, Th, Td, Tr } from '@/components/ui/Table';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { StatCard } from '@/components/ui/StatCard';
import { Notice } from '@/components/ui/Notice';
import { Trash2, FileSearch, FolderOpen } from 'lucide-react';

export function Blueprints() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data: games = [] } = useQuery({ queryKey: ['games'], queryFn: gamesApi.list });
  const starCitizenGame = findStarCitizenGame(games as any[]);
  const starCitizenGameId = starCitizenGame?.id;

  const { data: summary } = useQuery({ queryKey: ['blueprints-summary', debouncedSearch], queryFn: () => blueprintsApi.summary({ search: debouncedSearch || undefined }) });
  const { data: blueprints = [] } = useQuery({
    queryKey: ['blueprints', debouncedSearch],
    queryFn: () => blueprintsApi.list({ search: debouncedSearch || undefined }),
  });
  const { data: defaultBlueprints = [] } = useQuery({
    queryKey: ['blueprints-defaults'],
    queryFn: blueprintsApi.defaults,
    staleTime: 60 * 60 * 1000,
  });

  const discoveredNames = new Set((blueprints as any[]).map(bp => String(bp.product_name).toLowerCase()));
  const visibleDefaults = (defaultBlueprints as any[]).filter(d =>
    !discoveredNames.has(String(d.output_name).toLowerCase()) &&
    (!search || String(d.output_name).toLowerCase().includes(search.toLowerCase()))
  );

  const removeMutation = useMutation({
    mutationFn: (id: number) => blueprintsApi.remove(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['blueprints'] }),
  });

  const { inputProps, importing, result: importResult, error: importError, clear } = useLogImport(starCitizenGameId);
  const handleImportClick = () => fileInputRef.current?.click();

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">Blueprints</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Star Citizen blueprints, collected from your current and old game logs
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input ref={fileInputRef} {...inputProps} />
          <Button onClick={handleImportClick} disabled={importing || !starCitizenGameId}>
            <FileSearch size={16} /> Import Game.log
          </Button>
          <Button variant="secondary" onClick={clear} disabled={importing || (!importResult && !importError)}>
            <FolderOpen size={16} /> Clear
          </Button>
        </div>
      </div>

      <TestVersionNotice />
      <OldLogsNotice />

      {importError && <Notice kind="error">Import failed: {importError}</Notice>}

      {importResult && (
        <Card>
          <CardHeader>
            <CardTitle>Recent import</CardTitle>
            <span className="text-sm text-emerald-400">Imported.</span>
          </CardHeader>
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard className="bg-[#0f1629]" label="Log files read" value={String(importResult.files)} />
            <StatCard className="bg-[#0f1629]" label="New blueprints" value={String(importResult.blueprints)} />
            <StatCard className="bg-[#0f1629]" label="New missions" value={String(importResult.missions)} />
          </div>
          <p className="mt-3 text-sm text-slate-400">Missions are listed on the Contracts page; anything already saved was skipped.</p>
          {importResult.notes.map(note => <p key={note} className="mt-1 text-sm text-amber-400">{note}</p>)}
        </Card>
      )}

      {summary && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard label="Total discovered" value={String((summary as any).total)} />
          {((summary as any).recent as any[]).length > 0 && (
            <StatCard
              className="lg:col-span-3"
              label="Latest"
              value={(summary as any).recent[0].product_name}
              sub={((summary as any).recent as any[]).slice(1, 3).map(bp => bp.product_name).join(' · ')}
            />
          )}
        </div>
      )}

      <input
        type="text"
        aria-label="Search blueprints"
        placeholder="Search by product name…"
        value={search}
        onChange={e => setSearch(e.target.value)}
      />

      <Card className="p-0">
        <Table>
          <thead>
            <tr>
              <Th>Product name</Th>
              <Th>Mission</Th>
              <Th>Trigger</Th>
              <Th>Discovered</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {(blueprints as any[]).map(bp => (
              <Tr key={bp.id}>
                <Td className="font-medium text-slate-200">{bp.product_name}</Td>
                <Td className="max-w-xs truncate text-slate-400">{bp.mission_debug_name || '-'}</Td>
                <Td>
                  {bp.mission_trigger && (
                    <Badge label={bp.mission_trigger} />
                  )}
                </Td>
                <Td className="text-slate-500 text-xs">{fmtDatetime(bp.discovered_at)}</Td>
                <Td>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => removeMutation.mutate(bp.id)}
                    disabled={removeMutation.isPending}
                  >
                    <Trash2 size={12} />
                  </Button>
                </Td>
              </Tr>
            ))}
            {visibleDefaults.map((d: any) => (
              <Tr key={d.key}>
                <Td className="font-medium text-slate-200">{d.output_name}</Td>
                <Td className="text-slate-600">—</Td>
                <Td><Badge label="default" /></Td>
                <Td className="text-slate-600 text-xs">Always available</Td>
                <Td />
              </Tr>
            ))}
          </tbody>
        </Table>
        {(blueprints as any[]).length === 0 && visibleDefaults.length === 0 && (
          <div className="p-4 text-center text-sm text-slate-500">
            No blueprints discovered yet. The app is auto-tracking Game.log on startup.
          </div>
        )}
      </Card>
    </div>
  );
}
