import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { missionsApi } from '@/lib/api';
import { fmtCurrency } from '@/lib/utils';

/** A mission's payout, and whether it is in the totals. */
export function MissionPayout({ mission, onChange }: { mission: any; onChange: () => void }) {
  const toggle = useMutation({
    mutationFn: () => (mission.counted ? missionsApi.removeIncome(mission.id) : missionsApi.addIncome(mission.id)),
    onSettled: onChange,
  });
  if (mission.payout == null) return <span className="text-slate-500">{mission.status === 'complete' ? 'Unknown' : '—'}</span>;
  const logged = mission.also_logged;
  return (
    <div>
      <span className="text-emerald-400">{fmtCurrency(mission.payout)}</span>
      {mission.payout_source === 'balance' && <span className="text-xs text-slate-500"> from your balance</span>}
      <div className="text-xs text-slate-500">
        {mission.counted ? 'In your income' : 'Not in your income'}
        {' · '}
        <button type="button" className="text-blue-400 hover:text-blue-300 disabled:opacity-50" disabled={toggle.isPending} onClick={() => toggle.mutate()}>
          {mission.counted ? 'Remove' : 'Add'}
        </button>
      </div>
      {logged && (
        <div className="text-xs text-amber-400">
          May already be logged in{' '}
          <Link className="underline" to={logged.run_id ? `/runs/${logged.run_id}` : '/accounting'}>{logged.where}</Link>
        </div>
      )}
    </div>
  );
}
