import { Link } from 'react-router-dom';
import { useTelemetry } from '@/hooks/useTelemetry';
import { cn, fmtCurrency } from '@/lib/utils';

/** Sidebar summary of the game connection. Hidden while telemetry is off. */
export function TelemetryIndicator() {
  const { state, inGame, balance, location, testVersion } = useTelemetry();
  if (state === 'off') return null;

  const problem = state === 'bad_passphrase' || state === 'error';
  const label = state === 'bad_passphrase' ? 'Passphrase refused'
    : state === 'error' ? 'Update needed'
    : state === 'waiting' ? 'Waiting for the game'
    : testVersion ? `${testVersion}, not tracked`
    : inGame ? 'In game' : 'Game connected';

  return (
    <Link to="/settings" className="block px-4 py-3 border-t border-[#1e2d4f] text-xs hover:bg-[#141c35]">
      <span className="flex items-center gap-2 text-slate-400">
        <span className={cn('h-1.5 w-1.5 rounded-full shrink-0', problem ? 'bg-red-400' : inGame ? 'bg-emerald-400' : 'bg-slate-600')} />
        {label}
      </span>
      {inGame && balance != null && <span className="block mt-1 text-slate-300">{fmtCurrency(balance)}</span>}
      {inGame && location && <span className="block text-slate-500 truncate">{location}</span>}
    </Link>
  );
}
