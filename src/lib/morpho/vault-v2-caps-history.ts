/**
 * Allocation over time from Morpho REST `/v0/vaults-v2/{vault}/caps/history` — one read per
 * vault, grouped by cap. Each point's `allocation` is the adapter's **live** position in that
 * market (interest included), so this is a balance chart, not a list of allocate / deallocate
 * moves: REST still has no vault-wide transaction list, and step changes between points are a
 * net per interval with no tx hash or sender. See `docs/morpho-rest-migration.md`.
 *
 * Sampling follows the lookback: `seven_days` is hourly, `thirty_days` and longer are daily.
 */

export const ALLOCATION_HISTORY_LOOKBACKS = [
  'seven_days',
  'thirty_days',
  'ninety_days',
  'inception',
] as const;

export type AllocationHistoryLookback = (typeof ALLOCATION_HISTORY_LOOKBACKS)[number];

export function isAllocationHistoryLookback(value: unknown): value is AllocationHistoryLookback {
  return (
    typeof value === 'string' &&
    (ALLOCATION_HISTORY_LOOKBACKS as readonly string[]).includes(value)
  );
}

export type RestCapHistoryPoint = {
  timestamp?: number | null;
  allocation?: string | null;
  absolute_cap?: string | null;
  relative_cap_wad?: string | null;
  relative_allocation?: number | null;
};

export type RestCapHistoryRow = {
  cap_id?: string | null;
  cap_type?: string | null;
  adapter_address?: string | null;
  market_id?: string | null;
  collateral_address?: string | null;
  history?: readonly RestCapHistoryPoint[] | null;
};

export type AllocationHistoryMarket = {
  /** First cap seen for this market; a market behind two adapters is summed under one entry. */
  capId: string;
  marketId: string;
  adapterAddress: string | null;
  collateralAddress: string | null;
};

export type AllocationHistoryPoint = {
  /** Unix seconds. */
  timestamp: number;
  /**
   * Raw allocation (base units, decimal string) keyed by `marketId`. A market missing at a
   * timestamp other markets have is carried forward from its previous sample; absent = no
   * sample yet.
   */
  allocations: Record<string, string>;
};

export type AllocationHistory = {
  markets: AllocationHistoryMarket[];
  points: AllocationHistoryPoint[];
};

function parseRaw(value: string | null | undefined): bigint | null {
  if (value == null || value === '') return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

/**
 * Market caps only (adapter and collateral caps sum the same money again). A market whose
 * allocation is zero at every point is left out, so delisted or never-funded caps do not
 * crowd the legend. Points are merged across markets by timestamp and sorted oldest first.
 */
export function buildAllocationHistory(rows: readonly RestCapHistoryRow[]): AllocationHistory {
  const markets: AllocationHistoryMarket[] = [];
  const byTimestamp = new Map<number, Record<string, string>>();

  for (const row of rows) {
    if (row.cap_type !== 'marketV1' || !row.market_id || !row.cap_id) continue;
    const marketId = row.market_id.toLowerCase();
    const samples: Array<[number, bigint]> = [];
    let funded = false;
    for (const point of row.history ?? []) {
      const ts = point.timestamp;
      const raw = parseRaw(point.allocation);
      if (typeof ts !== 'number' || !Number.isFinite(ts) || raw === null) continue;
      samples.push([ts, raw]);
      if (raw > BigInt(0)) funded = true;
    }
    if (!funded) continue;
    // The same market can sit behind two adapters; sum them under one key.
    if (!markets.some((m) => m.marketId === marketId)) {
      markets.push({
        capId: row.cap_id,
        marketId,
        adapterAddress: row.adapter_address ?? null,
        collateralAddress: row.collateral_address ?? null,
      });
    }
    for (const [ts, raw] of samples) {
      const slot = byTimestamp.get(ts) ?? {};
      const prev = parseRaw(slot[marketId]) ?? BigInt(0);
      slot[marketId] = (prev + raw).toString();
      byTimestamp.set(ts, slot);
    }
  }

  // Carry each market forward over timestamps it lacks (e.g. REST's off-grid "now" point on
  // one cap only), so a gap never draws as a deallocation to zero.
  const carried: Record<string, string> = {};
  const points = [...byTimestamp.entries()]
    .sort(([a], [b]) => a - b)
    .map(([timestamp, sampled]) => {
      Object.assign(carried, sampled);
      return { timestamp, allocations: { ...carried } };
    });

  return { markets, points };
}
