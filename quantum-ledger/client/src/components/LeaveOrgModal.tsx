import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Notice } from '@/components/ui/Notice';
import { clanApi } from '@/lib/api';
import { errorMessage } from '@/lib/errors';

interface LeaveOrgModalProps {
  onClose: () => void;
  /** Called once the app is disconnected, while the result is still shown. */
  onLeft?: () => void;
}

/**
 * Deletes the member's data on the org server and disconnects. If the server can't do that, it says
 * why and offers to only disconnect. Mount only while open, and only while a token is saved.
 */
export function LeaveOrgModal({ onClose, onLeft }: LeaveOrgModalProps) {
  const qc = useQueryClient();
  const { data, error } = useQuery({
    queryKey: ['org-membership'],
    queryFn: clanApi.membership,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

  const done = () => {
    // Everything but this dialog's own question, which has no answer any more.
    qc.invalidateQueries({ predicate: q => q.queryKey[0] !== 'org-membership' });
    onLeft?.();
  };
  const leave = useMutation({ meta: { showsOwnError: true }, mutationFn: clanApi.leave, onSuccess: done });
  const disconnect = useMutation({ meta: { showsOwnError: true }, mutationFn: clanApi.disconnect, onSuccess: done });

  const busy = leave.isPending || disconnect.isPending;
  const close = () => { if (!busy) onClose(); };
  const orgName = data?.canLeave ? data.orgName : 'your org';
  const refused = leave.error ? errorMessage(leave.error) : error ? errorMessage(error) : data && !data.canLeave ? data.error : null;

  if (leave.isSuccess || disconnect.isSuccess) {
    return (
      <Modal open onClose={onClose} title={leave.isSuccess ? `You left ${orgName}` : 'Disconnected'}>
        <div className="space-y-4">
          {leave.isSuccess ? (
            <Notice kind="success">
              The server confirmed that it deleted your data. The app is disconnected and forgot the server's address and your token.
            </Notice>
          ) : (
            <Notice kind="warning">
              The app is disconnected and sends nothing more. <strong>Your data is still on your org's server.</strong> Ask an
              officer to delete it. They can do that in the server's dashboard, with <strong>Delete data</strong> next to your name.
            </Notice>
          )}
          <div className="flex justify-end"><Button type="button" onClick={onClose}>Close</Button></div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal open onClose={close} title={`Leave ${orgName}?`}>
      <div className="space-y-4 text-sm text-slate-300">
        {!data && !error && <p className="text-slate-500">Asking your org's server…</p>}

        {data?.canLeave && !leave.error && (
          <>
            <p>
              This deletes everything the server stores about <strong className="text-slate-100">{data.username}</strong>: sessions,
              activity, all-time totals, ships, blueprints, operation sign-ups, Discord link and token. It can't be undone.
            </p>
            <div className="space-y-2 rounded-lg bg-[#141c35] px-3 py-2.5 text-xs text-slate-400">
              <p><strong className="text-slate-300">What stays:</strong> all your data in this app. Messages already posted in Discord and backups your org made itself stay too.</p>
              <p><strong className="text-slate-300">Joining again:</strong> connect the same way as before. An officer has to let you in, and you get a new token.</p>
            </div>
          </>
        )}

        {refused && (
          <>
            <Notice kind="error">{refused}</Notice>
            <p>
              You can also <strong className="text-slate-100">only disconnect</strong>. The app then sends nothing more and forgets the
              server's address and your token, but your data stays on the server until an officer deletes it. Ships sent
              under a random code go within a month.
            </p>
          </>
        )}
        {disconnect.error && <Notice kind="error">{errorMessage(disconnect.error)}</Notice>}

        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
          {refused && (
            <Button type="button" variant={data?.canLeave ? 'secondary' : 'danger'} disabled={busy} onClick={() => disconnect.mutate()}>
              {disconnect.isPending ? 'Disconnecting…' : 'Only disconnect'}
            </Button>
          )}
          {data?.canLeave && (
            <Button type="button" variant="danger" disabled={busy} onClick={() => leave.mutate()}>
              {leave.isPending ? 'Deleting…' : leave.error ? 'Try again' : 'Delete my data and leave'}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
