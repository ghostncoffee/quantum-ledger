import { useQuery } from '@tanstack/react-query';
import { clanApi, type OrgSharing } from '@/lib/api';

/** What the org collects. Null while org sync is off, and undefined until that is known. */
export function useOrgSharing(): OrgSharing | null | undefined {
  const { data } = useQuery({
    queryKey: ['org-sharing'],
    queryFn: clanApi.sharing,
    refetchInterval: 60_000,
  });
  return data;
}
