import { useQuery } from '@tanstack/react-query';
import type { VaultAllocationHistoryResponse } from '@/app/api/vaults/[id]/allocation-history/route';
import type { AllocationHistoryLookback } from '@/lib/morpho/vault-v2-caps-history';
import { apiErrorMessage, apiFetch } from '@/lib/data/api-fetch';
import { INDEXED_VAULT_QUERY_OPTIONS } from '@/lib/data/query-config';

export function useVaultAllocationHistory(
  vaultAddress: string | null | undefined,
  lookback: AllocationHistoryLookback,
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: ['vault-allocation-history', vaultAddress, lookback],
    queryFn: async (): Promise<VaultAllocationHistoryResponse> => {
      if (!vaultAddress) throw new Error('Vault address is required');
      const res = await apiFetch(
        `/api/vaults/${vaultAddress}/allocation-history?lookback=${lookback}`
      );
      if (!res.ok) {
        throw new Error(await apiErrorMessage(res, 'Failed to fetch allocation history'));
      }
      return (await res.json()) as VaultAllocationHistoryResponse;
    },
    enabled: Boolean(vaultAddress) && (options?.enabled ?? true),
    ...INDEXED_VAULT_QUERY_OPTIONS,
  });
}
