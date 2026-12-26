import { getAddress, keccak256, type Address, type Hex } from 'viem';
import { API_CACHE_MAX_AGE_MS } from '@/lib/api/response-cache';
import { withServerResponseCache } from '@/lib/api/server-response-cache';
import { BASE_CHAIN_ID } from '@/lib/constants';
import { prefetchAssets, resolveTokenMeta } from '@/lib/morpho/known-tokens';
import { groupMidnightLoanTerms, type LiveCap, type MidnightCapOptionsResponse } from '@/lib/morpho/midnight-caps';
import { fetchMidnightMarketRows } from '@/lib/morpho/midnight-markets';
import { encodeCollateralCapIdData } from '@/lib/morpho/v2-id-data';
import { vaultV2Abi } from '@/lib/onchain/abis';
import { publicClient } from '@/lib/onchain/client';
import { AppError } from '@/lib/utils/error-handler';

/** Midnight on Base (same contract as every Muscadine Midnight adapter's `midnight()`). */
const MIDNIGHT_BASE: Address = '0xAdedD8ab6dE832766Fedf0FaC4992E5C4D3EA18A';

async function readLiveCaps(vault: Address, ids: readonly Hex[]): Promise<Array<LiveCap | null>> {
  const results = await publicClient.multicall({
    allowFailure: true,
    contracts: ids.flatMap((id) =>
      (['absoluteCap', 'relativeCap', 'allocation'] as const).map((functionName) => ({
        address: vault,
        abi: vaultV2Abi,
        functionName,
        args: [id] as const,
      }))
    ),
  });
  return ids.map((_, i) => {
    const [absolute, relative, allocation] = results.slice(i * 3, i * 3 + 3);
    return absolute?.status === 'success' && relative?.status === 'success' && allocation?.status === 'success'
      ? {
          absoluteCap: absolute.result.toString(),
          relativeCap: relative.result.toString(),
          allocation: allocation.result.toString(),
        }
      : null;
  });
}

/** Loan terms a vault could lend on, with its live caps on each and on their collateral tokens. */
export async function loadMidnightCapOptions(vaultAddress: string): Promise<MidnightCapOptionsResponse> {
  const vault = getAddress(vaultAddress);
  const [loanToken, { rows, truncated }] = await Promise.all([
    publicClient.readContract({ address: vault, abi: vaultV2Abi, functionName: 'asset' }),
    withServerResponseCache(`midnight-market-rows:${BASE_CHAIN_ID}`, API_CACHE_MAX_AGE_MS, () =>
      fetchMidnightMarketRows(BASE_CHAIN_ID)
    ),
  ]);
  const { terms, skipped } = groupMidnightLoanTerms(rows, {
    chainId: BASE_CHAIN_ID,
    midnight: MIDNIGHT_BASE,
    loanToken,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
  if (terms.length === 0 && skipped > 0) {
    throw new AppError('Morpho’s fixed-rate markets could not be verified', 502, 'MIDNIGHT_TERMS_UNVERIFIED');
  }

  const tokens = [...new Set(terms.flatMap((t) => t.collaterals.map((c) => c.token.toLowerCase())))];
  const tokenIds = tokens.map((token) => keccak256(encodeCollateralCapIdData(token)));
  const [live] = await Promise.all([
    readLiveCaps(vault, [...terms.map((t) => t.capId), ...tokenIds]),
    prefetchAssets(tokens, BASE_CHAIN_ID),
  ]);
  const symbols = new Map(
    await Promise.all(
      tokens.map(async (token) => [token, (await resolveTokenMeta(token, BASE_CHAIN_ID)).symbol] as const)
    )
  );

  const warnings = [
    truncated ? 'Morpho lists more fixed-rate markets than were read; smaller ones may be missing.' : null,
    skipped > 0 ? `${skipped} markets were left out because their terms could not be verified.` : null,
  ].filter(Boolean);
  return {
    vaultAddress: vault,
    options: terms.map((t, i) => ({
      ...t,
      collaterals: t.collaterals.map((c) => ({ ...c, symbol: symbols.get(c.token.toLowerCase()) ?? null })),
      cap: live[i] ?? null,
    })),
    collateralCaps: Object.fromEntries(tokens.map((token, i) => [token, live[terms.length + i] ?? null])),
    warning: warnings.length > 0 ? warnings.join(' ') : null,
  };
}
