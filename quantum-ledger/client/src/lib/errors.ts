import axios from 'axios';

/** Why a request failed, in words the user can act on. */
export function errorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const reason = err.response?.data?.error;
    if (typeof reason === 'string') return reason;
    return err.response
      ? 'Quantum Ledger could not do that. Try again.'
      : 'Quantum Ledger is not responding. Close the app and open it again.';
  }
  return err instanceof Error ? err.message : String(err);
}

// ─── Errors shown in the corner of the window ─────────────────────────────────
// Kept outside React, so that code which isn't a component can report an error too.

export interface ShownError { id: number; message: string }

let shown: ShownError[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function set(next: ShownError[]) {
  shown = next;
  listeners.forEach(l => l());
}

/** Shows an error until the user closes it or a few seconds pass. A repeat replaces the earlier one. */
export function showError(message: string) {
  const id = nextId++;
  set([...shown.filter(e => e.message !== message), { id, message }].slice(-3));
  setTimeout(() => dismissError(id), 10_000);
}

export function dismissError(id: number) {
  if (shown.some(e => e.id === id)) set(shown.filter(e => e.id !== id));
}

export const shownErrors = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  get: () => shown,
};
