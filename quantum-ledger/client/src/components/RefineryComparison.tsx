import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight } from 'lucide-react';
import { Card, CardTitle } from '@/components/ui/Card';
import { Table, Th, Td, Tr } from '@/components/ui/Table';
import { pricesApi, refinerySessionsApi } from '@/lib/api';
import { RANGES, rangeStart, toDay, type Range } from '@/lib/profit';
import {
  COMPARE_BY, compareRefining, oreKey, oresIn, ownPrices, withMarketPrices, type CompareBy,
} from '@/lib/refineryComparison';
import { cn, fmt, fmtCurrency, fmtDuration, plural, profitColor } from '@/lib/utils';

const percent = (n: number) => `${fmt(n * 100, 1)}%`;
/** Rounded first, so that a tiny difference isn't shown as "+0%" in green. */
const roundChange = (n: number) => Math.round(n * 1000) / 1000;
const signed = (n: number) => `${n > 0 ? '+' : ''}${percent(n)}`;

/** Which refining method and station paid off best, from the player's own finished jobs. */
export function RefineryComparison({ currency }: { currency: string }) {
  const [open, setOpen] = useState(true);
  const [by, setBy] = useState<CompareBy>('method');
  const [ore, setOre] = useState('');
  const [range, setRange] = useState<Range>('all');

  // Under the key of the jobs, because everything that changes those changes this too.
  const { data: finished = [] } = useQuery({ queryKey: ['refinery-sessions', 'finished'], queryFn: refinerySessionsApi.finished });
  const own = ownPrices(finished);
  const { data: market } = useQuery({
    queryKey: ['sell-prices'],
    queryFn: pricesApi.sell,
    enabled: finished.some(o => !own.has(oreKey(o.material))),
    staleTime: 5 * 60 * 1000,
    refetchInterval: q => (q.state.data?.refreshing ? 2_000 : false),
  });
  if (finished.length === 0) return null;

  const from = rangeStart(range, toDay(new Date()));
  const shown = finished.filter(o => (!from || (o.day ?? '') >= from) && (!ore || oreKey(o.material) === ore));
  const prices = withMarketPrices(own, finished, market?.commodities ?? []);
  const rows = compareRefining(shown, by, prices);
  const compared = rows.filter(r => r.change !== null);
  const top = compared.length > 1 ? roundChange(compared[0].change!) : 0;
  const best = top > 0 ? compared.filter(r => roundChange(r.change!) === top).map(r => r.name) : [];

  const noPrice = oresIn(shown).filter(o => !prices.has(o.key)).map(o => o.name);
  const noCost = new Set(shown.filter(o => !(o.fee > 0)).map(o => o.job)).size;
  const what = { method: 'method', station: 'station', both: 'method or station' }[by];

  return (
    <Card>
      <button type="button" aria-expanded={open} className="flex items-center gap-2 w-full text-left" onClick={() => setOpen(v => !v)}>
        <ChevronRight size={13} className={cn('text-slate-500 transition-transform', open && 'rotate-90')} />
        <CardTitle>What paid off best</CardTitle>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <label className="flex items-center gap-2 text-xs text-slate-400">Compare
              <select className="!w-44" value={by} onChange={e => setBy(e.target.value as CompareBy)}>
                {Object.entries(COMPARE_BY).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-400">Ore
              <select className="!w-40" value={ore} onChange={e => setOre(e.target.value)}>
                <option value="">All ores</option>
                {oresIn(finished).map(o => <option key={o.key} value={o.key}>{o.name}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-400">Period
              <select className="!w-40" value={range} onChange={e => setRange(e.target.value as Range)}>
                {Object.entries(RANGES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            </label>
          </div>

          {rows.length === 0 ? (
            <p className="text-sm text-slate-500">
              {shown.length === 0 ? 'No finished jobs here.' : `None of these jobs has a ${by === 'both' ? 'method and station' : what}.`}
            </p>
          ) : (
            <>
              <p className="text-sm text-slate-300">
                {best.length > 0
                  ? <><span className="font-semibold text-slate-100">{best.join(' and ')}</span> paid off best: {percent(top)} more than your average for the same ore, after costs.</>
                  : compared.length > 1
                    ? 'These paid off equally well.'
                    : `Nothing to compare yet. That takes jobs with the same ore, a cost and another ${what}.`}
              </p>
              <Table>
                <thead>
                  <tr>
                    <Th>{by === 'station' ? 'Station' : 'Method'}</Th><Th>Against average</Th>
                    {ore && <Th>Profit per SCU</Th>}
                    <Th>Yield</Th><Th>Cost per SCU</Th><Th>Average time</Th><Th>Refined</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => {
                    const change = r.change === null ? null : roundChange(r.change);
                    return (
                      <Tr key={r.name}>
                        <Td className="font-medium text-slate-200">{r.name}</Td>
                        <Td className={cn('font-semibold tabular-nums', change !== null && profitColor(change))}>{change === null ? '—' : signed(change)}</Td>
                        {ore && <Td className="tabular-nums">{fmtCurrency(r.profitPerScu, currency)}</Td>}
                        <Td className="tabular-nums">{percent(r.yield)}</Td>
                        <Td className="tabular-nums">{fmtCurrency(r.costPerScu, currency)}</Td>
                        <Td className="tabular-nums">{fmtDuration(r.minutes === null ? null : Math.round(r.minutes) / 60)}</Td>
                        <Td className="tabular-nums">{fmt(r.input, 1)} SCU <span className="text-slate-500">in {plural(r.jobs, 'job')}</span></Td>
                      </Tr>
                    );
                  })}
                </tbody>
              </Table>
              <div className="space-y-1 text-xs text-slate-500">
                <p>
                  Against average is the profit after refining costs, next to your average for the same ore. Every ore has one price:
                  what you got for it on average, or else the best price on UEX.
                </p>
                {noCost > 0 && <p>{plural(noCost, 'job')} without a refining cost only {noCost === 1 ? 'counts' : 'count'} for the yield and time.</p>}
                {noPrice.length > 0 && <p>No price known for {noPrice.join(', ')}, so {noPrice.length === 1 ? 'it isn\'t' : 'they aren\'t'} part of the comparison with your average.</p>}
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
