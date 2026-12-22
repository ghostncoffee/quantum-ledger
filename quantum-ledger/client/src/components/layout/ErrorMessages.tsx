import { useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { Notice } from '@/components/ui/Notice';
import { dismissError, shownErrors } from '@/lib/errors';

/** Actions that failed, in the corner of the window and above any open dialog. */
export function ErrorMessages() {
  const errors = useSyncExternalStore(shownErrors.subscribe, shownErrors.get);
  return (
    <div className="fixed bottom-4 right-4 z-[60] w-96 max-w-[calc(100vw-2rem)] space-y-2">
      {errors.map(e => (
        <div key={e.id} className="relative rounded-xl bg-[#0f1629] shadow-2xl [&>[role=alert]]:pr-10">
          <Notice kind="error">{e.message}</Notice>
          <button
            type="button"
            aria-label="Close message"
            onClick={() => dismissError(e.id)}
            className="absolute right-2 top-2 rounded-lg p-1.5 text-red-300 hover:bg-red-900/40"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
