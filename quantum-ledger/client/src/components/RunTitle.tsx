import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, X } from 'lucide-react';
import { runsApi } from '@/lib/api';
import { Button } from '@/components/ui/Button';

/** A run's heading, with an inline rename. A blank name goes back to "Run #id". */
export function RunTitle({ runId, title }: { runId: number; title: string | null }) {
  const qc = useQueryClient();
  // null while not renaming
  const [draft, setDraft] = useState<string | null>(null);
  const fallback = `Run #${runId}`;

  const rename = useMutation({
    mutationFn: (name: string) => runsApi.update(runId, { title: name }),
    onSuccess: async () => {
      // Run names appear on most pages, so mark everything stale.
      await qc.invalidateQueries();
      setDraft(null);
    },
  });

  const stop = () => { setDraft(null); rename.reset(); };

  if (draft === null) {
    return (
      <div className="flex items-center gap-2">
        <h1 className="text-2xl font-bold text-slate-100">{title || fallback}</h1>
        <Button variant="ghost" size="sm" aria-label="Rename run" title="Rename run" onClick={() => setDraft(title ?? '')}>
          <Pencil size={14} />
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={e => { e.preventDefault(); rename.mutate(draft.trim()); }}>
      <div className="flex items-center gap-2">
        <input
          autoFocus
          aria-label="Run name"
          className="w-80"
          placeholder={fallback}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape') stop(); }}
        />
        <Button type="submit" size="sm" disabled={rename.isPending}><Check size={13} /> Save</Button>
        <Button type="button" variant="secondary" size="sm" onClick={stop}><X size={13} /> Cancel</Button>
      </div>
      {rename.isError && (
        <p role="alert" className="mt-1 text-sm text-red-400">Couldn't rename this run. Try saving again.</p>
      )}
    </form>
  );
}
