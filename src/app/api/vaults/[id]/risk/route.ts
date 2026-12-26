import { NextRequest, NextResponse } from 'next/server';
import { getAddress, isAddress } from 'viem';
import { loadRestVaultSnapshot, loadRiskPositions, type RestVaultSnapshot } from '@/lib/morpho/rest-vault.server';
import { MorphoRestError } from '@/lib/morpho/rest-client';
import { getVaultByAddress } from '@/lib/config/vaults';
import { handleApiError, AppError } from '@/lib/utils/error-handler';
import { createRateLimitMiddleware, RATE_LIMIT_REQUESTS_PER_MINUTE, MINUTE_MS } from '@/lib/utils/rate-limit';
import { BASE_CHAIN_ID } from '@/lib/constants';
import {
  asBlueMarketData,
  type BlueMarketData,
} from '@/lib/morpho/blue-market-data';
import { isMarketCap } from '@/lib/morpho/cap-utils';
import { isAllocatableMarketCap } from '@/lib/morpho/v2-allocation-targets';
import { mapCap, type GraphCap } from '@/lib/morpho/vault-v2-governance-map';
import { enrichMarketCapParams } from '@/lib/morpho/fetch-markets-by-id';
import { overlayV2OnChainAllocations } from '@/lib/morpho/overlay-v2-onchain-caps';
import { mergeApiOnChainVaultHeaders } from '@/lib/api/response-cache';
import { logger } from '@/lib/utils/logger';
import { loadRealizedBadDebtAmount, type RealizedBadDebt } from '@/lib/morpho/market-liquidations.server';
import { marketKeyFromGraphQL } from '@/lib/morpho/morpho-app-links';
import type { CapInfo } from '@/app/api/vaults/[id]/governance/route';
import {
  isMorphoVaultV2Adapter,
  mergeUnderlyingVaultInfo,
  underlyingVaultLabel,
  UNDERLYING_VAULT_FALLBACK,
  type VaultV2UnderlyingInfo,
} from '@/lib/morpho/vault-v2-adapter';
import {
  computeBlueMarketRiskScores,
  getMarketRiskGrade,
  isMarketIdle,
  type MarketRiskGrade,
  type MarketRiskScores,
} from '@/lib/morpho/compute-blue-market-risk';
import { getIRMTargetUtilizationWithFallback } from '@/lib/morpho/irm-utils';
import { getOracleTimestampData, getOracleFeedHintsFromMarket, type OracleTimestampData } from '@/lib/morpho/oracle-utils';
import type { Address } from 'viem';
import { unauthorizedUnlessAdmin } from '@/lib/auth/require-admin';
import { isAdapterCap } from '@/lib/morpho/cap-utils';
import {
  isMidnightAdapter,
  MIDNIGHT_ADAPTER_LABEL,
  MIDNIGHT_ADAPTER_TYPENAME,
  type MidnightAdapterState,
} from '@/lib/morpho/midnight-adapter';
import { loadMidnightAdapterState } from '@/lib/morpho/midnight-adapter.server';
import { rawToNumber } from '@/lib/morpho/rest-data';

type AdapterType = 'MorphoMarketV1Adapter' | 'MorphoVaultV2Adapter' | 'MidnightAdapter' | 'Unknown';

type GraphAdapter = {
  __typename?: string | null;
  address: string;
  assetsUsd: number | null;
  assets: string | number | null;
  type: AdapterType;
  innerVault?: {
    address?: string | null;
    name?: string | null;
    symbol?: string | null;
    avgNetApy?: number | null;
    netApy?: number | null;
    liquidity?: string | number | null;
    liquidityUsd?: number | null;
  } | null;
  positions?: {
    items: Array<{
      state?: {
        supplyAssets?: string | null;
        supplyAssetsUsd?: number | null;
        borrowAssetsUsd?: number | null;
        collateralAssetsUsd?: number | null;
        liquidityAssetsUsd?: number | null;
        liquidityAssets?: string | number | null;
        utilization?: number | null;
      } | null;
      market: BlueMarketData;
    } | null>;
  } | null;
};

