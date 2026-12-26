import { useQuery } from '@tanstack/react-query';
import { apiErrorMessage, apiFetch } from '@/lib/data/api-fetch';
import type { MidnightTimelocksResponse } from '@/lib/morpho/midnight-timelocks';

/** Delays and pending changes on a vault's Midnight adapters. `enabled` = the vault uses Midnight. */
export function useMidnightTimelocks(vaultAddress: string, enabled: boolean) {
  return useQuery({
    queryKey: ['midnight-timelocks', vaultAddress],
    queryFn: async (): Promise<MidnightTimelocksResponse> => {
      const res = await apiFetch(`/api/vaults/${vaultAddress}/midnight-timelocks`);
      if (!res.ok) throw new Error(await apiErrorMessage(res, 'Failed to load Midnight adapter timelocks'));
      return (await res.json()) as MidnightTimelocksResponse;
    },
    enabled,
    staleTime: 0,
  });
}
