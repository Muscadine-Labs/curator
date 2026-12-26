import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V2VaultRiskResponse } from '@/app/api/vaults/[id]/risk/route';

const VAULT = '0x1111111111111111111111111111111111111111';
const ADAPTER = '0x2222222222222222222222222222222222222222';
let realAssets: bigint | null = null;

vi.mock('@/lib/onchain/client', () => ({
  publicClient: {
    multicall: async ({ contracts }: { contracts: Array<{ functionName: string }> }) =>
      contracts.map(({ functionName }) => {
        if (functionName === 'realAssets') {
          return realAssets === null ? { status: 'failure' } : { status: 'success', result: realAssets };
        }
        // Booked at face value, above what the loans are worth today.
        return { status: 'success', result: 1_050_000_000n };
      }),
    readContract: async ({ functionName }: { functionName: string }) =>
      functionName === 'totalAssets' ? 2_000_000_000n : functionName === 'asset' ? ADAPTER : 1_000_000_000n,
  },
}));

const { overlayV2OnChainAllocations } = await import('./overlay-v2-onchain-caps');

const risk = () =>
  ({
    vaultAddress: VAULT,
    totalAdapterAssetsUsd: 0,
    idleAssets: '0',
    idleAssetsUsd: 0,
    adapters: [
      {
        adapterAddress: ADAPTER,
        adapterType: 'MidnightAdapter',
        adapterLabel: 'Midnight',
        allocationUsd: 0,
        allocationAssets: '990000000',
        markets: [],
        riskScore: 0,
        riskGrade: 'F',
      },
    ],
  }) as unknown as V2VaultRiskResponse;

describe('overlayV2OnChainAllocations: Midnight adapter', () => {
  beforeEach(() => {
    realAssets = 1_000_000_000n;
  });

  it('shows the live value, not the face value the caps count', async () => {
    const out = await overlayV2OnChainAllocations(VAULT, risk(), 2_000);
    expect(out.adapters[0]).toMatchObject({
      allocationAssets: '1000000000',
      bookedAllocationAssets: '1050000000',
      allocationUsd: 1_000,
    });
    expect(out.totalAdapterAssetsUsd).toBeCloseTo(1_000);
  });

  it("falls back to Morpho's indexed value when the live read fails", async () => {
    realAssets = null;
    const out = await overlayV2OnChainAllocations(VAULT, risk(), 2_000);
    expect(out.adapters[0]).toMatchObject({ allocationAssets: '990000000', liveAllocationAssets: null });
  });
});