type GraphVaultResponse = {
  vault?: {
    address?: string | null;
    totalAssetsUsd?: number | null;
    idleAssets?: string | number | null;
    idleAssetsUsd?: number | null;
    liquidityUsd?: number | null;
    asset?: { symbol?: string; decimals?: number } | null;
    adapters?: {
      items?: Array<GraphAdapter | null> | null;
    } | null;
    caps?: {
      items?: Array<GraphCap | null> | null;
    } | null;
  } | null;
};

export type V2MarketRiskData = {
  market: BlueMarketData;
  scores: MarketRiskScores | null;
  allocationUsd: number;
  /** Economic position: live adapter read, else max(Morpho supply, booked allocation). */
  allocationAssets: string | null;
  /** Vault `allocation(id)` at last rebalance — used for write deltas. */
  bookedAllocationAssets?: string | null;
  /** Adapter position read on-chain (`expectedSupplyAssets`); null when that read failed. */
  liveAllocationAssets?: string | null;
  oracleTimestampData?: OracleTimestampData | null;
  absoluteCap?: string | null;
  relativeCap?: string | null;
};

export type V2AdapterRiskData = {
  adapterAddress: string;
  adapterType: AdapterType;
  adapterLabel: string;
  allocationUsd: number;
  allocationAssets: string | null;
  bookedAllocationAssets?: string | null;
  /** Vault V2 adapter `realAssets()` read on-chain; null when that read failed. */
  liveAllocationAssets?: string | null;
  riskScore: number;
  riskGrade: MarketRiskGrade;
  markets: V2MarketRiskData[];
  absoluteCap?: string | null;
  relativeCap?: string | null;
  underlying?: VaultV2UnderlyingInfo | null;
  /** Midnight adapters only: fixed-rate loans and settings. Not risk scored. */
  midnight?: MidnightAdapterState | null;
};

export type V2VaultRiskResponse = {
  vaultAddress: string;
  /** On-chain totalAssets (raw underlying units); set by allocation overlay when available. */
  totalAssets?: string | null;
  totalAdapterAssetsUsd: number;
  idleAssets: string | null;
  idleAssetsUsd: number | null;
  vaultRiskScore: number;
  vaultRiskGrade: MarketRiskGrade;
  vaultAsset: { symbol: string; decimals: number } | null;
  adapters: V2AdapterRiskData[];
};

async function buildMarketRisk(
  market: BlueMarketData,
  supplyUsd: number | null | undefined,
  supplyAssets?: string | null
): Promise<V2MarketRiskData> {
  const baseFeedHints = getOracleFeedHintsFromMarket(market);

  const [oracleTimestampData, targetUtilization] = await Promise.all([
    getOracleTimestampData(
      market.oracleAddress ? (market.oracleAddress as Address) : null,
      baseFeedHints
    ),
    getIRMTargetUtilizationWithFallback(
      market.irmAddress ? (market.irmAddress as Address) : null
    ),
  ]);

  const computedScores = isMarketIdle(market)
    ? null
    : await computeBlueMarketRiskScores(
      market,
      oracleTimestampData,
      targetUtilization
    );

  const allocationAssets =
    supplyAssets ?? (market as unknown as { vaultSupplyAssets?: string | null }).vaultSupplyAssets ?? null;

  return {
    market,
    scores: computedScores,
    allocationUsd: supplyUsd ?? 0,
    allocationAssets,
    oracleTimestampData,
  };
}

function sumPositionSupplyAssetsUsd(
  positions: NonNullable<GraphAdapter['positions']>['items']
): number {
  if (!positions?.length) return 0;
  return positions.reduce((sum, p) => sum + (p?.state?.supplyAssetsUsd ?? 0), 0);
}

