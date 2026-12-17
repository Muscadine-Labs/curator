import { withServerResponseCache } from '@/lib/api/server-response-cache';
import { API_CACHE_MAX_AGE_MS } from '@/lib/api/response-cache';
import { getVaultAddressesForProtocolStats } from '@/lib/config/vaults';
import { logger } from '@/lib/utils/logger';
import { MorphoRestError, morphoRestGet, morphoRestPage, morphoSelector } from '@/lib/morpho/rest-client';
import { loadRecentLiquidations } from '@/lib/morpho/market-liquidations.server';
import {
  getRestMarket,
  getRestMarketState,
  getRestToken,
  adaptiveCurveBorrowRate,
  rawToNumber,
  SECONDS_PER_YEAR,
  toBigInt,
  tryGetRestOraclePrice,
  tryGetRestTokenPriceUsd,
  wadToFraction,
} from '@/lib/morpho/rest-data';
import { loadRestVaultSnapshot } from '@/lib/morpho/rest-vault.server';
import { collateralAtRiskCurve, type CollateralAtRiskPoint } from '@/lib/morpho/market-activity-math';

/**
 * Blue market activity for the market detail page, from Morpho REST (all public routes): rate
 * history, the IRM curve, the largest suppliers (`/supply-positions`, Muscadine vaults named and
 * always included), the largest borrowers with health from Morpho's indexed oracle price
 * (`/borrow-positions` + `/v0/oracles/{o}/state`), the collateral-at-risk curve from those
 * borrowers, and recent liquidations (`/transactions?type=liquidate`). Cached ≤30s.
 *
 * A section whose read fails is reported as unavailable (`unavailable`), never as empty.
 */

const HISTORY_LOOKBACK = 'ninety_days';
/** Utilization steps of 1% from 0% through 100% (101 samples). */
const IRM_POINTS = 100;
const ADAPTIVE_CURVE_TARGET = 0.9;
/** Largest borrow positions read (one page; the table pages them client-side). */
const BORROWER_ROWS = 1000;
/** Largest supply positions read (one page). Muscadine vaults outside it are added. */
const SUPPLIER_ROWS = 100;
const LIQUIDATION_ROWS = 100;

export type MarketBorrowerRow = {
  address: string;
  collateral: string | null;
  collateralUsd: number | null;
  borrowAssets: string | null;
  borrowAssetsUsd: number | null;
  healthFactor: number | null;
  priceVariationToLiquidationPrice: number | null;
};

export type MarketSupplierRow = {
  address: string;
  supplyAssets: string | null;
  supplyAssetsUsd: number | null;
  /** Set when this position is a vault, or the adapter a V2 vault supplies through. */
  vaultAddress: string | null;
  vaultName: string | null;
};

export type MarketLiquidationRow = {
  txHash: string;
  timestamp: number;
  borrower: string | null;
  liquidator: string | null;
  repaidAssets: string | null;
  seizedAssets: string | null;
  badDebtAssets: string | null;
};

export type MarketSeriesPoint = { x: number; y: number };

export type MarketActivity = {
  borrowers: MarketBorrowerRow[];
  borrowerCount: number | null;
  suppliers: MarketSupplierRow[];
  supplierCount: number | null;
  liquidations: MarketLiquidationRow[];
  /** Set when a supplier lookup failed: the list may be missing vaults (not cached). */
  warning?: string | null;
  collateralAtRisk: CollateralAtRiskPoint[];
  /**
   * `morpho` = Morpho's full-market curve; `topBorrowers` = our fallback from
   * the largest borrow positions only.
   */
  collateralAtRiskSource: 'morpho' | 'topBorrowers';
  /** Borrow USD covered by the positions behind the fallback curve (≤ market borrow). */
  collateralAtRiskBorrowUsd: number;
  marketBorrowUsd: number | null;
  history: {
    borrowApy: MarketSeriesPoint[];
    supplyApy: MarketSeriesPoint[];
    utilization: MarketSeriesPoint[];
    apyAtTarget: MarketSeriesPoint[];
  };
  irmCurve: Array<{ utilization: number; supplyApy: number; borrowApy: number }>;
  apyAtTarget: number | null;
  fee: number | null;
  /**
   * Sections whose Morpho REST read failed (`suppliersMuscadineOnly`: the supplier list read
   * failed and only Muscadine vaults are shown). The UI says so instead of an empty table.
   */
  unavailable: { borrowers: boolean; collateralAtRisk: boolean; liquidations: boolean; suppliersMuscadineOnly: boolean };
};

