import { useRef, useState, type ChangeEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Undo2, Upload } from 'lucide-react';
import { RestoreModal, UndoRestoreModal } from '@/components/RestoreModal';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { backupApi, type PickedBackup } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { fmtDatetime } from '@/lib/utils';

/** Hands a file to the user, who is asked where to save it. */
function saveFile(file: Blob, name: string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  // Not right away, because the download still has to read it.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

function today(): string {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-');
}

/** Makes a backup and asks where to save it. */
export function useSaveBackup() {
  return useMutation({
    meta: { showsOwnError: true },
    mutationFn: backupApi.file,
    onSuccess: file => saveFile(file, `Quantum-Ledger-backup-${today()}.db`),
  });
}

export function BackupSettings() {
  const qc = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<PickedBackup | null>(null);
  const [undoOpen, setUndoOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const { data } = useQuery({ queryKey: ['backup'], queryFn: backupApi.status });
  const lastRestore = data?.lastRestore;

  const save = useSaveBackup();
  const pick = useMutation({
    meta: { showsOwnError: true },
    mutationFn: backupApi.pick,
    onSuccess: setPicked,
  });
  const error = save.error ?? pick.error;

  const start = () => { setDone(null); save.reset(); pick.reset(); };
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // so that the same file can be picked again
    if (file) pick.mutate(file);
  };
  // Every page shows other data now, so nothing loaded before may stay.
  const replaced = (message: string) => { setDone(message); void qc.resetQueries(); };

  return (
    <Card>
      <CardHeader><CardTitle>Back up and restore</CardTitle></CardHeader>
      <div className="space-y-4">
        <p className="text-sm text-slate-400">
          Save all your data to one file, for a new PC or a broken disk. Keep it somewhere other than this disk.
        </p>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Button onClick={() => { start(); save.mutate(); }} disabled={save.isPending}>
            <Download size={15} /> {save.isPending ? 'Preparing…' : 'Back up'}
          </Button>
          <input ref={fileInput} type="file" accept=".db" onChange={onFile} className="hidden" aria-label="Backup file" />
          <Button variant="secondary" onClick={() => { start(); fileInput.current?.click(); }} disabled={pick.isPending}>
            <Upload size={15} /> {pick.isPending ? 'Checking…' : 'Restore…'}
          </Button>
          {lastRestore && (
            <>
              <Button variant="secondary" onClick={() => { start(); setUndoOpen(true); }}><Undo2 size={15} /> Undo last restore…</Button>
              <span className="text-slate-400">Restored {fmtDatetime(lastRestore)}</span>
            </>
          )}
        </div>
        {error && <p role="alert" className="text-sm text-red-400">{errorMessage(error)}</p>}
        {done && <p role="status" className="text-sm text-emerald-400">{done}</p>}
        <p className="text-xs text-slate-500">
          Your org's auth token and the game's telemetry passphrase are left out, so enter them again on a new PC.
          The file isn't encrypted, so anyone who has it can read the rest.
        </p>
      </div>
      {picked && (
        <RestoreModal
          picked={picked}
          onClose={() => { setPicked(null); void backupApi.drop().catch(() => { /* replaced by the next one */ }); }}
          onRestored={() => { setPicked(null); replaced('Your backup is restored.'); }}
        />
      )}
      {undoOpen && lastRestore && (
        <UndoRestoreModal
          restoredAt={lastRestore}
          onClose={() => setUndoOpen(false)}
          onUndone={() => { setUndoOpen(false); replaced('Your data from before the restore is back.'); }}
        />
      )}
    </Card>
  );
}
