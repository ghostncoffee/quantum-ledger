import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, LogOut, Pencil, Plus, Star, Trash2, Users } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle } from '@/components/ui/Card';
import { Field } from '@/components/ui/Field';
import { MathInput } from '@/components/ui/MathInput';
import { Modal } from '@/components/ui/Modal';
import { SubmitButton } from '@/components/ui/SubmitButton';
import { Table, Td, Th, Tr } from '@/components/ui/Table';
import { crewApi, runsApi } from '@/lib/api';
import { formProblem } from '@/lib/formProblem';
import { fmtCurrency, fmtDatetime, profitColor } from '@/lib/utils';

interface RunCrewProps {
  /** The run as GET /runs/:id gives it, with what each crew member gets. */
  run: any;
  playerCrewMemberId: number | null;
}

/** Whether people can join and leave now. A reopened run keeps the end time it had. */
const isGoingOn = (run: any) => run.status === 'active' && !run.ended_at;

/** What someone gets, or got if they were paid. */
export const crewAmount = (c: any): number => (c.payout_settled ? c.actual_payout ?? 0 : c.calculated_payout);

/** When someone was aboard, or null when that is the whole run. */
function stayText(c: any): string | null {
  if (c.joined_at && c.left_at) return `Aboard ${fmtDatetime(c.joined_at)} – ${fmtDatetime(c.left_at)}`;
  if (c.joined_at) return `Joined ${fmtDatetime(c.joined_at)}`;
  if (c.left_at) return `Left ${fmtDatetime(c.left_at)}`;
  return null;
}

function shareText(c: any): string | null {
  if (c.payout_type !== 'percentage' || (!c.joined_at && !c.left_at)) return null;
  return c.full_share ? 'Full share' : `For ${Math.round(c.time_aboard * 100)}% of the run`;
}

function You() {
  return (
    <span className="inline-flex items-center gap-0.5 text-xs px-1 py-0.5 rounded bg-amber-500/20 text-amber-400">
      <Star size={9} className="fill-amber-400" /> you
    </span>
  );
}

/** The player first, then who is aboard, then who left. */
const inOrder = (crew: any[], playerCrewMemberId: number | null) => {
  const rank = (c: any) => (c.left_at ? 2 : 0) + (c.crew_member_id === playerCrewMemberId ? 0 : 1);
  return [...crew].sort((a, b) => rank(a) - rank(b));
};

function useRefreshCrew(runId: number) {
  const qc = useQueryClient();
  return () => {
    for (const queryKey of [['run', runId], ['run-crew', runId], ['runs'], ['crew-history']]) qc.invalidateQueries({ queryKey });
  };
}