type HistoryPoint = {
  timestamp: number;
  total_supply_assets?: string | null;
  total_supply_shares?: string | null;
  total_borrow_assets?: string | null;
  total_borrow_shares?: string | null;
};

/**
 * Realized APY per day from the growth of assets per share (supply side: what suppliers
 * earned after the fee; borrow side: what borrowers paid). Exact from REST market history;
 * REST `apy/history` points are trailing averages instead.
 */
function realizedSeries(
  points: readonly HistoryPoint[],
  assetsKey: 'total_supply_assets' | 'total_borrow_assets',
  sharesKey: 'total_supply_shares' | 'total_borrow_shares'
): MarketSeriesPoint[] {
  const out: MarketSeriesPoint[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const dt = b.timestamp - a.timestamp;
    const sa = toBigInt(a[sharesKey]);
    const sb = toBigInt(b[sharesKey]);
    const aa = toBigInt(a[assetsKey]);
    const ab = toBigInt(b[assetsKey]);
    if (dt < 3600 || sa <= BigInt(0) || sb <= BigInt(0) || aa <= BigInt(0)) continue;
    // (assets/share at b) / (assets/share at a), in 1e18 fixed point.
    const ratio = Number((ab * sa * BigInt(1e18)) / (sb * aa)) / 1e18;
    const apy = Math.pow(ratio, SECONDS_PER_YEAR / dt) - 1;
    if (Number.isFinite(apy) && apy > -1) out.push({ x: b.timestamp, y: apy });
  }
  return out;
}

export function irmCurveFromRateAtTarget(
  rateAtTargetPerSecondWad: string | null | undefined,
  fee: number
): Array<{ utilization: number; supplyApy: number; borrowApy: number }> {
  const rateAtTarget = Number(rateAtTargetPerSecondWad) / 1e18;
  if (!Number.isFinite(rateAtTarget) || rateAtTarget <= 0) return [];
  return Array.from({ length: IRM_POINTS + 1 }, (_, i) => {
    const utilization = i / IRM_POINTS;
    const borrowRate = adaptiveCurveBorrowRate(utilization, rateAtTarget);
    const borrowApy = Math.expm1(borrowRate * SECONDS_PER_YEAR);
    // Same as blue-sdk `getSupplyApy`: scale the per-second rate, then compound.
    return { utilization, borrowApy, supplyApy: Math.expm1(borrowRate * utilization * (1 - fee) * SECONDS_PER_YEAR) };
  });
}

type BorrowPositionRow = {
  borrower_address?: string | null;
  borrow_shares?: string | null;
  borrow_assets?: string | null;
  collateral_assets?: string | null;
};

const ORACLE_PRICE_SCALE = BigInt(10) ** BigInt(36);

/**
 * LTV of one position at an oracle price (Blue: `borrowed × 1e36 / (collateral × price)`),
 * or null when the position has no collateral value. Pure.
 */
export function positionLtv(borrowAssets: bigint, collateralAssets: bigint, oraclePrice: bigint): number | null {
  const collateralValue = collateralAssets * oraclePrice; // loan units × 1e36
  if (collateralValue <= BigInt(0)) return null;
  // 1e18 fixed point keeps precision for tiny LTVs.
  return Number((borrowAssets * ORACLE_PRICE_SCALE * BigInt(1e18)) / collateralValue) / 1e18;
}

