import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Modal } from '@/components/ui/Modal';
import { wipeApi, type WipeChoice } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { fmtDatetime, plural } from '@/lib/utils';

/** The value a datetime-local field needs for this moment, in the player's own time. */
function localMinute(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

interface WipeModalProps {
  gameId: number;
  /** When the wipe was, if that is already known. */
  wipedAt?: string;
  /** What starts ticked. Everything, unless it is known that the wipe took less. */
  initial?: WipeChoice;
  onClose: () => void;
}

/** Mount only while open, so that it starts from the current time. */
export function WipeModal({ gameId, wipedAt: known, initial, onClose }: WipeModalProps) {
  const qc = useQueryClient();
  // The field only holds minutes. Left alone, it means the exact time it was filled in with, or now.
  const [filled, setFilled] = useState(() => ({ time: localMinute(known ? new Date(known) : new Date()), exact: known }));
  const [time, setTime] = useState(filled.time);
  const [choice, setChoice] = useState<WipeChoice>(initial ?? { blueprints: true, items: true, ships: true });

  const wipedAt = time === filled.time ? filled.exact : time ? new Date(time).toISOString() : undefined;
  const { data } = useQuery({
    queryKey: ['wipe', gameId, wipedAt ?? 'now'],
    queryFn: () => wipeApi.preview(gameId, wipedAt),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const counts = data?.counts;

  const { data: versions = [] } = useQuery({ queryKey: ['wipe', 'versions'], queryFn: wipeApi.versions });
  const version = versions.find(v => v.since === wipedAt)?.since ?? '';
  const pickVersion = (since: string) => {
    const next = { time: localMinute(since ? new Date(since) : new Date()), exact: since || undefined };
    setFilled(next);
    setTime(next.time);
  };

  const clear = useMutation({
    meta: { showsOwnError: true },
    mutationFn: () => wipeApi.wipe({ gameId, wipedAt, ...choice }),
    onSuccess: () => { qc.invalidateQueries(); onClose(); },
  });

  const row = (key: keyof WipeChoice, label: string, detail: string) => (
    <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-200">
      <input
        type="checkbox"
        className="mt-1 h-3.5 w-3.5 cursor-pointer"
        checked={choice[key]}
        onChange={e => setChoice(c => ({ ...c, [key]: e.target.checked }))}
      />
      <span>{label}<span className="block text-xs text-slate-500">{detail}</span></span>
    </label>
  );

  const picked = choice.blueprints || choice.items || choice.ships;
  return (
    <Modal open onClose={onClose} title="Clear data after a game wipe">
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); clear.mutate(); }}>
        {versions.length > 0 && (
          <Field label="Which game version brought the wipe?" hint="From your game logs. Blueprints from older versions won't come back.">
            <select value={version} onChange={e => pickVersion(e.target.value)}>
              <option value="">I'll enter a date</option>
              {versions.map(v => <option key={v.version} value={v.since}>{v.version}, first started {fmtDatetime(v.since)}</option>)}
            </select>
          </Field>
        )}
        <Field label="When was the wipe?" hint="What you got after this stays.">
          <input type="datetime-local" required max={localMinute(new Date())} value={time} onChange={e => setTime(e.target.value)} />
        </Field>
        <fieldset className="space-y-2.5">
          <legend className="mb-2 text-sm text-slate-300">What was wiped? <span className="text-slate-500">Untick what you kept.</span></legend>
          {row('blueprints', counts ? plural(counts.blueprints, 'blueprint') : 'Blueprints', "Reading older game logs won't bring them back.")}
          {row('items', counts ? plural(counts.items, 'inventory item') : 'Inventory items', 'With their stock history. Raw ore checked in at a station is no longer listed there.')}
          {row('ships', counts ? plural(counts.ships, 'in-game ship') : 'In-game ships', 'Runs still show which ship you flew.')}
        </fieldset>
        <div className="space-y-2 rounded-lg bg-[#141c35] px-3 py-2.5 text-xs text-slate-400">
          <p><strong className="text-slate-300">What stays:</strong> what you untick, pledged ships, runs, missions, crew, accounting and all your totals.</p>
          {!!counts?.shipsNotSet && (
            <p>
              <strong className="text-amber-400">{plural(counts.shipsNotSet, 'ship')} marked Not set</strong>{' '}
              {counts.shipsNotSet === 1 ? 'stays' : 'stay'} too. If any were bought in game, mark them In-game on Vehicles first.
            </p>
          )}
          <p>You can undo this in Settings.</p>
        </div>
        {clear.isError && <p role="alert" className="text-sm text-red-400">{errorMessage(clear.error)}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="danger" disabled={!picked || clear.isPending}>{clear.isPending ? 'Clearing…' : 'Clear'}</Button>
        </div>
      </form>
    </Modal>
  );
}
