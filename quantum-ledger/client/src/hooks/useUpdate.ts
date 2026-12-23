import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { updatesApi, type UpdateStatus } from '@/lib/api';

/** Whether a newer version of this app is out. The local server decides when to ask GitHub. */
export function useUpdate(): UpdateStatus | undefined {
  const { data } = useQuery({
    queryKey: ['updates'],
    queryFn: updatesApi.status,
    refetchInterval: query => (query.state.data?.state === 'downloading' ? 1000 : 60 * 60 * 1000),
  });
  return data;
}

/** Starts downloading the newer version. UpdateNotice then shows how it is going, on every page. */
export function useInstallUpdate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: updatesApi.install,
    onSettled: () => qc.invalidateQueries({ queryKey: ['updates'] }),
  });
}