/** The largest borrow positions (`/borrow-positions`), health at Morpho's indexed oracle price. */
async function loadBorrowers(
  chainId: number,
  marketId: string,
  ctx: { lltv: number; oracle: string | null; loanDecimals: number; collateralDecimals: number | null; loanPrice: number | null; collateralPrice: number | null }
): Promise<{ rows: MarketBorrowerRow[]; complete: boolean; priced: boolean }> {
  const [page, oracle] = await Promise.all([
    morphoRestPage<BorrowPositionRow>(`/v0/blue/markets/${morphoSelector(chainId, marketId)}/borrow-positions`, {
      limit: BORROWER_ROWS,
    }),
    ctx.oracle ? tryGetRestOraclePrice(chainId, ctx.oracle) : Promise.resolve(null),
  ]);
  const rows = page.data
    .filter((r) => r.borrower_address && toBigInt(r.borrow_shares) > BigInt(0))
    .map((r) => {
      const borrowAssets = toBigInt(r.borrow_assets);
      const collateral = toBigInt(r.collateral_assets);
      const ltv = oracle ? positionLtv(borrowAssets, collateral, oracle.priceRaw) : null;
      const healthFactor = ltv && ltv > 0 ? ctx.lltv / ltv : null;
      return {
        address: r.borrower_address!,
        collateral: collateral.toString(),
        collateralUsd: ctx.collateralPrice === null || ctx.collateralDecimals === null ? null : rawToNumber(collateral, ctx.collateralDecimals) * ctx.collateralPrice,
        borrowAssets: borrowAssets.toString(),
        borrowAssetsUsd: ctx.loanPrice === null ? null : rawToNumber(borrowAssets, ctx.loanDecimals) * ctx.loanPrice,
        healthFactor,
        // Price drop that takes this position to its LLTV.
        priceVariationToLiquidationPrice: healthFactor && healthFactor > 0 ? 1 / healthFactor - 1 : null,
      };
    })
    .sort((a, b) => (b.borrowAssetsUsd ?? 0) - (a.borrowAssetsUsd ?? 0));
  return { rows, complete: page.cursor === null, priced: oracle !== null };
}

type SupplyPositionRow = { supplier_address?: string | null; supply_assets?: string | null; supply_shares?: string | null };

/**
 * The largest supply positions (`/supply-positions`, one page) merged with Muscadine vaults:
 * a row whose address is a Muscadine adapter is named after its vault, and a Muscadine vault
 * outside the page is added. Re-sorted largest first.
 */
export function mergeSuppliers(
  page: ReadonlyArray<{ address: string; supplyAssets: bigint }>,
  muscadine: ReadonlyArray<MarketSupplierRow>,
  toUsd: (raw: bigint) => number | null
): MarketSupplierRow[] {
  const byAddress = new Map(muscadine.map((r) => [r.address.toLowerCase(), r]));
  const out: MarketSupplierRow[] = page.map((p) => {
    const vault = byAddress.get(p.address.toLowerCase());
    byAddress.delete(p.address.toLowerCase());
    return {
      address: p.address,
      supplyAssets: p.supplyAssets.toString(),
      supplyAssetsUsd: toUsd(p.supplyAssets),
      vaultAddress: vault?.vaultAddress ?? null,
      vaultName: vault?.vaultName ?? null,
    };
  });
  out.push(...byAddress.values());
  return out.sort((a, b) => {
    const d = toBigInt(b.supplyAssets) - toBigInt(a.supplyAssets);
    return d > BigInt(0) ? 1 : d < BigInt(0) ? -1 : 0;
  });
}

