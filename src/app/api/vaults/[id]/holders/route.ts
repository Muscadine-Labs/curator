import { NextRequest, NextResponse } from 'next/server';
import { getAddress, isAddress } from 'viem';
import { getVaultByAddress } from '@/lib/config/vaults';
import { handleApiError, AppError } from '@/lib/utils/error-handler';
import { createRateLimitMiddleware, RATE_LIMIT_REQUESTS_PER_MINUTE, MINUTE_MS } from '@/lib/utils/rate-limit';
import { BASE_CHAIN_ID } from '@/lib/constants';
import { mergeApiCacheHeaders } from '@/lib/api/response-cache';
import { parseBoundedIntParam } from '@/lib/api/query-params';
import { isMorphoRestNotFound } from '@/lib/morpho/rest-client';
import { rawToNumber } from '@/lib/morpho/rest-data';
import { loadRestVaultSnapshot } from '@/lib/morpho/rest-vault.server';
import { loadVaultHolders } from '@/lib/morpho/vault-holders.server';
import { unauthorizedUnlessAdmin } from '@/lib/auth/require-admin';

export type VaultHolder = {
  address: string;
  shares: string | null;
  assets: string | null;
  /** At today's asset price. */
  assetsUsd: number | null;
};

export type VaultHoldersResponse = {
  vaultAddress: string;
  version: 'v2';
  asset: { symbol: string | null; decimals: number | null };
  totalHolders: number;
  holders: VaultHolder[];
};

/**
 * Every holder of a configured vault, largest first (Morpho REST `/positions`, read in full).
 * Zero / dead addresses are left out; `first` / `skip` slice the ranked list.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await unauthorizedUnlessAdmin(request);
  if (denied) return denied;
  const rateLimit = createRateLimitMiddleware(RATE_LIMIT_REQUESTS_PER_MINUTE, MINUTE_MS);
  const rateLimitResult = rateLimit(request);
  if (!rateLimitResult.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded. Please try again later.' },
      { status: 429, headers: rateLimitResult.headers }
    );
  }

  try {
    const rawAddress = (await params)?.id;
    if (!rawAddress || !isAddress(rawAddress)) {
      throw new AppError('Invalid vault address', 400, 'INVALID_ADDRESS');
    }
    const vaultAddress = getAddress(rawAddress);
    const vaultConfig = getVaultByAddress(vaultAddress);
    if (!vaultConfig || vaultConfig.morphoVersion !== 'v2') {
      throw new AppError('Vault not found', 404, 'VAULT_NOT_FOUND');
    }

    const url = new URL(request.url);
    const first = parseBoundedIntParam(url.searchParams.get('first'), 100, { min: 1, max: 1000 });
    const skip = parseBoundedIntParam(url.searchParams.get('skip'), 0, { min: 0, max: 20_000 });
    const chainId = vaultConfig.chainId ?? BASE_CHAIN_ID;

    let holders: Awaited<ReturnType<typeof loadVaultHolders>>;
    let snap: Awaited<ReturnType<typeof loadRestVaultSnapshot>>;
    try {
      [holders, snap] = await Promise.all([
        loadVaultHolders(chainId, vaultAddress),
        loadRestVaultSnapshot(chainId, vaultAddress),
      ]);
    } catch (error) {
      if (isMorphoRestNotFound(error)) throw new AppError('Vault not found in Morpho API', 404, 'VAULT_NOT_FOUND');
      throw error;
    }
    const decimals = snap.vault.asset.decimals;
    const ranked = [...holders].sort((a, b) => (b.assets > a.assets ? 1 : b.assets < a.assets ? -1 : 0));

    const response: VaultHoldersResponse = {
      vaultAddress,
      version: 'v2',
      asset: { symbol: snap.vault.asset.symbol ?? null, decimals },
      totalHolders: ranked.length,
      holders: ranked.slice(skip, skip + first).map((h) => ({
        address: h.address,
        shares: h.shares.toString(),
        assets: h.assets.toString(),
        assetsUsd: snap.priceUsd === null ? null : rawToNumber(h.assets, decimals) * snap.priceUsd,
      })),
    };
    return NextResponse.json(response, { headers: mergeApiCacheHeaders(rateLimitResult.headers, 30) });
  } catch (error) {
    const { error: apiError, statusCode } = handleApiError(error, 'Failed to fetch vault holders');
    return NextResponse.json(apiError, { status: statusCode });
  }
}
