import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Table, Td, Th, Tr } from '@/components/ui/Table';
import { backupApi, type BackupContents, type PickedBackup } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { fmt, fmtDatetime } from '@/lib/utils';

const ROWS: { key: Exclude<keyof BackupContents, 'madeAt'>; label: string }[] = [
  { key: 'runs', label: 'Runs' },
  { key: 'ledgerEntries', label: 'Accounting entries' },
  { key: 'ships', label: 'Ships' },
  { key: 'blueprints', label: 'Blueprints' },
];

interface RestoreModalProps {
  picked: PickedBackup;
  onClose: () => void;
  onRestored: () => void;
}

export function RestoreModal({ picked: { id, backup, current }, onClose, onRestored }: RestoreModalProps) {
  const restore = useMutation({
    meta: { showsOwnError: true },
    mutationFn: () => backupApi.restore(id),
    onSuccess: onRestored,
  });
  const close = () => { if (!restore.isPending) onClose(); };

  return (
    <Modal open onClose={close} title="Replace your data with this backup?">
      <div className="space-y-4">
        <p className="text-sm text-slate-300">
          {backup.madeAt ? <>This backup is from <strong>{fmtDatetime(backup.madeAt)}</strong>. </> : 'This is a copy the app made by itself. '}
          Everything in the app now is replaced, not added to.
        </p>
        <Table>
          <thead><tr><Th /><Th>In the app now</Th><Th>In the backup</Th></tr></thead>
          <tbody>
            {ROWS.map(({ key, label }) => (
              <Tr key={key}><Td>{label}</Td><Td>{fmt(current[key])}</Td><Td className="font-medium text-slate-100">{fmt(backup[key])}</Td></Tr>
            ))}
          </tbody>
        </Table>
        <div className="space-y-2 rounded-lg bg-[#141c35] px-3 py-2.5 text-xs text-slate-400">
          <p><strong className="text-slate-300">What stays:</strong> the org sync, telemetry and game log settings you have on this PC.</p>
          <p>Your current data is saved first, so you can undo this in Settings.</p>
        </div>
        {restore.isError && <p role="alert" className="text-sm text-red-400">{errorMessage(restore.error)}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={restore.isPending}>Cancel</Button>
          <Button variant="danger" onClick={() => restore.mutate()} disabled={restore.isPending}>
            {restore.isPending ? 'Restoring…' : 'Replace my data'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

interface UndoRestoreModalProps {
  restoredAt: string;
  onClose: () => void;
  onUndone: () => void;
}

export function UndoRestoreModal({ restoredAt, onClose, onUndone }: UndoRestoreModalProps) {
  const undo = useMutation({
    meta: { showsOwnError: true },
    mutationFn: backupApi.undo,
    onSuccess: onUndone,
  });
  const close = () => { if (!undo.isPending) onClose(); };

  return (
    <Modal open onClose={close} title="Undo the last restore?">
      <div className="space-y-4">
        <p className="text-sm text-slate-300">
          This brings back your data from just before the restore on <strong>{fmtDatetime(restoredAt)}</strong>.
        </p>
        <p className="text-sm text-amber-400">
          Everything you entered since then is lost. To keep a copy, cancel and click Back up first.
        </p>
        {undo.isError && <p role="alert" className="text-sm text-red-400">{errorMessage(undo.error)}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={undo.isPending}>Cancel</Button>
          <Button variant="danger" onClick={() => undo.mutate()} disabled={undo.isPending}>{undo.isPending ? 'Undoing…' : 'Undo restore'}</Button>
        </div>
      </div>
    </Modal>
  );
}