async function loadSupplyPage(chainId: number, marketId: string) {
  const page = await morphoRestPage<SupplyPositionRow>(`/v0/blue/markets/${morphoSelector(chainId, marketId)}/supply-positions`, {
    limit: SUPPLIER_ROWS,
  });
  return {
    rows: page.data
      .filter((r) => r.supplier_address && toBigInt(r.supply_assets) > BigInt(0))
      .map((r) => ({ address: r.supplier_address!, supplyAssets: toBigInt(r.supply_assets) })),
    complete: page.cursor === null,
  };
}

/** Muscadine vaults supplying this market (from the shared vault snapshots). */
async function loadMuscadineSuppliers(chainId: number, marketId: string): Promise<{ rows: MarketSupplierRow[]; failed: boolean }> {
  const id = marketId.toLowerCase();
  const vaults = getVaultAddressesForProtocolStats().filter((v) => v.chainId === chainId);
  let failed = false;
  const rows = (
    await Promise.all(
      vaults.map(async (vault) => {
        try {
          const snap = await loadRestVaultSnapshot(chainId, vault.address);
          const supplied = snap.suppliedByMarket.get(id) ?? BigInt(0);
          if (supplied <= BigInt(0)) return null;
          const adapter = (snap.allocations.allocations ?? []).find((a) =>
            (a?.caps ?? []).some((c) => c.market_id?.toLowerCase() === id)
          )?.adapter_address;
          const row: MarketSupplierRow = {
            address: adapter ?? snap.address,
            supplyAssets: supplied.toString(),
            supplyAssetsUsd: snap.priceUsd === null ? null : rawToNumber(supplied, snap.vault.asset.decimals) * snap.priceUsd,
            vaultAddress: snap.address,
            vaultName: snap.vault.name,
          };
          return row;
        } catch (error) {
          failed = true;
          logger.warn('Vault snapshot failed for market suppliers', {
            vault: vault.address,
            error: error instanceof Error ? error.message : String(error),
          });
          return null;
        }
      })
    )
  ).filter((r): r is MarketSupplierRow => r !== null);
  rows.sort((a, b) => (b.supplyAssetsUsd ?? 0) - (a.supplyAssetsUsd ?? 0));
  return { rows, failed };
}

