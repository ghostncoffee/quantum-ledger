import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Plus } from 'lucide-react';
import { clanApi, crewApi } from '@/lib/api';
import { matchOrgMembers, type CrewRow } from '@/lib/crewMatch';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Table, Td, Tr } from '@/components/ui/Table';

/** Mount only while open: mounting is what fetches the list, and closing discards it. */
export function OrgMembersModal({ crew, gameId, onClose }: { crew: CrewRow[]; gameId?: number; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: members = [], isFetching, isError, refetch } = useQuery<any[]>({
    queryKey: ['clan-members'],
    queryFn: clanApi.members,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const onSuccess = () => qc.invalidateQueries({ queryKey: ['crew'] });
  const add = useMutation({
    mutationFn: (username: string) => crewApi.create({ name: username, gameHandle: username, gameId }),
    onSuccess,
  });
  const link = useMutation({
    mutationFn: ({ id, username }: { id: number; username: string }) => crewApi.update(id, { gameHandle: username }),
    onSuccess,
  });
  const busy = add.isPending || link.isPending;

  const rows = matchOrgMembers(members.map(m => String(m.username ?? '')), crew);

  return (
    <Modal open onClose={onClose} title="Org members">
      <p className="mb-3 text-xs text-slate-500">
        Fetched from your org server just now. Your own crew list is never sent to it.
      </p>
      {isFetching ? (
        <p className="py-4 text-center text-sm text-slate-500">Fetching…</p>
      ) : isError ? (
        <div className="space-y-3 py-4 text-center text-sm text-red-400">
          <p>Couldn't get the member list from the org server.</p>
          <Button size="sm" variant="secondary" onClick={() => refetch()}>Try again</Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="py-4 text-center text-sm text-slate-500">
          {members.length === 0 ? 'The org server has no approved members yet.' : 'Every org member is already in your crew list.'}
        </p>
      ) : (
        <div className="max-h-[60vh] overflow-y-auto">
          <Table>
            <tbody>
              {rows.map(({ username, suggestion }) => (
                <Tr key={username}>
                  <Td className="font-medium text-slate-300">
                    {username}
                    {suggestion && (
                      <div className="text-xs font-normal text-slate-500">
                        Same person as {suggestion.name}{suggestion.game_handle ? ` (${suggestion.game_handle})` : ''}?
                      </div>
                    )}
                  </Td>
                  <Td>
                    <div className="flex justify-end gap-2">
                      {suggestion && (
                        <Button
                          size="sm"
                          title={`Set ${suggestion.name}'s handle to ${username}`}
                          onClick={() => link.mutate({ id: suggestion.id, username })}
                          disabled={busy}
                        >
                          <Link2 size={12} /> Yes, link
                        </Button>
                      )}
                      <Button size="sm" variant={suggestion ? 'secondary' : 'primary'} onClick={() => add.mutate(username)} disabled={busy}>
                        <Plus size={12} /> Add
                      </Button>
                    </div>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      {(add.isError || link.isError) && <p className="mt-3 text-sm text-red-400">Couldn't save that. Try again.</p>}
    </Modal>
  );
}