/** Who is on the run, for its Overview. */
export function RunCrewCard({ run, playerCrewMemberId, onManage }: RunCrewProps & { onManage: () => void }) {
  const crew = inOrder(run.crew ?? [], playerCrewMemberId);
  const aboard = crew.filter(c => !c.left_at).length;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5"><Users size={13} /> Crew ({aboard})</CardTitle>
        <Button size="sm" variant="secondary" onClick={onManage}>{crew.length ? 'Add or remove crew' : 'Add crew'}</Button>
      </CardHeader>
      {crew.length === 0 ? (
        <p className="text-sm text-slate-500">Nobody else is on this run. You can add crew at any time.</p>
      ) : (
        <div className="space-y-1.5">
          {crew.map(c => (
            <div key={c.id} className={`flex items-center justify-between gap-3 rounded-lg bg-[#0f1629] px-3 py-2 ${c.left_at ? 'opacity-60' : ''}`}>
              <div className="flex flex-wrap items-center gap-x-2">
                <span className="text-sm font-medium text-slate-200">{c.member_name}</span>
                {c.crew_member_id === playerCrewMemberId && <You />}
                {c.role && <span className="text-xs text-slate-500">{c.role}</span>}
                {stayText(c) && <span className="text-xs text-slate-500">{stayText(c)}</span>}
              </div>
              <span className="shrink-0 text-xs text-amber-400">
                {c.payout_type === 'percentage' && `${c.payout_value}% · `}{fmtCurrency(crewAmount(c), run.currency)}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/** Adds, changes and removes the crew of a run, also while it is going on. */
export function RunCrewPanel({ run, playerCrewMemberId }: RunCrewProps) {
  const refresh = useRefreshCrew(run.id);
  const goingOn = isGoingOn(run);
  const currency = run.currency || 'UEC';
  const { data: allCrew = [], isSuccess: crewLoaded } = useQuery({ queryKey: ['crew'], queryFn: () => crewApi.list() });
  const empty = { crewMemberId: '', role: '', payoutType: 'percentage', payoutValue: '', joined: 'now' };
  const [form, setForm] = useState(empty);
  const [removing, setRemoving] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);

  const add = useMutation({
    mutationFn: (d: unknown) => runsApi.addCrew(run.id, d),
    onSuccess: () => { setForm(empty); refresh(); },
  });
  const settle = useMutation({
    mutationFn: (c: any) => runsApi.updateCrew(run.id, c.id, { payoutSettled: true, actualPayout: c.calculated_payout }),
    onSuccess: refresh,
  });

  const crew = inOrder(run.crew ?? [], playerCrewMemberId);
  const aboard = new Set(crew.filter(c => !c.left_at).map(c => c.crew_member_id));
  const available = (allCrew as any[]).filter(m => !aboard.has(m.id));
  const set = (field: keyof typeof empty, value: string) => setForm(f => ({ ...f, [field]: value }));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>Add crew member</CardTitle></CardHeader>
        {crewLoaded && available.length === 0 ? (
          <p className="text-sm text-slate-500">
            {(allCrew as any[]).length ? 'Everyone you know is already on this run. ' : 'You have no crew members yet. '}
            <Link to="/crew" className="text-blue-500 hover:text-blue-400">Add someone on the Crew page</Link> first.
          </p>
        ) : (
          <>
            <div className={`grid gap-2 ${goingOn ? 'grid-cols-5' : 'grid-cols-4'}`}>
              <select aria-label="Crew member" value={form.crewMemberId} onChange={e => set('crewMemberId', e.target.value)}>
                <option value="">Select member</option>
                {available.map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
              <input aria-label="Role" placeholder="Role (e.g. Pilot)" value={form.role} onChange={e => set('role', e.target.value)} />
              <select aria-label="Kind of payout" value={form.payoutType} onChange={e => set('payoutType', e.target.value)}>
                <option value="percentage">% of profit</option>
                <option value="fixed">Fixed amount</option>
              </select>
              <MathInput aria-label="Payout" placeholder={form.payoutType === 'percentage' ? '25 (%)' : '50000'} value={form.payoutValue} onChange={e => set('payoutValue', e.target.value)} />
              {goingOn && (
                <select aria-label="Aboard since" value={form.joined} onChange={e => set('joined', e.target.value)}>
                  <option value="now">Joins now</option>
                  <option value="start">Here since the start</option>
                </select>
              )}
            </div>
            <SubmitButton className="mt-2" size="sm" disabled={add.isPending} problem={form.crewMemberId ? formProblem({
              optional: { payout: form.payoutValue },
            }) : 'Choose a crew member.'} onSubmit={() => add.mutate({
              crewMemberId: Number(form.crewMemberId),
              role: form.role || undefined,
              payoutType: form.payoutType,
              payoutValue: Number(form.payoutValue) || 0,
              joinedAt: goingOn && form.joined === 'now' ? new Date().toISOString() : undefined,
            })}><Plus size={13} /> Add</SubmitButton>
          </>
        )}
      </Card>

      <p className="text-xs text-slate-500">
        Profit to share: <span className={profitColor(run.sharedProfit)}>{fmtCurrency(run.sharedProfit, currency)}</span>
        {run.contractIncome > 0 && (
          <> · without the {fmtCurrency(run.contractIncome, currency)} from contracts, because the game already pays each player their own part</>
        )}
      </p>
      <p className="text-xs text-slate-500">
        Someone who joins late or leaves early gets their percentage for the part of the run they were aboard. The pencil changes that.
      </p>

      {crew.length > 0 && (
        <Table>
          <thead><tr><Th>Member</Th><Th>Role</Th><Th>Payout</Th><Th>Calculated</Th><Th>Settled</Th><Th /></tr></thead>
          <tbody>
            {crew.map(c => {
              const isPlayer = c.crew_member_id === playerCrewMemberId;
              return (
                <Tr key={c.id} className={isPlayer ? 'bg-amber-900/10' : ''}>
                  <Td className="font-medium text-slate-200">
                    <span className="flex items-center gap-1.5">
                      <Link to={`/crew/${c.crew_member_id}`} className="hover:text-blue-300 transition-colors">{c.member_name}</Link>
                      {isPlayer && <You />}
                    </span>
                    {stayText(c) && <span className="block text-xs font-normal text-slate-500">{stayText(c)}</span>}
                  </Td>
                  <Td className="text-slate-500">{c.role || '—'}</Td>
                  <Td>
                    {c.payout_type === 'percentage' ? `${c.payout_value}% of profit` : fmtCurrency(c.payout_value, currency)}
                    {shareText(c) && <span className="block text-xs text-slate-500">{shareText(c)}</span>}
                  </Td>
                  <Td className={isPlayer ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>{fmtCurrency(c.calculated_payout, currency)}</Td>
                  <Td>
                    {c.payout_settled
                      ? <span className="text-emerald-400 text-xs">✓ {fmtCurrency(c.actual_payout, currency)}</span>
                      : <Button size="sm" variant="secondary" disabled={settle.isPending} onClick={() => settle.mutate(c)}>
                          <CheckCircle size={12} /> Mark paid
                        </Button>}
                  </Td>
                  <Td>
                    <span className="flex justify-end gap-1.5">
                      <Button size="sm" variant="secondary" aria-label={`Change ${c.member_name}`} title="Change" onClick={() => setEditing(c)}><Pencil size={12} /></Button>
                      <Button size="sm" variant="danger" aria-label={`Remove ${c.member_name}`} onClick={() => setRemoving(c)}><Trash2 size={12} /> Remove</Button>
                    </span>
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      )}

      {removing && <RemoveCrewModal run={run} member={removing} onClose={() => setRemoving(null)} />}
      {editing && <EditCrewModal run={run} member={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function RemoveCrewModal({ run, member: c, onClose }: { run: any; member: any; onClose: () => void }) {
  const refresh = useRefreshCrew(run.id);
  const onSuccess = () => { refresh(); onClose(); };
  const leave = useMutation({
    mutationFn: () => runsApi.updateCrew(run.id, c.id, { leftAt: new Date().toISOString() }),
    onSuccess,
  });
  const remove = useMutation({ mutationFn: () => runsApi.removeCrew(run.id, c.id), onSuccess });
  const busy = leave.isPending || remove.isPending;
  const canLeave = isGoingOn(run) && !c.left_at;

  return (
    <Modal open onClose={onClose} title={`Remove ${c.member_name}?`}>
      <div className="space-y-3 text-sm text-slate-300">
        {canLeave && (
          <div className="rounded-xl border border-[#1e2d4f] p-3 space-y-2">
            <p>
              <strong className="text-slate-100">They are leaving now.</strong>{' '}
              {c.payout_settled ? 'They stay in the list, and what you paid them stays as it is.'
                : c.payout_type === 'percentage' && !c.full_share ? 'They keep their percentage for the time they were aboard.'
                : 'They keep their share.'}
            </p>
            <Button size="sm" disabled={busy} onClick={() => leave.mutate()}><LogOut size={12} /> Left the run</Button>
          </div>
        )}
        <div className="rounded-xl border border-[#1e2d4f] p-3 space-y-2">
          <p>
            <strong className="text-slate-100">They shouldn't be on this run.</strong> They get nothing from it.
            {!!c.payout_settled && ` The ${fmtCurrency(c.actual_payout, run.currency)} you marked as paid also goes out of your totals.`}
          </p>
          <Button size="sm" variant="danger" disabled={busy} onClick={() => remove.mutate()}><Trash2 size={12} /> Take off the run</Button>
        </div>
        <div className="flex justify-end"><Button variant="secondary" onClick={onClose}>Cancel</Button></div>
      </div>
    </Modal>
  );
}

/** A stored time as a datetime-local field has it, on the player's own clock. */
function toField(time: string | null): string {
  if (!time) return '';
  const d = new Date(time);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function EditCrewModal({ run, member: c, onClose }: { run: any; member: any; onClose: () => void }) {
  const refresh = useRefreshCrew(run.id);
  const [form, setForm] = useState({
    role: c.role ?? '', payoutType: c.payout_type, payoutValue: String(c.payout_value),
    joined: toField(c.joined_at), left: toField(c.left_at), fullShare: !!c.full_share,
  });
  const set = (field: keyof typeof form, value: string | boolean) => setForm(f => ({ ...f, [field]: value }));
  // The field has no seconds, so a time that wasn't changed is not sent.
  const changed = (field: string, stored: string | null) =>
    field === toField(stored) ? undefined : field ? new Date(field).toISOString() : null;

  const save = useMutation({
    mutationFn: () => runsApi.updateCrew(run.id, c.id, {
      role: form.role,
      joinedAt: changed(form.joined, c.joined_at),
      leftAt: changed(form.left, c.left_at),
      ...(!c.payout_settled && {
        payoutType: form.payoutType, payoutValue: Number(form.payoutValue) || 0, fullShare: form.fullShare,
      }),
    }),
    onSuccess: () => { refresh(); onClose(); },
  });

  return (
    <Modal open onClose={onClose} title={`Change ${c.member_name}`}>
      <div className="space-y-4">
        <Field label="Role"><input value={form.role} onChange={e => set('role', e.target.value)} placeholder="e.g. Pilot" /></Field>
        {c.payout_settled ? (
          <p className="text-sm text-slate-400">You marked {fmtCurrency(c.actual_payout, run.currency)} as paid, so their share can't change any more.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Payout">
              <select value={form.payoutType} onChange={e => set('payoutType', e.target.value)}>
                <option value="percentage">% of profit</option>
                <option value="fixed">Fixed amount</option>
              </select>
            </Field>
            <Field label={form.payoutType === 'percentage' ? 'Percentage' : 'Amount'}>
              <MathInput value={form.payoutValue} onChange={e => set('payoutValue', e.target.value)} />
            </Field>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Joined" hint="Empty: from the start">
            <input type="datetime-local" value={form.joined} onChange={e => set('joined', e.target.value)} />
          </Field>
          <Field label="Left" hint={run.ended_at ? 'Empty: until the end' : 'Empty: still aboard'}>
            <input type="datetime-local" value={form.left} onChange={e => set('left', e.target.value)} />
          </Field>
        </div>
        {!c.payout_settled && form.payoutType === 'percentage' && (
          <label className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
            <input type="checkbox" checked={form.fullShare} onChange={e => set('fullShare', e.target.checked)} className="w-auto accent-blue-500" />
            Full percentage, however long they were aboard
          </label>
        )}
        <div className="flex items-start justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <SubmitButton size="md" disabled={save.isPending} problem={formProblem({ optional: { payout: form.payoutValue } })} onSubmit={() => save.mutate()}>Save</SubmitButton>
        </div>
      </div>
    </Modal>
  );
}