function capToBlueMarketData(cap: CapInfo): BlueMarketData | null {
  if (!cap.marketKey || !cap.marketParams) return null;
  const loan = cap.marketParams.loanAsset;
  const col = cap.marketParams.collateralAsset;
  if (!loan?.address || !col?.address) return null;

  let vaultSupplyAssets: string | null = null;
  try {
    const raw = BigInt(cap.allocation ?? '0');
    vaultSupplyAssets = raw > 0n ? raw.toString() : null;
  } catch {
    vaultSupplyAssets = null;
  }

  return asBlueMarketData({
    id: cap.marketKey,
    marketId: cap.marketKey,
    loanAsset: {
      address: loan.address,
      symbol: loan.symbol ?? 'Unknown',
      decimals: loan.decimals ?? 18,
    },
    collateralAsset: {
      address: col.address,
      symbol: col.symbol ?? 'Unknown',
      decimals: col.decimals ?? 18,
    },
    oracleAddress: cap.marketParams.oracleAddress ?? null,
    oracle: null,
    irmAddress: cap.marketParams.irmAddress ?? null,
    lltv: cap.marketParams.lltv ?? null,
    realizedBadDebt: null,
    // Without these USD totals the scorer reads a missing borrow as "no borrow"
    // and grades a heavily borrowed cap-only market as safest.
    state: cap.marketParams.state
      ? {
          supplyAssetsUsd: cap.marketParams.state.supplyAssetsUsd ?? null,
          borrowAssetsUsd: cap.marketParams.state.borrowAssetsUsd ?? null,
          collateralAssetsUsd: cap.marketParams.state.collateralAssetsUsd ?? null,
          liquidityAssets:
            cap.marketParams.state.liquidityAssets != null
              ? String(cap.marketParams.state.liquidityAssets)
              : null,
          liquidityAssetsUsd: cap.marketParams.state.liquidityAssetsUsd ?? null,
          utilization: cap.marketParams.state.utilization ?? null,
          supplyApy: cap.marketParams.state.supplyApy ?? null,
          borrowApy: cap.marketParams.state.borrowApy ?? null,
        }
      : null,
    vaultSupplyAssets,
    vaultSupplyAssetsUsd: null,
    vaultTotalAssetsUsd: null,
    marketTotalSupplyUsd: cap.marketParams.state?.supplyAssetsUsd ?? null,
  });
}

function marketCapsForAdapter(adapterAddress: string, caps: CapInfo[]): CapInfo[] {
  const addr = adapterAddress.toLowerCase();
  return caps.filter(
    (cap) =>
      isMarketCap(cap) &&
      isAllocatableMarketCap(cap) &&
      cap.adapterAddress?.toLowerCase() === addr &&
      Boolean(cap.marketKey)
  );
}

/** Per-market realized bad debt (lowercase market id → amount; absent = unknown). */
type BadDebtByMarket = ReadonlyMap<string, RealizedBadDebt>;

/** A cold liquidation scan of a busy market keeps going after this; a later refresh gets it. */
const BAD_DEBT_BUDGET_MS = 6_000;

async function loadBadDebtByMarket(
  chainId: number,
  markets: ReadonlyArray<{ marketId: string; loanAsset: { address: string; decimals: number } }>
): Promise<BadDebtByMarket> {
  const unique = new Map(markets.map((m) => [m.marketId.toLowerCase(), m]));
  const out = new Map<string, RealizedBadDebt>();
  await Promise.all(
    [...unique].map(async ([id, m]) => {
      const amount = await loadRealizedBadDebtAmount(chainId, m, BAD_DEBT_BUDGET_MS).catch(() => null);
      if (amount) out.set(id, amount);
    })
  );
  return out;
}

