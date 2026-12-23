import { cn, fmtLabel } from '@/lib/utils';

interface CategoryFilterProps {
  /** Every category there is, in the order to show them. Those without items are left out. */
  categories: readonly string[];
  /** The category of each item. */
  items: string[];
  /** An empty string shows everything. */
  value: string;
  onChange: (category: string) => void;
}

/** Buttons that show one category, each with how many items are in it. */
export function CategoryFilter({ categories, items, value, onChange }: CategoryFilterProps) {
  const count = (category: string) => items.filter(item => item === category).length;
  // The chosen one stays, or removing its last item would leave a filter on that nobody can see.
  const shown = categories.filter(category => count(category) > 0 || category === value);
  if (shown.length < 2 && !value) return null;

  return (
    <div role="group" aria-label="Category" className="flex flex-wrap gap-2">
      {['', ...shown].map(category => (
        <button
          key={category}
          type="button"
          aria-pressed={value === category}
          onClick={() => onChange(category)}
          className={cn(
            'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
            value === category
              ? 'border-blue-600 bg-blue-900/50 text-blue-200'
              : 'border-[#1e2d4f] text-slate-400 hover:bg-[#1a2444] hover:text-slate-200',
          )}
        >
          {category ? fmtLabel(category) : 'All'} <span className="opacity-60">{category ? count(category) : items.length}</span>
        </button>
      ))}
    </div>
  );
}
