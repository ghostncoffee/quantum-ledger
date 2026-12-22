import { cn } from '@/lib/utils';

interface StatCardProps {
  label: string;
  value: string;
  sub?: string;
  trend?: 'up' | 'down' | 'neutral' | 'info' | 'warn';
  className?: string;
}

export function StatCard({ label, value, sub, trend, className }: StatCardProps) {
  const trendColor = trend === 'up' ? 'text-emerald-400'
    : trend === 'down' ? 'text-red-400'
    : trend === 'info' ? 'text-blue-400'
    : trend === 'warn' ? 'text-amber-400'
    : 'text-slate-300';
  return (
    <div className={cn('rounded-xl border border-[#1e2d4f] bg-[#141c35] p-4', className)}>
      <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">{label}</p>
      <p className={cn('mt-1 text-2xl font-bold', trendColor)}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
    </div>
  );
}