async function buildBlueAdapterMarketRisks(
  adapter: GraphAdapter,
  positions: NonNullable<GraphAdapter['positions']>['items'],
  caps: CapInfo[],
  badDebt: BadDebtByMarket
): Promise<V2MarketRiskData[]> {
  const adapterAddress = adapter.address;
  const adapterCaps = marketCapsForAdapter(adapterAddress, caps);

  const positionByKey = new Map<
    string,
    NonNullable<NonNullable<GraphAdapter['positions']>['items'][number]>
  >();
  for (const pos of positions) {
    if (!pos?.market) continue;
    const key = marketKeyFromGraphQL(pos.market)?.toLowerCase();
    if (key) positionByKey.set(key, pos);
  }

  const keys = new Set<string>();
  for (const cap of adapterCaps) {
    if (cap.marketKey) keys.add(cap.marketKey.toLowerCase());
  }
  for (const pos of positions) {
    if (!pos?.market) continue;
    const key = marketKeyFromGraphQL(pos.market)?.toLowerCase();
    if (key) keys.add(key);
  }

  const marketRisks: V2MarketRiskData[] = [];
  for (const key of keys) {
    const cap = adapterCaps.find((c) => c.marketKey?.toLowerCase() === key);
    const pos = positionByKey.get(key);

    let market: BlueMarketData | null = null;
    let supplyUsd = 0;
    let supplyAssets: string | null = null;

    if (pos?.market) {
      market = asBlueMarketData(pos.market);
      supplyUsd = pos.state?.supplyAssetsUsd ?? 0;
      supplyAssets = pos.state?.supplyAssets ?? null;
    } else if (cap) {
      market = capToBlueMarketData(cap);
      if (cap.allocation) {
        try {
          const raw = BigInt(cap.allocation);
          if (raw > 0n) supplyAssets = raw.toString();
        } catch {
          /* skip */
        }
      }
    }

    if (!market) continue;
    const debt = badDebt.get(key);
    if (debt) market = { ...market, realizedBadDebt: { usd: debt.usd } };

    const capFields = cap
      ? { absoluteCap: cap.absoluteCap, relativeCap: cap.relativeCap }
      : {};

    marketRisks.push({
      ...(await buildMarketRisk(market, supplyUsd, supplyAssets)),
      ...capFields,
    });
  }

  return marketRisks;
}

async function computeAdapterRisk(
  adapter: GraphAdapter,
  chainId: number,
  caps: CapInfo[],
  badDebt: BadDebtByMarket,
  usd: (raw: bigint) => number | null
): Promise<V2AdapterRiskData | null> {
  if (adapter.__typename === 'MetaMorphoAdapter') {
    return null;
  }

  if (isMorphoVaultV2Adapter(adapter)) {
    const underlying = mergeUnderlyingVaultInfo(adapter.innerVault);
    const adapterCap = caps.find(
      (c) =>
        c.adapterAddress?.toLowerCase() === adapter.address.toLowerCase() &&
        !c.marketKey &&
        !c.collateralAddress
    );
    return {
      adapterAddress: adapter.address,
      adapterType: 'MorphoVaultV2Adapter',
      adapterLabel: underlyingVaultLabel(underlying, UNDERLYING_VAULT_FALLBACK),
      allocationUsd: adapter.assetsUsd ?? 0,
      allocationAssets: adapter.assets != null ? String(adapter.assets) : null,
      markets: [],
      riskScore: 0,
      riskGrade: 'F',
      underlying,
      absoluteCap: adapterCap?.absoluteCap ?? null,
      relativeCap: adapterCap?.relativeCap ?? null,
    };
  }

  if (isMidnightAdapter(adapter)) {
    const adapterCap = caps.find((c) => isAdapterCap(c) && c.adapterAddress?.toLowerCase() === adapter.address.toLowerCase());
    return {
      adapterAddress: adapter.address,
      adapterType: MIDNIGHT_ADAPTER_TYPENAME,
      adapterLabel: MIDNIGHT_ADAPTER_LABEL,
      allocationUsd: adapter.assetsUsd ?? 0,
      allocationAssets: adapter.assets != null ? String(adapter.assets) : null,
      markets: [],
      riskScore: 0,
      riskGrade: 'F',
      midnight: await loadMidnightAdapterState(chainId, adapter.address, usd),
      absoluteCap: adapterCap?.absoluteCap ?? null,
      relativeCap: adapterCap?.relativeCap ?? null,
    };
  }

  const posItems = adapter.positions?.items ?? null;
  const allocationUsd =
    adapter.__typename === 'MorphoMarketV1Adapter' && posItems
      ? sumPositionSupplyAssetsUsd(posItems)
      : (adapter.assetsUsd ?? 0);

  if (adapter.__typename === 'MorphoMarketV1Adapter') {
    const positions = adapter.positions?.items?.filter(Boolean) ?? [];
    const marketRisks = await buildBlueAdapterMarketRisks(adapter, positions, caps, badDebt);
    const { weightedScore, grade } = computeWeightedRisk(marketRisks);

    return {
      adapterAddress: adapter.address,
      adapterType: 'MorphoMarketV1Adapter',
      adapterLabel: 'Morpho Market Adapter',
      allocationUsd,
      allocationAssets: adapter.assets != null ? String(adapter.assets) : null,
      riskScore: marketRisks.length > 0 ? weightedScore : 0,
      riskGrade: marketRisks.length > 0 ? grade : 'F',
      markets: marketRisks,
    };
  }

  return null;
}

