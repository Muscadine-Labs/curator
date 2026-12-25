import { useQuery } from '@tanstack/react-query';
import { apiErrorMessage, apiFetch } from '@/lib/data/api-fetch';
import type { MidnightCapOptionsResponse } from '@/lib/morpho/midnight-caps';

/** Loan terms the vault could cap, with live caps. Read when the form opens. */
export function useMidnightCapOptions(vaultAddress: string, enabled: boolean) {
  return useQuery({
    queryKey: ['midnight-cap-options', vaultAddress],
    queryFn: async (): Promise<MidnightCapOptionsResponse> => {
      const res = await apiFetch(`/api/vaults/${vaultAddress}/midnight-cap-options`);
      if (!res.ok) throw new Error(await apiErrorMessage(res, 'Failed to load fixed-rate markets'));
      return (await res.json()) as MidnightCapOptionsResponse;
    },
    enabled,
    staleTime: 0,
  });
}
