import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { clanApi, settingsApi } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { sortRows, type Sort } from '@/lib/sort';
import { BLUEPRINT_CATEGORIES, cn, fmtLabel, plural, VEHICLE_TYPES } from '@/lib/utils';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CategoryFilter } from '@/components/CategoryFilter';
import { OrgVersionNotice } from '@/components/OrgVersionNotice';
import { Notice } from '@/components/ui/Notice';
import { SortTh, Table, Td, Th, Tr } from '@/components/ui/Table';

interface OrgPage {
  orgName: string;
  fleetIsAnonymous: boolean;
  /** What the org collects. */
  sharing: { ships: boolean; blueprints: boolean };
  ships: { name: string; type: string; scu_capacity: number; count: number; owners: { username: string; count: number }[] }[];
  blueprints: { product_name: string; category: string; members: string[] }[];
}

interface Row { name: string; category: string; count: number; scu: number | null; people: string }

/** Opening the page again within this time shows the same answer, without asking the org's server. */
const FRESH_MS = 5 * 60_000;

const VIEWS = {
  ships: { label: 'Ships', noun: 'ships', categories: VEHICLE_TYPES, sort: { key: 'count', descending: true }, empty: 'Nobody in your org has shared ships yet.' },
  blueprints: { label: 'Blueprints', noun: 'blueprints', categories: BLUEPRINT_CATEGORIES, sort: { key: 'name', descending: false }, empty: 'Nobody in your org has shared blueprints yet.' },
} as const;
type View = keyof typeof VIEWS;

/** A newer server can have categories that this app doesn't know. Without this, no button would show those. */
const category = (known: readonly string[], value: string) => (known.includes(value) ? value : 'other');

const toRows = (org: OrgPage): Record<View, Row[]> => ({
  ships: org.ships.map(s => ({
    name: s.name, category: category(VEHICLE_TYPES, s.type), count: s.count, scu: s.scu_capacity || null,
    people: s.owners.map(o => (o.count > 1 ? `${o.username} ×${o.count}` : o.username)).join(', '),
  })),
  blueprints: org.blueprints.map(b => ({
    name: b.product_name, category: category(BLUEPRINT_CATEGORIES, b.category), count: b.members.length, scu: null, people: b.members.join(', '),
  })),
});

function OrgList({ view, rows, anonymous }: { view: View; rows: Row[]; anonymous: boolean }) {
  const { noun, categories, sort: firstSort, empty } = VIEWS[view];
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<Sort>(firstSort);

  const isShips = view === 'ships';
  const words = search.trim().toLowerCase();
  const found = rows.filter(r => !words || r.name.toLowerCase().includes(words) || r.people.toLowerCase().includes(words));
  const shown = sortRows(found.filter(r => !category || r.category === category), sort);

  if (rows.length === 0) return <Card className="text-center text-sm text-slate-500">{empty}</Card>;

  return (
    <>
      {isShips && anonymous && (
        <Notice kind="info">Your org hides who owns which ship, so you only see how many there are.</Notice>
      )}
      <input
        type="text"
        aria-label={`Search ${noun}`}
        placeholder={isShips && anonymous ? 'Search by name…' : 'Search by name or member…'}
        value={search}
        onChange={e => setSearch(e.target.value)}
      />
      <CategoryFilter categories={categories} items={found.map(r => r.category)} value={category} onChange={setCategory} />
      <Card className="p-0">
        <Table>
          <thead>
            <tr>
              <SortTh name="name" sort={sort} onSort={setSort}>Name</SortTh>
              <SortTh name="category" sort={sort} onSort={setSort}>{isShips ? 'Type' : 'Category'}</SortTh>
              {isShips && <SortTh name="scu" sort={sort} onSort={setSort}>Cargo (SCU)</SortTh>}
              <SortTh name="count" sort={sort} onSort={setSort}>{isShips ? 'In the org' : 'Members'}</SortTh>
              {!(isShips && anonymous) && <Th>{isShips ? 'Owners' : 'Unlocked by'}</Th>}
            </tr>
          </thead>
          <tbody>
            {shown.map(r => (
              <Tr key={r.name}>
                <Td className="font-medium text-slate-200">{r.name}</Td>
                <Td><Badge label={r.category} /></Td>
                {isShips && <Td className="text-slate-400">{r.scu ?? '—'}</Td>}
                <Td className="text-slate-400">{r.count}</Td>
                {!(isShips && anonymous) && <Td className="text-slate-400">{r.people || '—'}</Td>}
              </Tr>
            ))}
          </tbody>
        </Table>
        {shown.length === 0 && (
          <p className="p-4 text-center text-sm text-slate-500">
            {words ? `No ${noun} match your search${category ? ` under ${fmtLabel(category)}` : ''}.` : `No ${noun} under ${fmtLabel(category)}.`}
          </p>
        )}
      </Card>
    </>
  );
}

