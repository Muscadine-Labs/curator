import { logger } from '@/lib/utils/logger';
import { morphoRestPage, morphoSelector } from '@/lib/morpho/rest-client';
import { rawToNumber, toBigInt, tryGetRestTokenPriceUsd } from '@/lib/morpho/rest-data';

/**
 * Blue market liquidations from Morpho REST `/v0/blue/markets/{m}/transactions?type=liquidate`
 * (public, newest first, one item per `Liquidate` log; added to the spec by 2026-12-17).
 *
 * Realized bad debt is the sum of `bad_debt_assets` over every liquidation the market has had:
 * Blue keeps no running total in storage, so it is only in the events. A market can have tens of
 * thousands (Base cbBTC/USDC: ~38k, 38 pages of 1,000 on 2026-12-17), so the sum is kept per
 * market for the process: the first read scans the whole feed, later reads page only events
 * newer than the newest one already counted (one small page in the usual case).
 */

export type RestLiquidationEvent = {
  tx_hash: string;
  created_at: number;
  event_type: 'liquidate';
  data: {
    caller_address?: string | null;
    position_owner_address?: string | null;
    repaid_assets?: string | null;
    repaid_shares?: string | null;
    seized_assets?: string | null;
    bad_debt_assets?: string | null;
    bad_debt_shares?: string | null;
  };
};

export type MarketLiquidation = {
  txHash: string;
  timestamp: number;
  borrower: string | null;
  liquidator: string | null;
  repaidAssets: string | null;
  seizedAssets: string | null;
  badDebtAssets: string | null;
};

const FULL_SCAN_PAGE_SIZE = 1000;
/** 60k liquidations; past it the total is unknown (null), never a partial sum. */
const FULL_SCAN_MAX_PAGES = 60;
const REFRESH_PAGE_SIZE = 100;
/** A refresh that walks this many pages without meeting the last counted event rescans in full. */
const REFRESH_MAX_PAGES = 5;
/** Same 30s window as every other Morpho read. */
const FRESH_MS = 30_000;
/** A failed scan is retried after this long, not on every request. */
const FAILURE_HOLD_MS = 5_000;
/**
 * A feed past the scan cap stays past it: retrying is another 60-page scan (on a cold
 * serverless instance, every request), so it is held for hours, not seconds.
 */
const CAPPED_HOLD_MS = 6 * 60 * 60 * 1000;
const MAX_MARKETS = 256;

function liquidationsPath(chainId: number, marketId: string) {
  return `/v0/blue/markets/${morphoSelector(chainId, marketId)}/transactions`;
}

/** Identity of one event. The feed has no log index, so the tx plus position fields stand in. */
export function liquidationKey(e: RestLiquidationEvent): string {
  const d = e.data ?? {};
  return [e.tx_hash, d.position_owner_address, d.repaid_shares, d.seized_assets, d.bad_debt_shares]
    .map((v) => String(v ?? '').toLowerCase())
    .join(':');
}

export function toMarketLiquidation(e: RestLiquidationEvent): MarketLiquidation {
  return {
    txHash: e.tx_hash,
    timestamp: e.created_at,
    borrower: e.data?.position_owner_address ?? null,
    liquidator: e.data?.caller_address ?? null,
    repaidAssets: e.data?.repaid_assets ?? null,
    seizedAssets: e.data?.seized_assets ?? null,
    badDebtAssets: e.data?.bad_debt_assets ?? null,
  };
}

/** The newest liquidations (one page, newest first). */
export async function loadRecentLiquidations(
  chainId: number,
  marketId: string,
  limit = 100
): Promise<{ rows: MarketLiquidation[]; more: boolean }> {
  const page = await morphoRestPage<RestLiquidationEvent>(liquidationsPath(chainId, marketId), {
    type: 'liquidate',
    limit,
  });
  return { rows: page.data.map(toMarketLiquidation), more: page.cursor !== null };
}

type BadDebtSnapshot = {
  /** Sum of `bad_debt_assets` over every counted event, loan-token base units. */
  total: bigint;
  count: number;
  /** Keys of the newest page counted: a refresh stops at the first one it meets. */
  newestKeys: Set<string>;
  checkedAt: number;
};

const snapshots = new Map<string, BadDebtSnapshot>();
/** Key → time before which a failed or capped scan is not retried. */
const retryAfter = new Map<string, number>();
const inFlight = new Map<string, Promise<BadDebtSnapshot | null>>();

/** Pure: fold one page into a running sum. Returns `stop` once a known event is met. */
export function sumNewBadDebt(
  events: readonly RestLiquidationEvent[],
  known: ReadonlySet<string> | null
): { total: bigint; count: number; stop: boolean } {
  let total = BigInt(0);
  let count = 0;
  for (const e of events) {
    if (known?.has(liquidationKey(e))) return { total, count, stop: true };
    total += toBigInt(e.data?.bad_debt_assets);
    count += 1;
  }
  return { total, count, stop: false };
}

