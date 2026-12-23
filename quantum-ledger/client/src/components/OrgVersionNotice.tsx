import { useQuery } from '@tanstack/react-query';
import { Notice } from '@/components/ui/Notice';
import { clanApi } from '@/lib/api';

/** Says whether the app or the org's server needs an update, and what doesn't work until then. Nothing if both are fine. */
export function OrgVersionNotice() {
  // The app's own server knows this from earlier answers, so asking often costs the org's server nothing.
  const { data } = useQuery({ queryKey: ['org-version'], queryFn: clanApi.versionNotice, refetchInterval: 30_000 });
  return data ? <Notice kind={data.blocked ? 'warning' : 'info'}>{data.text}</Notice> : null;
}