/** What the org's members share. The org's server is only asked when this page opens or on Refresh. */
export function Org() {
  const [view, setView] = useState<View>('ships');
  const { data: settings } = useQuery<any>({ queryKey: ['settings'], queryFn: settingsApi.get });
  const connected = settings?.clanSyncEnabled === 'true';

  const { data, error, isFetching, dataUpdatedAt, refetch } = useQuery<OrgPage>({
    queryKey: ['org', settings?.clanServerUrl, settings?.clanHandle],
    queryFn: clanApi.org,
    enabled: connected,
    staleTime: FRESH_MS,
    gcTime: 60 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // After a short problem, what was fetched before is still worth showing. After a refusal it isn't.
  const passes = !error || (error as any).response?.status === 502;
  const org = connected && passes ? data : undefined;
  const rows = org && toRows(org);
  const views = (Object.keys(VIEWS) as View[]).filter(v => org?.sharing[v]);
  const shownView = views.includes(view) ? view : views[0];
  const ships = org?.ships.reduce((sum, s) => sum + s.count, 0) ?? 0;
  const time = new Date(dataUpdatedAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-100">{org?.orgName || 'Org'}</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {org ? [org.sharing.ships && plural(ships, 'ship'), org.sharing.blueprints && plural(org.blueprints.length, 'blueprint'), `from ${time}`].filter(Boolean).join(' · ') : "Your org's ships and blueprints"}
          </p>
        </div>
        {connected && (
          <Button variant="secondary" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw size={15} className={cn(isFetching && 'animate-spin')} /> {isFetching ? 'Fetching…' : 'Refresh'}
          </Button>
        )}
      </div>

      {settings && !connected && (
        <Notice kind="info">
          This page shows what your org's members share. Connect to your org's server under{' '}
          <Link to="/settings#org-sync" className="text-blue-400 hover:underline">Settings → Org sync</Link> to see it.
        </Notice>
      )}
      {connected && !error && <OrgVersionNotice />}
      {connected && error && !isFetching && (
        <Notice kind={org ? 'warning' : 'error'}>
          {errorMessage(error)}{org && ` This is what it showed on ${time}.`}
        </Notice>
      )}
      {connected && !org && isFetching && <p className="py-4 text-center text-sm text-slate-500">Fetching…</p>}

      {rows && !shownView && <Notice kind="info">Your org doesn't collect ships or blueprints.</Notice>}
      {rows && shownView && (
        <>
          <div role="group" aria-label="What to show" className="flex gap-2">
            {views.map(v => (
              <Button key={v} variant={v === shownView ? 'primary' : 'secondary'} aria-pressed={v === shownView} onClick={() => setView(v)}>
                {VIEWS[v].label}
              </Button>
            ))}
          </div>
          <OrgList key={shownView} view={shownView} rows={rows[shownView]} anonymous={org!.fleetIsAnonymous} />
        </>
      )}
    </div>
  );
}