function computeWeightedRisk(markets: V2MarketRiskData[]): { weightedScore: number; grade: MarketRiskGrade } {
  let weightedSum = 0;
  let totalWeight = 0;

  markets.forEach((m) => {
    if (m.scores && !isMarketIdle(m.market) && m.allocationUsd > 0) {
      weightedSum += m.scores.marketRiskScore * m.allocationUsd;
      totalWeight += m.allocationUsd;
    }
  });

  if (totalWeight === 0) {
    let scoreSum = 0;
    let scoreCount = 0;
    markets.forEach((m) => {
      if (m.scores && !isMarketIdle(m.market)) {
        scoreSum += m.scores.marketRiskScore;
        scoreCount += 1;
      }
    });
    const avgScore = scoreCount > 0 ? scoreSum / scoreCount : 0;
    return {
      weightedScore: avgScore,
      grade: getMarketRiskGrade(avgScore),
    };
  }

  const weightedScore = weightedSum / totalWeight;
  return {
    weightedScore,
    grade: getMarketRiskGrade(weightedScore),
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await unauthorizedUnlessAdmin(request);
  if (denied) return denied;
  const rateLimitMiddleware = createRateLimitMiddleware(
    RATE_LIMIT_REQUESTS_PER_MINUTE,
    MINUTE_MS
  );
  const rateLimitResult = rateLimitMiddleware(request);

  if (!rateLimitResult.allowed) {
    return NextResponse.json(
      { error: 'Rate limit exceeded. Please try again later.' },
      { status: 429, headers: rateLimitResult.headers }
    );
  }

  try {
    const { id } = await params;

    let address: string;
    if (isAddress(id)) {
      address = getAddress(id);
    } else {
      const cfg = getVaultByAddress(id);
      if (!cfg) {
        throw new AppError('Vault not found', 404, 'VAULT_NOT_FOUND');
      }
      address = getAddress(cfg.address);
    }

    const cfg = getVaultByAddress(address);
    if (!cfg) {
      throw new AppError('Vault not found in configuration', 404, 'VAULT_NOT_FOUND');
    }

    // Morpho REST (the vault snapshot is shared with the detail and governance routes).
    let snap: RestVaultSnapshot;
    try {
      snap = await loadRestVaultSnapshot(cfg.chainId ?? BASE_CHAIN_ID, address);
    } catch (error) {
      if (error instanceof MorphoRestError && error.status === 404) {
        throw new AppError('Vault not found in Morpho API', 404, 'VAULT_NOT_FOUND');
      }
      throw error;
    }
    const positionsByAdapter = await loadRiskPositions(snap);
    const data: GraphVaultResponse = {
      vault: {
        address: snap.address,
        totalAssetsUsd: snap.totalAssetsUsd,
        idleAssets: snap.idleAssets,
        idleAssetsUsd: snap.idleAssetsUsd,
        liquidityUsd: snap.liquidityUsd,
        asset: { symbol: snap.vault.asset.symbol ?? undefined, decimals: snap.vault.asset.decimals },
        adapters: {
          items: snap.adapters.map((a) => ({
            __typename: a.__typename,
            address: a.address,
            assetsUsd: a.assetsUsd,
            assets: a.assets,
            type: (a.__typename === 'MorphoMarketV1Adapter' ||
            a.__typename === 'MorphoVaultV2Adapter' ||
            a.__typename === MIDNIGHT_ADAPTER_TYPENAME
              ? a.__typename
              : 'Unknown') as AdapterType,
            innerVault: a.innerVault,
            positions:
              a.__typename === 'MorphoMarketV1Adapter'
                ? { items: (positionsByAdapter.get(a.address.toLowerCase()) ?? []) as unknown as NonNullable<GraphAdapter['positions']>['items'] }
                : null,
          })),
        },
        caps: { items: snap.caps },
      },
    };

    if (!data.vault) {
      throw new AppError('Vault not found in Morpho API', 404, 'VAULT_NOT_FOUND');
    }

    const capsRaw =
      data.vault.caps?.items
        ?.map(mapCap)
        .filter((c): c is CapInfo => c !== null) ?? [];
    const caps = await enrichMarketCapParams(capsRaw, cfg.chainId ?? BASE_CHAIN_ID);

    const adapters = data.vault.adapters?.items?.filter((a): a is GraphAdapter => Boolean(a)) ?? [];

    // Realized bad debt from Morpho REST liquidations (every market the risk tab scores).
    const badDebt = await loadBadDebtByMarket(cfg.chainId ?? BASE_CHAIN_ID, [
      ...[...snap.markets.values()].map((m) => ({
        marketId: m.marketId,
        loanAsset: { address: m.market.loan_token, decimals: m.loanToken.decimals },
      })),
      ...caps.flatMap((c) =>
        // Unknown loan decimals would misprice the debt: those markets stay unknown.
        c.marketKey && c.marketParams?.loanAsset?.address && c.marketParams.loanAsset.decimals != null
          ? [{ marketId: c.marketKey, loanAsset: { address: c.marketParams.loanAsset.address, decimals: c.marketParams.loanAsset.decimals } }]
          : []
      ),
    ]);

    const usd = (raw: bigint) =>
      snap.priceUsd === null ? null : rawToNumber(raw, snap.vault.asset.decimals) * snap.priceUsd;
    const adapterRisks = (
      await Promise.all(
        adapters.map((adapter) => computeAdapterRisk(adapter, cfg.chainId, caps, badDebt, usd))
      )
    ).filter((a): a is V2AdapterRiskData => a !== null);

    const strategyForScore = adapterRisks.filter((a) => a.adapterType === 'MorphoMarketV1Adapter');
    const totalAdapterAssetsUsd = adapterRisks.reduce(
      (sum, a) => sum + (a.allocationUsd ?? 0),
      0
    );
    const scoreWeightUsd = strategyForScore.reduce(
      (sum, a) => sum + (a.allocationUsd ?? 0),
      0
    );

    // Calculate weighted risk score in a single reduce pass
    const vaultWeightedSum = strategyForScore.reduce((sum, adapter) => {
      if (adapter.allocationUsd > 0) {
        return sum + adapter.riskScore * adapter.allocationUsd;
      }
      return sum;
    }, 0);

    const vaultRiskScore =
      scoreWeightUsd > 0 ? vaultWeightedSum / scoreWeightUsd : 0;

    const vaultAsset = data.vault?.asset
      ? { symbol: data.vault.asset.symbol ?? 'UNKNOWN', decimals: data.vault.asset.decimals ?? 18 }
      : null;

    const response: V2VaultRiskResponse = {
      vaultAddress: address,
      totalAdapterAssetsUsd,
      idleAssets:
        data.vault.idleAssets != null && data.vault.idleAssets !== undefined
          ? String(data.vault.idleAssets)
          : null,
      idleAssetsUsd: data.vault.idleAssetsUsd ?? null,
      vaultRiskScore,
      vaultRiskGrade: getMarketRiskGrade(vaultRiskScore),
      vaultAsset,
      adapters: adapterRisks,
    };

    let responsePayload: V2VaultRiskResponse = response;
    try {
      responsePayload = await overlayV2OnChainAllocations(
        address,
        response,
        data.vault.totalAssetsUsd ?? null
      );
    } catch (overlayError) {
      logger.warn('On-chain allocation overlay failed; returning GraphQL allocations', {
        vaultAddress: address,
        error: overlayError instanceof Error ? overlayError : new Error(String(overlayError)),
      });
    }

    const responseHeaders = mergeApiOnChainVaultHeaders(rateLimitResult.headers);

    return NextResponse.json(responsePayload, { headers: responseHeaders });
  } catch (error) {
    const { error: apiError, statusCode } = handleApiError(error, 'Failed to fetch vault v2 risk data');
    return NextResponse.json(apiError, { status: statusCode });
  }
}

