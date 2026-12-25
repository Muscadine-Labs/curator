import { NextRequest, NextResponse } from 'next/server';
import { isAddress } from 'viem';
import { mergeApiOnChainVaultHeaders } from '@/lib/api/response-cache';
import { unauthorizedUnlessAdmin } from '@/lib/auth/require-admin';
import { getVaultByAddress } from '@/lib/config/vaults';
import { BASE_CHAIN_ID } from '@/lib/constants';
import { resolveAssetDecimals } from '@/lib/format/asset-decimals';
import { loadMidnightTimelocks } from '@/lib/morpho/midnight-timelocks.server';
import { AppError, handleApiError } from '@/lib/utils/error-handler';
import { createRateLimitMiddleware, MINUTE_MS, RATE_LIMIT_REQUESTS_PER_MINUTE } from '@/lib/utils/rate-limit';

/** Delays and pending changes on the Midnight adapters this vault has or is about to add. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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
    const cfg = isAddress(id) ? getVaultByAddress(id) : undefined;
    if (!cfg) throw new AppError('Vault not found in configuration', 404, 'VAULT_NOT_FOUND');
    return NextResponse.json(await loadMidnightTimelocks(cfg.address, cfg.chainId ?? BASE_CHAIN_ID, {
      symbol: cfg.assetSymbol,
      decimals: resolveAssetDecimals(cfg.assetSymbol, undefined),
    }), {
      headers: mergeApiOnChainVaultHeaders(rateLimitResult.headers),
    });
  } catch (error) {
    const { error: apiError, statusCode } = handleApiError(error, 'Failed to load Midnight adapter timelocks');
    return NextResponse.json(apiError, { status: statusCode });
  }
}
