import { NextRequest, NextResponse } from 'next/server';
import { isAddress } from 'viem';
import { mergeApiOnChainVaultHeaders } from '@/lib/api/response-cache';
import { unauthorizedUnlessAdmin } from '@/lib/auth/require-admin';
import { getVaultByAddress } from '@/lib/config/vaults';
import { loadMidnightCapOptions } from '@/lib/morpho/midnight-caps.server';
import { AppError, handleApiError } from '@/lib/utils/error-handler';
import { createRateLimitMiddleware, MINUTE_MS, RATE_LIMIT_REQUESTS_PER_MINUTE } from '@/lib/utils/rate-limit';

/** Fixed-rate loan terms this vault could cap, with its live caps. */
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
    return NextResponse.json(await loadMidnightCapOptions(cfg.address), {
      headers: mergeApiOnChainVaultHeaders(rateLimitResult.headers),
    });
  } catch (error) {
    const { error: apiError, statusCode } = handleApiError(error, 'Failed to load fixed-rate markets');
    return NextResponse.json(apiError, { status: statusCode });
  }
}
