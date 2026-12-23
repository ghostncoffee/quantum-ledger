import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Table, Th, Td, Tr } from '@/components/ui/Table';
import { accountingApi } from '@/lib/api';
import {
  axisTicks, hourlyProfit, profitPeriods, rangeStart, RANGES, toDay, type HourlyProfit, type Period, type Range,
} from '@/lib/profit';
import { cn, fmtCurrency, fmtDuration, fmtLabel, plural, profitColor } from '@/lib/utils';

// Blue and red rather than green and red, which look the same to many colour-blind people.
const barColor = (n: number) => (n < 0 ? 'bg-[#eb6263]' : 'bg-[#338ced]');
const compact = (n: number) => n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });

const SHIPS_SHOWN = 8;
const STEP_NAMES = { day: 'day', week: 'week', month: 'month', year: 'year' };

function Columns({ periods, currency }: { periods: Period[]; currency: string }) {
  const [active, setActive] = useState<number | null>(null);
  const ticks = axisTicks(periods.map(p => p.profit));
  const low = ticks[0];
  const high = ticks[ticks.length - 1];
  const at = (n: number) => ((n - low) / (high - low)) * 100; // % from the bottom
  const every = Math.ceil(periods.length / 8);
  const shown = active == null ? null : periods[active];
  const middle = active == null ? 0 : ((active + 0.5) / periods.length) * 100;

  return (
    <div className="flex gap-2 text-xs text-slate-400">
      <div className="relative h-52 w-12 shrink-0 tabular-nums">
        {ticks.map(t => <span key={t} className="absolute right-0 translate-y-1/2" style={{ bottom: `${at(t)}%` }}>{compact(t)}</span>)}
      </div>
      <div className="min-w-0 flex-1">
        <div className="relative h-52" onMouseLeave={() => setActive(null)}>
          {ticks.map(t => (
            <div key={t} className={cn('absolute inset-x-0 border-t', t === 0 ? 'border-slate-500' : 'border-[#1e2d4f]')} style={{ bottom: `${at(t)}%` }} />
          ))}
          <div className="absolute inset-0 flex">
            {periods.map((p, i) => (
              <button
                key={p.name}
                type="button"
                aria-label={`${p.name}: ${fmtCurrency(p.profit, currency)} profit`}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                className={cn('relative h-full min-w-0 flex-1 cursor-default outline-none', active === i && 'bg-white/5')}
              >
                {p.profit !== 0 && (
                  <span
                    className={cn('absolute inset-x-px mx-auto max-w-6 min-h-0.5', barColor(p.profit), p.profit < 0 ? 'rounded-b' : 'rounded-t')}
                    style={{ bottom: `${at(Math.min(0, p.profit))}%`, height: `${Math.abs(at(p.profit) - at(0))}%` }}
                  />
                )}
              </button>
            ))}
          </div>
          {shown && (
            <div
              className="pointer-events-none absolute top-0 z-10 whitespace-nowrap rounded-lg border border-[#1e2d4f] bg-[#0a0e1a] px-3 py-2 shadow-xl"
              style={middle > 50 ? { right: `calc(${100 - middle}% + 1rem)` } : { left: `calc(${middle}% + 1rem)` }}
            >
              <p className="text-slate-400">{shown.name}</p>
              <p className="text-sm font-semibold text-slate-100">{fmtCurrency(shown.profit, currency)}</p>
              <p>Revenue {fmtCurrency(shown.income, currency)}</p>
              <p>Costs {fmtCurrency(shown.costs, currency)}</p>
            </div>
          )}
        </div>
        <div className="mt-2 flex h-4">
          {periods.map((p, i) => (
            <span key={p.name} className="relative flex-1">
              {i % every === 0 && <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{p.label}</span>}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function PeriodTable({ periods, currency }: { periods: Period[]; currency: string }) {
  return (
    <Table className="max-h-60 overflow-y-auto">
      <thead><tr><Th>Period</Th><Th>Revenue</Th><Th>Costs</Th><Th>Profit</Th></tr></thead>
      <tbody>
        {[...periods].reverse().map(p => (
          <Tr key={p.name}>
            <Td>{p.name}</Td>
            <Td>{fmtCurrency(p.income, currency)}</Td>
            <Td>{fmtCurrency(p.costs, currency)}</Td>
            <Td className={profitColor(p.profit)}>{fmtCurrency(p.profit, currency)}</Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

function HourlyBars({ rows, currency, empty }: { rows: HourlyProfit[]; currency: string; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-slate-500">{empty}</p>;
  const low = Math.min(0, ...rows.map(r => r.perHour));
  const high = Math.max(0, ...rows.map(r => r.perHour));
  const width = (n: number) => (Math.abs(n) / (high - low || 1)) * 100;
  return (
    <ul className="space-y-3">
      {rows.map(r => (
        <li key={r.name}>
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-slate-200" title={r.name}>{r.name}</span>
            <span className="shrink-0 font-semibold tabular-nums text-slate-100">{fmtCurrency(r.perHour, currency)}</span>
          </div>
          <div className="relative my-1 h-2.5">
            <span
              className={cn('absolute inset-y-0 min-w-0.5', barColor(r.perHour), r.perHour < 0 ? 'rounded-l' : 'rounded-r')}
              style={{ left: `${width(low) - (r.perHour < 0 ? width(r.perHour) : 0)}%`, width: `${width(r.perHour)}%` }}
            />
            {low < 0 && <span className="absolute -inset-y-0.5 border-l border-slate-500" style={{ left: `${width(low)}%` }} />}
          </div>
          <p className="text-xs text-slate-500">
            {plural(r.runs, 'run')}, {fmtDuration(r.hours)}, {fmtCurrency(r.profit, currency)} profit
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Profit over time, and what earns the most per hour. Uses the same totals as the rest of Accounting. */
export function ProfitCharts({ gameId, currency }: { gameId: number; currency: string }) {
  const [range, setRange] = useState<Range>('all');
  const [asTable, setAsTable] = useState(false);
  const [allShips, setAllShips] = useState(false);

  // Under the summary's key, because everything that changes the summary changes this too.
  const { data: days } = useQuery({ queryKey: ['accounting-summary', gameId, 'days'], queryFn: () => accountingApi.days(gameId) });
  const { data: runs } = useQuery({ queryKey: ['runs-report', gameId], queryFn: () => accountingApi.runsReport({ gameId }) });
  if (!days || !runs) return null;

  const today = toDay(new Date());
  const { step, periods } = profitPeriods(days, range, today);
  const total = periods.reduce((s, p) => s + p.profit, 0);
  const from = rangeStart(range, today);
  const byType = hourlyProfit(runs, r => fmtLabel(r.type), from);
  const byShip = hourlyProfit(runs, r => r.vehicle_name, from);
  const hasTrading = byType.some(r => r.name === 'Trading');
  const period = range === 'all' ? '' : ` in the ${RANGES[range].toLowerCase()}`;

  return (
    <section aria-label="Profit charts" className="space-y-3">
      <div className="flex items-center gap-2">
        <label htmlFor="profit-range" className="text-xs text-slate-400">Period</label>
        <select id="profit-range" className="!w-40" value={range} onChange={e => setRange(e.target.value as Range)}>
          {Object.entries(RANGES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Profit per {STEP_NAMES[step]}</CardTitle>
          {periods.length > 0 && (
            <div className="flex items-center gap-3 text-sm">
              <span className="text-slate-400">
                Total <span className="font-semibold text-slate-100">{fmtCurrency(total, currency)}</span>
              </span>
              <Button variant="secondary" size="sm" onClick={() => setAsTable(t => !t)}>{asTable ? 'Show chart' : 'Show table'}</Button>
            </div>
          )}
        </CardHeader>
        {periods.length === 0
          ? <p className="text-sm text-slate-500">No revenue or costs{period || ' yet'}.</p>
          : asTable
            ? <PeriodTable periods={periods} currency={currency} />
            : <Columns key={`${range}-${step}`} periods={periods} currency={currency} />}
      </Card>

      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Profit per hour by activity</CardTitle></CardHeader>
          <HourlyBars rows={byType} currency={currency} empty={`No finished runs${period || ' yet'}.`} />
          {hasTrading && (
            <p className="mt-3 text-xs text-slate-400">Trading looks better than it is: what you paid for the cargo isn't subtracted from a run's profit.</p>
          )}
        </Card>
        <Card>
          <CardHeader><CardTitle>Profit per hour by ship</CardTitle></CardHeader>
          <HourlyBars rows={allShips ? byShip : byShip.slice(0, SHIPS_SHOWN)} currency={currency} empty={`No finished runs with a ship${period || ' yet'}.`} />
          {byShip.length > SHIPS_SHOWN && (
            <Button variant="ghost" size="sm" className="mt-3" onClick={() => setAllShips(a => !a)}>
              {allShips ? 'Show fewer' : `Show all ${byShip.length} ships`}
            </Button>
          )}
        </Card>
      </div>
    </section>
  );
}
