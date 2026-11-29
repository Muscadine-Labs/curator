import { NextRequest, NextResponse } from 'next/server';
import { getAddress, isAddress } from 'viem';
import { morphoRestGet, morphoSelector, isMorphoRestNotFound } from '@/lib/morpho/rest-client';
import {
  buildAllocationHistory,
  isAllocationHistoryLookback,
  type AllocationHistory,
  type AllocationHistoryLookback,
  type RestCapHistoryRow,
} from '@/lib/morpho/vault-v2-caps-history';
import { getVaultByAddress } from '@/lib/config/vaults';
import { handleApiError, AppError } from '@/lib/utils/error-handler';
import { mergeApiCacheHeaders } from '@/lib/api/response-cache';
import {
  createRateLimitMiddleware,
  RATE_LIMIT_REQUESTS_PER_MINUTE,
  MINUTE_MS,
} from '@/lib/utils/rate-limit';
import { unauthorizedUnlessAdmin } from '@/lib/auth/require-admin';

export type VaultAllocationHistoryResponse = AllocationHistory & {
  vaultAddress: string;
  lookback: AllocationHistoryLookback;
};

/**
 * Per-market allocation over time from Morpho REST `caps/history` (one read; live position,
 * interest included). Not a list of allocate / deallocate moves — see
 * `lib/morpho/vault-v2-caps-history.ts`.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await unauthorizedUnlessAdmin(request);
  if (denied) return denied;
  const rateLimitResult = createRateLimitMiddleware(RATE_LIMIT_REQUESTS_PER_MINUTE, MINUTE_MS)(request);
  if (!rateLimitResult.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded. Please try again later.' },
      { status: 429, headers: rateLimitResult.headers }
    );
  }

  try {
    const { id } = await params;
    if (!isAddress(id)) throw new AppError('Vault not found', 404, 'VAULT_NOT_FOUND');
    const cfg = getVaultByAddress(id);
    if (!cfg || cfg.morphoVersion !== 'v2') {
      throw new AppError('Vault not found in configuration', 404, 'VAULT_NOT_FOUND');
    }
    const address = getAddress(cfg.address);

    const requested = request.nextUrl.searchParams.get('lookback');
    const lookback: AllocationHistoryLookback = isAllocationHistoryLookback(requested)
      ? requested
      : 'thirty_days';

    let rows: RestCapHistoryRow[];
    try {
      rows = await morphoRestGet<RestCapHistoryRow[]>(
        `/v0/vaults-v2/${morphoSelector(cfg.chainId, address)}/caps/history`,
        { lookback }
      );
    } catch (error) {
      if (isMorphoRestNotFound(error)) {
        throw new AppError('Vault not found in Morpho API', 404, 'VAULT_NOT_FOUND');
      }
      throw error;
    }

    const response: VaultAllocationHistoryResponse = {
      vaultAddress: address,
      lookback,
      ...buildAllocationHistory(Array.isArray(rows) ? rows : []),
    };
    return NextResponse.json(response, { headers: mergeApiCacheHeaders(rateLimitResult.headers) });
  } catch (err) {
    const { error, statusCode } = handleApiError(err, 'Failed to fetch allocation history');
    return NextResponse.json(error, { status: statusCode });
  }
}
