import { useQuery } from '@tanstack/react-query';
import { missionsApi, type LogStatus } from '@/lib/api';

/** Which Game.log the app is reading, and which version of the game wrote it. */
export function useLogStatus(): LogStatus | undefined {
  const { data } = useQuery({
    queryKey: ['missions', 'log-status'],
    queryFn: missionsApi.logStatus,
    refetchInterval: 5_000,
  });
  return data;
}
