'use client';

import { useVaultPage } from '@/components/morpho/VaultPageShell';
import { VaultV2Allocations } from '@/components/morpho/VaultV2Allocations';
import { AllocationHistoryChart } from '@/components/morpho/AllocationHistoryChart';
import { resolveAssetDecimals } from '@/lib/format/asset-decimals';

export default function VaultAllocationPage() {
  const { vault, governance, risk } = useVaultPage();

  return (
    <div className="space-y-6">
      <VaultV2Allocations
        vaultAddress={vault.address}
        chainId={vault.chainId}
        preloadedData={governance}
        preloadedRisk={risk}
        vaultLiquidity={vault.liquidityUnderlying}
        vaultTotalAssets={vault.totalAssetsUnderlying}
      />
      <AllocationHistoryChart
        vaultAddress={vault.address}
        assetDecimals={resolveAssetDecimals(vault.asset, vault.assetDecimals)}
        assetSymbol={vault.asset ?? ''}
        caps={governance?.caps}
      />
    </div>
  );
}
