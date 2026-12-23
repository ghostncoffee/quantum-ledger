import { ArrowDown, ArrowUp } from 'lucide-react';
import { nextSort, type Sort } from '@/lib/sort';
import { cn } from '@/lib/utils';

export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    // A table that fills a card (<Card className="p-0">) uses the card's border instead of its own.
    <div className={cn('overflow-x-auto rounded-lg border border-[#1e2d4f] [.p-0>&]:rounded-xl [.p-0>&]:border-0', className)}>
      <table className="w-full text-sm">{children}</table>
    </div>
  );
}

export function Th({ children, className, ariaSort }: { children?: React.ReactNode; className?: string; ariaSort?: 'ascending' | 'descending' }) {
  return (
    <th aria-sort={ariaSort} className={cn('bg-[#0f1629] px-3 py-2 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide border-b border-[#1e2d4f]', className)}>
      {children}
    </th>
  );
}

/** A column heading that sorts the table by `name` when clicked. */
export function SortTh({ name, sort, onSort, children }: { name: string; sort: Sort; onSort: (sort: Sort) => void; children: React.ReactNode }) {
  const active = sort.key === name;
  const Arrow = sort.descending ? ArrowDown : ArrowUp;
  return (
    <Th ariaSort={active ? (sort.descending ? 'descending' : 'ascending') : undefined}>
      <button type="button" onClick={() => onSort(nextSort(sort, name))} className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-slate-300">
        {children}
        <Arrow size={12} className={active ? undefined : 'invisible'} />
      </button>
    </Th>
  );
}

export function Td({ children, className, colSpan }: { children?: React.ReactNode; className?: string; colSpan?: number }) {
  return (
    <td colSpan={colSpan} className={cn('px-3 py-2.5 text-slate-300 border-b border-[#1e2d4f]/50', className)}>
      {children}
    </td>
  );
}

export function Tr({ children, className, onClick }: { children: React.ReactNode; className?: string; onClick?: () => void }) {
  return (
    <tr
      className={cn('hover:bg-[#1a2444]/40 transition-colors', onClick && 'cursor-pointer', className)}
      onClick={onClick}
    >
      {children}
    </tr>
  );
}