async function fullScan(chainId: number, marketId: string): Promise<BadDebtSnapshot | null> {
  let total = BigInt(0);
  let count = 0;
  let newestKeys: Set<string> | null = null;
  let cursor: string | undefined;
  for (let page = 0; page < FULL_SCAN_MAX_PAGES; page++) {
    const res = await morphoRestPage<RestLiquidationEvent>(liquidationsPath(chainId, marketId), {
      type: 'liquidate',
      limit: FULL_SCAN_PAGE_SIZE,
      cursor,
    });
    if (!newestKeys) newestKeys = new Set(res.data.slice(0, REFRESH_PAGE_SIZE).map(liquidationKey));
    const folded = sumNewBadDebt(res.data, null);
    total += folded.total;
    count += folded.count;
    if (!res.cursor) return { total, count, newestKeys, checkedAt: Date.now() };
    cursor = res.cursor;
  }
  logger.warn('Market liquidation feed longer than the scan cap; bad debt unknown', { marketId, pages: FULL_SCAN_MAX_PAGES });
  return null;
}

async function refresh(chainId: number, marketId: string, prev: BadDebtSnapshot): Promise<BadDebtSnapshot | null> {
  let total = prev.total;
  let count = prev.count;
  let newestKeys: Set<string> | null = null;
  let cursor: string | undefined;
  for (let page = 0; page < REFRESH_MAX_PAGES; page++) {
    const res = await morphoRestPage<RestLiquidationEvent>(liquidationsPath(chainId, marketId), {
      type: 'liquidate',
      limit: REFRESH_PAGE_SIZE,
      cursor,
    });
    if (!newestKeys) newestKeys = res.data.length ? new Set(res.data.map(liquidationKey)) : prev.newestKeys;
    const folded = sumNewBadDebt(res.data, prev.newestKeys);
    total += folded.total;
    count += folded.count;
    // Met the last counted event, or reached the end of a feed that only grew.
    if (folded.stop || !res.cursor) {
      if (!folded.stop && prev.count > 0) break; // the old events are gone: rescan
      return { total, count, newestKeys, checkedAt: Date.now() };
    }
    cursor = res.cursor;
  }
  return fullScan(chainId, marketId);
}

function remember(key: string, snap: BadDebtSnapshot) {
  snapshots.delete(key);
  snapshots.set(key, snap);
  while (snapshots.size > MAX_MARKETS) {
    const oldest = snapshots.keys().next().value;
    if (oldest === undefined) break;
    snapshots.delete(oldest);
  }
}

/**
 * Realized bad debt of a Blue market in loan-token base units, or `null` when unknown (read
 * failed, or the feed is past the scan cap). Never a partial sum.
 */
export async function loadRealizedBadDebt(chainId: number, marketId: string): Promise<bigint | null> {
  const key = `${chainId}:${marketId.toLowerCase()}`;
  const prev = snapshots.get(key);
  if (prev && Date.now() - prev.checkedAt < FRESH_MS) return prev.total;
  const holdUntil = retryAfter.get(key);
  if (holdUntil !== undefined && Date.now() < holdUntil) return prev?.total ?? null;

  let pending = inFlight.get(key);
  if (!pending) {
    pending = (prev ? refresh(chainId, marketId, prev) : fullScan(chainId, marketId))
      .then((snap) => {
        if (snap) {
          remember(key, snap);
          retryAfter.delete(key);
        } else {
          // Past the scan cap (the only null result).
          snapshots.delete(key);
          retryAfter.set(key, Date.now() + CAPPED_HOLD_MS);
        }
        return snap;
      })
      .catch((error: unknown) => {
        retryAfter.set(key, Date.now() + FAILURE_HOLD_MS);
        logger.warn('Morpho REST liquidations read failed', {
          marketId,
          error: error instanceof Error ? error.message : String(error),
        });
        // Keep the last good total: a refresh failure does not make old events uncounted.
        return prev ?? null;
      })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  return (await pending)?.total ?? null;
}

/**
 * `loadRealizedBadDebt` with a time budget. A cold scan of a busy market runs past it; it keeps
 * going in the background and a later request gets the total. Until then this returns `null`.
 */
export async function loadRealizedBadDebtWithin(chainId: number, marketId: string, budgetMs: number): Promise<bigint | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
  });
  try {
    return await Promise.race([loadRealizedBadDebt(chainId, marketId), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type RealizedBadDebt = { underlying: string; usd: number | null };

/**
 * Realized bad debt with its USD value at today's loan-token price (what the risk override and
 * the detail rows read). `null` when the total is unknown.
 */
export async function loadRealizedBadDebtAmount(
  chainId: number,
  market: { marketId: string; loanAsset: { address: string; decimals: number } },
  budgetMs: number
): Promise<RealizedBadDebt | null> {
  const [raw, price] = await Promise.all([
    loadRealizedBadDebtWithin(chainId, market.marketId, budgetMs),
    tryGetRestTokenPriceUsd(chainId, market.loanAsset.address),
  ]);
  if (raw === null) return null;
  return {
    underlying: raw.toString(),
    usd: raw === BigInt(0) ? 0 : price === null ? null : rawToNumber(raw, market.loanAsset.decimals) * price,
  };
}

/** Test hook. */
export function clearRealizedBadDebtCache() {
  snapshots.clear();
  retryAfter.clear();
  inFlight.clear();
}
