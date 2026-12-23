import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useSaveBackup } from '@/components/BackupSettings';
import { LeaveOrgModal } from '@/components/LeaveOrgModal';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { localDataApi, settingsApi, type LocalData } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { plural } from '@/lib/utils';

interface DeleteDataModalProps {
  data: Extract<LocalData, { canDelete: true }>;
  onClose: () => void;
}

export function DeleteDataModal({ data: { folder, contents }, onClose }: DeleteDataModalProps) {
  const [reopen, setReopen] = useState(true);
  const [sure, setSure] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { data: settings } = useQuery({ queryKey: ['settings'], queryFn: settingsApi.get });
  const inOrg = settings?.clanAuthTokenSet === 'true';
  const backup = useSaveBackup();
  const remove = useMutation({
    meta: { showsOwnError: true },
    mutationFn: () => localDataApi.delete(reopen),
  });
  // Once it has worked, the app is about to close.
  const busy = remove.isPending || remove.isSuccess;
  const close = () => { if (!busy) onClose(); };

  const afterwards = (value: boolean, label: string, detail: string) => (
    <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-200">
      <input type="radio" name="afterwards" className="mt-1 h-3.5 w-3.5 cursor-pointer" checked={reopen === value} onChange={() => setReopen(value)} />
      <span>{label}<span className="block text-xs text-slate-500">{detail}</span></span>
    </label>
  );

  return (
    <>
      <Modal open onClose={close} title="Delete all local data?" className="max-h-[92vh] overflow-y-auto">
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); remove.mutate(); }}>
          <div className="text-sm text-slate-300">
            <p>This deletes from this computer:</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5">
              <li>
                {plural(contents.runs, 'run')}, {plural(contents.ledgerEntries, 'accounting entry', 'accounting entries')},{' '}
                {plural(contents.ships, 'ship')}, {plural(contents.blueprints, 'blueprint')}, and your crew, inventory and everything else you entered
              </li>
              <li>The copies the app made by itself before updates and restores</li>
              <li>All settings, with your org's auth token and the telemetry passphrase</li>
              <li>Downloaded lists and updates, and anything waiting to be sent to your org</li>
            </ul>
          </div>
          <div className="space-y-2 rounded-lg bg-[#141c35] px-3 py-2.5 text-xs text-slate-400">
            <p><strong className="text-slate-300">What stays:</strong> Star Citizen's own files, and backups you saved in another folder.</p>
            {inOrg ? (
              <div className="flex items-center justify-between gap-3">
                <p>
                  <strong className="text-slate-300">On your org's server:</strong> what was already sent there stays.
                  To delete that too, leave the org first. Afterwards the app no longer has your token, so only an officer can.
                </p>
                <Button type="button" size="sm" variant="secondary" className="shrink-0" onClick={() => setLeaving(true)} disabled={busy}>Leave org…</Button>
              </div>
            ) : (
              <p><strong className="text-slate-300">On an org's server:</strong> anything still there stays. An officer of that org can delete it.</p>
            )}
            <p>
              <strong className="text-slate-300">Folder:</strong> <span className="break-all">{folder}</span>.
              Everything in it goes, also a backup you saved there.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Button type="button" variant="secondary" onClick={() => backup.mutate()} disabled={backup.isPending || busy}>
              <Download size={15} /> {backup.isPending ? 'Preparing…' : 'Back up first'}
            </Button>
            {backup.isError
              ? <span role="alert" className="text-red-400">{errorMessage(backup.error)}</span>
              : <span className="text-slate-400">{backup.isSuccess ? 'Check that the file is where you saved it.' : 'You can restore it later.'}</span>}
          </div>
          <fieldset className="space-y-2.5" disabled={busy}>
            <legend className="mb-2 text-sm text-slate-300">Afterwards</legend>
            {afterwards(true, 'Open the app again, empty', 'It finds the blueprints in your game logs again.')}
            {afterwards(false, 'Close the app', 'Choose this if you are going to remove it.')}
          </fieldset>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-amber-400">
            <input type="checkbox" className="h-3.5 w-3.5 cursor-pointer" checked={sure} disabled={busy} onChange={e => setSure(e.target.checked)} />
            I understand that this can't be undone
          </label>
          {remove.isError && <p role="alert" className="text-sm text-red-400">{errorMessage(remove.error)}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" variant="danger" disabled={!sure || busy}>{busy ? 'Closing the app…' : 'Delete everything'}</Button>
          </div>
        </form>
      </Modal>
      {leaving && <LeaveOrgModal onClose={() => setLeaving(false)} />}
    </>
  );
}
