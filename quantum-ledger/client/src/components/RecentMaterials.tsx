import { useQuery } from '@tanstack/react-query';
import { miningApi, salvageApi } from '@/lib/api';
import { cn } from '@/lib/utils';

interface RecentMaterialsProps {
  kind: 'mining' | 'salvage';
  runId: number;
  /** The material in the form now. */
  value: string;
  onPick: (material: string) => void;
  /** The ID of the amount field, which is where the cursor goes next. */
  amountId: string;
}

/** Buttons that fill in one of the materials logged most recently, on this run or an earlier one. */
export function RecentMaterials({ kind, runId, value, onPick, amountId }: RecentMaterialsProps) {
  const { data: materials = [] } = useQuery<string[]>({
    queryKey: ['recent-materials', kind, runId],
    queryFn: () => (kind === 'mining' ? miningApi : salvageApi).getRecent(runId),
  });
  if (materials.length === 0) return null;

  const isPicked = (material: string) => material.toLowerCase() === value.trim().toLowerCase();
  return (
    <div role="group" aria-label="Recently logged" className="mt-2 flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-slate-500">Recent</span>
      {materials.map(material => (
        <button
          key={material}
          type="button"
          aria-pressed={isPicked(material)}
          onClick={() => {
            onPick(material);
            document.getElementById(amountId)?.focus();
          }}
          className={cn(
            'rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors',
            isPicked(material)
              ? 'border-blue-600 bg-blue-900/50 text-blue-200'
              : 'border-[#1e2d4f] text-slate-400 hover:bg-[#1a2444] hover:text-slate-200',
          )}
        >
          {material}
        </button>
      ))}
    </div>
  );
}
