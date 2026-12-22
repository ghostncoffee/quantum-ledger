import { useQuery } from '@tanstack/react-query';
import { updatesApi, type UpdateStatus } from '@/lib/api';

/** Whether a newer version of this app is out. The local server decides when to ask GitHub. */
export function useUpdate(): UpdateStatus | undefined {
  const { data } = useQuery({
    queryKey: ['updates'],
    queryFn: updatesApi.status,
    refetchInterval: 60 * 60 * 1000,
  });
  return data;
}