export async function fetchMarketActivity(marketId: string, chainId: number): Promise<MarketActivity | null> {
  return withServerResponseCache(
    `market-activity:${chainId}:${marketId.toLowerCase()}`,
    API_CACHE_MAX_AGE_MS,
    async () => {
      let market: Awaited<ReturnType<typeof getRestMarket>>;
      let state: Awaited<ReturnType<typeof getRestMarketState>>;
      let history: HistoryPoint[];
      try {
        [market, state, history] = await Promise.all([
          getRestMarket(chainId, marketId),
          getRestMarketState(chainId, marketId),
          morphoRestGet<HistoryPoint[]>(`/v0/blue/markets/${morphoSelector(chainId, marketId)}/state/history`, {
            lookback: HISTORY_LOOKBACK,
          }),
        ]);
      } catch (error) {
        if (error instanceof MorphoRestError && error.status === 404) return null;
        throw error;
      }
      const marketPath = morphoSelector(chainId, marketId);
      const warn = (what: string) => (error: unknown) => {
        logger.warn(`Morpho REST ${what} read failed`, { market: marketPath, error: error instanceof Error ? error.message : String(error) });
        return null;
      };
      const [loanToken, collateralToken, loanPrice, collateralPrice, suppliers, supplyPage, liquidations] = await Promise.all([
        getRestToken(chainId, market.loan_token),
        market.collateral_token ? getRestToken(chainId, market.collateral_token).catch(() => null) : Promise.resolve(null),
        tryGetRestTokenPriceUsd(chainId, market.loan_token),
        market.collateral_token ? tryGetRestTokenPriceUsd(chainId, market.collateral_token) : Promise.resolve(null),
        loadMuscadineSuppliers(chainId, marketId),
        loadSupplyPage(chainId, marketId).catch(warn('supply positions')),
        loadRecentLiquidations(chainId, marketId, LIQUIDATION_ROWS).catch(warn('liquidations')),
      ]);
      const sorted = [...(history ?? [])].filter((p) => Number.isFinite(p.timestamp)).sort((a, b) => a.timestamp - b.timestamp);
      const fee = wadToFraction(state.fee_wad) ?? 0;
      const rateAtTarget = Number(state.rate_at_target_per_second_wad) / 1e18;
      const borrowAssets = toBigInt(state.total_borrow_assets);
      const lltv = wadToFraction(market.lltv_wad) ?? 0;

      const borrowerRead = await loadBorrowers(chainId, marketId, {
        lltv,
        oracle: market.oracle_address ?? null,
        loanDecimals: loanToken.decimals,
        collateralDecimals: collateralToken?.decimals ?? null,
        loanPrice,
        collateralPrice,
      }).catch(warn('borrow positions'));
      const borrowers = borrowerRead?.rows ?? null;
      // The curve needs every position's liquidation price and collateral USD. Without the
      // oracle price or the collateral price it would read $0 at risk, so it is unknown.
      const curveKnown = borrowerRead !== null && borrowerRead.priced && collateralPrice !== null;
      const toLoanUsd = (raw: bigint) => (loanPrice === null ? null : rawToNumber(raw, loanToken.decimals) * loanPrice);
      const supplierRows = supplyPage ? mergeSuppliers(supplyPage.rows, suppliers.rows, toLoanUsd) : suppliers.rows;

      return {
        borrowers: borrowers ?? [],
        // A full first page is the whole list; past it the count is unknown.
        borrowerCount: borrowerRead?.complete ? borrowers!.length : null,
        suppliers: supplierRows,
        supplierCount: supplyPage?.complete ? supplierRows.length : null,
        liquidations: liquidations?.rows ?? [],
        warning: suppliers.failed ? 'Some Muscadine vault reads failed; vaults may be missing from Suppliers.' : null,
        collateralAtRisk: curveKnown ? collateralAtRiskCurve(borrowers!) : [],
        collateralAtRiskSource: 'topBorrowers',
        collateralAtRiskBorrowUsd: (borrowers ?? []).reduce((s, b) => s + (b.borrowAssetsUsd ?? 0), 0),
        marketBorrowUsd: loanPrice === null ? null : rawToNumber(borrowAssets, loanToken.decimals) * loanPrice,
        history: {
          borrowApy: realizedSeries(sorted, 'total_borrow_assets', 'total_borrow_shares'),
          supplyApy: realizedSeries(sorted, 'total_supply_assets', 'total_supply_shares'),
          utilization: sorted
            .filter((p) => toBigInt(p.total_supply_assets) > BigInt(0))
            .map((p) => ({ x: p.timestamp, y: Number(toBigInt(p.total_borrow_assets)) / Number(toBigInt(p.total_supply_assets)) })),
          // Not in REST market history (only the current rate at target is).
          apyAtTarget: [],
        },
        irmCurve: irmCurveFromRateAtTarget(state.rate_at_target_per_second_wad, fee),
        apyAtTarget: Number.isFinite(rateAtTarget) && rateAtTarget > 0 ? Math.expm1(rateAtTarget * SECONDS_PER_YEAR) : null,
        fee,
        unavailable: {
          borrowers: borrowers === null,
          collateralAtRisk: !curveKnown,
          liquidations: liquidations === null,
          suppliersMuscadineOnly: supplyPage === null,
        },
      } satisfies MarketActivity;
    },
    // A failed section is retried on the next request, not held for 30s.
    (activity) => activity == null || (activity.warning == null && !Object.values(activity.unavailable).some(Boolean))
  );
}

/** Target utilization of Morpho's Adaptive Curve IRM (the activity page's target line). */
export const MARKET_ACTIVITY_TARGET_UTILIZATION = ADAPTIVE_CURVE_TARGET;
