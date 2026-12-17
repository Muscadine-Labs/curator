import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/utils/error-handler';
import { createRateLimitMiddleware, RATE_LIMIT_REQUESTS_PER_MINUTE, MINUTE_MS } from '@/lib/utils/rate-limit';
import { mergeApiCacheHeaders } from '@/lib/api/response-cache';
import { loadProtocolUsers } from '@/lib/morpho/protocol-users.server';
import { unauthorizedUnlessAdmin } from '@/lib/auth/require-admin';

export type { ProtocolUser, ProtocolUsersResponse, ProtocolUserVaultPosition } from '@/lib/morpho/protocol-users.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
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
    const payload = await loadProtocolUsers();
    return NextResponse.json(payload, { headers: mergeApiCacheHeaders(rateLimitResult.headers, 30) });
  } catch (error) {
    const { error: apiError, statusCode } = handleApiError(error, 'Failed to fetch protocol users');
    return NextResponse.json(apiError, { status: statusCode });
  }
}
