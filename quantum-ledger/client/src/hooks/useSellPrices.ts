import { useQuery } from '@tanstack/react-query';
import { pricesApi } from '@/lib/api';
import type { SellPrices } from '@/lib/sellPrices';

/**
 * What players reported to UEX, asked for only while `wanted`. Nothing for a game with another
 * currency: UEX only knows Star Citizen.
 */
export function useSellPrices(currency: string, wanted: boolean): SellPrices | undefined {
  const enabled = wanted && /uec/i.test(currency);
  const { data } = useQuery({
    queryKey: ['sell-prices'],
    queryFn: pricesApi.sell,
    enabled,
    staleTime: 5 * 60 * 1000,
    refetchInterval: q => (q.state.data?.refreshing ? 2_000 : false),
  });
  return enabled ? data : undefined;
}
