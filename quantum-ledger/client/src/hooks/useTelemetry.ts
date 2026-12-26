import { useQuery } from '@tanstack/react-query';
import { telemetryApi } from '@/lib/api';

export interface TelemetryStatus {
  state: 'off' | 'waiting' | 'connected' | 'bad_passphrase' | 'error';
  inGame: boolean;
  balance: number | null;
  location: string | null;
  /** Set while the game is a test version such as PTU, which isn't tracked. */
  testVersion: string | null;
}

const OFF: TelemetryStatus = { state: 'off', inGame: false, balance: null, location: null, testVersion: null };

/** Money that moved in the game and hasn't been recorded yet. */
export interface BalanceChange {
  id: number;
  /** Null when it moved outside a run. */
  run_id: number | null;
  run_title: string | null;
  currency: string;
  amount: number;
  location: string | null;
  occurred_at: string;
}

export function useBalanceChanges(): BalanceChange[] {
  const { state } = useTelemetry();
  const { data } = useQuery<BalanceChange[]>({
    queryKey: ['telemetry', 'changes'],
    queryFn: telemetryApi.changes,
    refetchInterval: state === 'off' ? false : 3_000,
  });
  return data ?? [];
}

/** A mining or salvage run that the player seems to be on, without a run in the app. */
export interface RunOffer {
  type: 'mining' | 'salvage';
  startedAt: string;
  location: string | null;
  /** The ship as the game names it. */
  ship: string | null;
  /** Null when that ship isn't under Vehicles. */
  vehicleId: number | null;
}

export function useRunOffer(): RunOffer | null {
  const { state } = useTelemetry();
  const { data } = useQuery<RunOffer | null>({
    queryKey: ['telemetry', 'run-offer'],
    queryFn: telemetryApi.runOffer,
    enabled: state !== 'off',
    refetchInterval: 3_000,
  });
  return state === 'off' ? null : data ?? null;
}

/** Live status of the connection to the game. Only polls while the player has it turned on. */
export function useTelemetry(): TelemetryStatus {
  const { data } = useQuery<TelemetryStatus>({
    queryKey: ['telemetry', 'status'],
    queryFn: telemetryApi.status,
    refetchInterval: q => (q.state.data && q.state.data.state !== 'off' ? 2_000 : false),
  });
  return data ?? OFF;
}
