import { NextRequest, NextResponse } from 'next/server';
import { getAddress, isAddress } from 'viem';
import { getVaultByAddress } from '@/lib/config/vaults';
import { handleApiError, AppError } from '@/lib/utils/error-handler';
import { createRateLimitMiddleware, RATE_LIMIT_REQUESTS_PER_MINUTE, MINUTE_MS } from '@/lib/utils/rate-limit';
import { mergeApiCacheHeaders } from '@/lib/api/response-cache';
import {
  MAX_HOLDER_EARNINGS_USERS,
  isHolderEarningsPeriod,
  type HolderEarningsPeriod,
} from '@/lib/morpho/holder-earnings';
import { rawToNumber } from '@/lib/morpho/rest-data';
import { loadRestVaultSnapshot } from '@/lib/morpho/rest-vault.server';
import { loadHolderEarnings } from '@/lib/morpho/vault-holders.server';
import { unauthorizedUnlessAdmin } from '@/lib/auth/require-admin';

/** `assets` raw and signed; both null when Morpho's figure is unavailable. USD at today's price. */
export type HolderEarnings = { assets: string | null; assetsUsd: number | null };

export type HolderEarningsResponse = {
  vaultAddress: string;
  period: HolderEarningsPeriod;
  /** By lowercase holder address. */
  earnings: Record<string, HolderEarnings>;
};

/** Earnings over `period` for the holders in `users` (the visible table page). */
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
    if (!cfg || cfg.morphoVersion !== 'v2') throw new AppError('Vault not found', 404, 'VAULT_NOT_FOUND');
    const vaultAddress = getAddress(cfg.address);

    const period = request.nextUrl.searchParams.get('period');
    if (!isHolderEarningsPeriod(period)) throw new AppError('Invalid period', 400, 'INVALID_PERIOD');
    const users = [
      ...new Set((request.nextUrl.searchParams.get('users') ?? '').split(',').map((u) => u.trim().toLowerCase())),
    ].filter(Boolean);
    if (users.length === 0 || users.length > MAX_HOLDER_EARNINGS_USERS || !users.every((u) => isAddress(u))) {
      throw new AppError(`Pass 1 to ${MAX_HOLDER_EARNINGS_USERS} holder addresses`, 400, 'INVALID_USERS');
    }

    const [raw, snap] = await Promise.all([
      loadHolderEarnings(cfg.chainId, vaultAddress, users, period),
      loadRestVaultSnapshot(cfg.chainId, vaultAddress),
    ]);
    const response: HolderEarningsResponse = {
      vaultAddress,
      period,
      earnings: Object.fromEntries(
        Object.entries(raw).map(([user, assets]) => {
          const value = assets === null ? null : BigInt(assets);
          const usd =
            value === null || snap.priceUsd === null
              ? null
              : rawToNumber(value, snap.vault.asset.decimals) * snap.priceUsd;
          return [user, { assets, assetsUsd: usd }];
        })
      ),
    };
    return NextResponse.json(response, { headers: mergeApiCacheHeaders(rateLimitResult.headers) });
  } catch (error) {
    const { error: apiError, statusCode } = handleApiError(error, 'Failed to fetch holder earnings');
    return NextResponse.json(apiError, { status: statusCode });
  }
}
