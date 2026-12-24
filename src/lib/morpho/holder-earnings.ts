/** Earnings of vault holders over a past period (pure helpers, safe for client imports). */

export const HOLDER_EARNINGS_PERIODS = ['week', 'month', 'year', 'all'] as const;
export type HolderEarningsPeriod = (typeof HOLDER_EARNINGS_PERIODS)[number];

/** Most holders one request may ask for (the table shows 10 a page). */
export const MAX_HOLDER_EARNINGS_USERS = 25;

const DAY_SECONDS = 86_400;
const PERIOD_DAYS: Record<Exclude<HolderEarningsPeriod, 'all'>, number> = { week: 7, month: 30, year: 365 };

export function isHolderEarningsPeriod(value: string | null): value is HolderEarningsPeriod {
  return (HOLDER_EARNINGS_PERIODS as readonly string[]).includes(value ?? '');
}

/**
 * The `as_of_date` a period starts at, or null for all time. Morpho cuts off at 00:00 UTC, so
 * this is the midnight nearest to exactly one period ago (at most 12 hours off).
 */
export function holderEarningsStartDate(period: HolderEarningsPeriod, nowTs: number): string | null {
  if (period === 'all') return null;
  const midnight = Math.round(nowTs / DAY_SECONDS - PERIOD_DAYS[period]) * DAY_SECONDS;
  return new Date(midnight * 1000).toISOString().slice(0, 10);
}

/** Lifetime earnings now minus at the period start (raw, signed); null when either is unknown. */
export function earningsBetween(nowRaw: string | null, startRaw: string | null): string | null {
  if (nowRaw === null || startRaw === null) return null;
  try {
    return (BigInt(nowRaw) - BigInt(startRaw)).toString();
  } catch {
    return null;
  }
}
