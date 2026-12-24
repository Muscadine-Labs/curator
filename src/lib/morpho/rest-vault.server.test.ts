import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearMorphoRestCache } from './rest-client';
import { loadRestVaultSnapshot } from './rest-vault.server';

const PARENT = '0x1111111111111111111111111111111111111111';
const CHILD = '0x2222222222222222222222222222222222222222';
const ADAPTER = '0x3333333333333333333333333333333333333333';
const USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';

describe('loadRestVaultSnapshot child vault', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearMorphoRestCache();
  });

  it('keeps the child vault liquidity, so Min leaves its illiquid part', async () => {
    const vault = (name: string) => ({
      name,
      symbol: name,
      asset: { address: USDC, symbol: 'USDC', decimals: 6, name: 'USD Coin' },
      performance_fee_wad: '0',
      management_fee_wad: '0',
      liquidity_adapter: null,
      liquidity_data: null,
    });
    const state = (total: string, withdrawable: string) => ({
      total_assets: total,
      total_supply: total,
      withdrawable_assets: withdrawable,
      idle_assets: '0',
      share_price_ray: '1',
    });
    vi.stubGlobal('fetch', async (input: string) => {
      const { pathname } = new URL(input);
      const data = pathname.endsWith('/price')
        ? { price_usd: 1 }
        : pathname.endsWith('/apy-averages')
          ? { apy: 0.05 }
          : pathname.endsWith('/allocations')
            ? {
                allocations: [
                  {
                    adapter_address: ADAPTER,
                    adapter_kind: 'morpho_vault_v2',
                    target: { vault_address: CHILD },
                    caps: [{ cap_type: 'adapter', cap_id: '0x1', absolute_cap: '9', allocated_assets: '100000000', real_assets: '100000000' }],
                  },
                ],
              }
            : pathname.endsWith('/state')
              ? pathname.includes(CHILD)
                ? state('100000000', '40000000')
                : state('100000000', '0')
              : pathname.endsWith(`:${CHILD}`)
                ? vault('Child')
                : pathname.endsWith(`:${PARENT}`)
                  ? vault('Parent')
                  : [];
      return Response.json({ data, cursor: null });
    });

    const snap = await loadRestVaultSnapshot(8453, PARENT);
    expect(snap.adapters[0]?.innerVault).toMatchObject({
      address: CHILD,
      name: 'Child',
      avgNetApy: 0.05,
      liquidity: '40000000',
    });
  });
});
