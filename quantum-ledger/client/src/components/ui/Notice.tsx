import { AlertTriangle, CheckCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

interface NoticeProps {
  kind: 'success' | 'error';
  children: React.ReactNode;
}

/** A page-level message about the result of an action. */
export function Notice({ kind, children }: NoticeProps) {
  const Icon = kind === 'error' ? AlertTriangle : CheckCircle;
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start gap-2 rounded-xl border px-4 py-3 text-sm',
        kind === 'error' ? 'border-red-800 bg-red-900/20 text-red-300' : 'border-emerald-700 bg-emerald-900/20 text-emerald-300',
      )}
    >
      <Icon size={16} className="mt-0.5 shrink-0" />
      <div>{children}</div>
    </div>
  );
}
