import { useQuery } from '@tanstack/react-query';
import { telemetryApi } from '@/lib/api';

export interface TelemetryStatus {
  state: 'off' | 'waiting' | 'connected' | 'bad_passphrase' | 'error';
  inGame: boolean;
  balance: number | null;
  location: string | null;
}

const OFF: TelemetryStatus = { state: 'off', inGame: false, balance: null, location: null };

/** Live status of the connection to the game. Only polls while the player has it turned on. */
export function useTelemetry(): TelemetryStatus {
  const { data } = useQuery<TelemetryStatus>({
    queryKey: ['telemetry', 'status'],
    queryFn: telemetryApi.status,
    refetchInterval: q => (q.state.data && q.state.data.state !== 'off' ? 2_000 : false),
  });
  return data ?? OFF;
}
