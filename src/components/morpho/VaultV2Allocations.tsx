'use client';

import Link from 'next/link';
import { useMemo, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Skeleton } from '@/components/ui/skeleton';
import { AlertTriangle, CheckCircle2, Loader2, Pencil } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useVaultV2Risk } from '@/lib/hooks/useVaultV2Risk';
import {
  useVaultV2Governance,
  vaultV2GovernanceQueryKey,
} from '@/lib/hooks/useVaultV2Governance';
import { useVaultWrite } from '@/lib/hooks/useVaultWrite';
import { TransactionButton } from '@/components/TransactionButton';
import { TxErrorBanner } from '@/components/TxErrorBanner';
import { TxPreviewDialog } from '@/components/morpho/TxPreviewDialog';
import { isBroadcastTxHash, isWalletRejection } from '@/lib/utils/wallet-error';
import { buildAllocationRebalancePreview } from '@/lib/morpho/tx-preview';
import type { TxPreview } from '@/lib/morpho/tx-preview';
import { queueVaultRebalanceInSafe } from '@/lib/safe/queue-vault-write-lazy';
import { getConnectorProvider } from '@/lib/wallet/connector-provider';
import {
  defaultAllocationDestination,
  eligibleSafeRolesForAddresses,
  canConfirmVaultWriteDestination,
  coerceVaultWriteDestination,
  walletCanSignAllocation,
  type VaultWriteDestination,
} from '@/lib/safe/vault-write-destination';
import { ALLOCATION_SAFE_ROLE, getSafeByRole, type SafeRole } from '@/lib/safe/config';
import { v2WriteConfigs } from '@/lib/onchain/vault-writes';
import type { Address, Hex } from 'viem';
import {
  getAddress,
  keccak256,
  parseUnits,
} from 'viem';
import {
  formatFullUSD,
  formatPercentage,
  formatRawTokenAmount,
} from '@/lib/format/number';
import { formatCapRelative } from '@/lib/morpho/v2-cap-format';
import {
  getTokenDisplayDecimals,
  resolveAssetDecimals,
} from '@/lib/format/asset-decimals';
import {
  allocationInputWidthCh,
  formatAllocationAmount,
  formatAllocationEditInput,
  formatAllocationEditInputExact,
  formatAllocationTableAmount,
  formatCapDisplayAmount,
  readMarketLiquidity,
  parseHumanTokenInput,
} from '@/lib/format/allocation-display';
import { formatLiquidityCell } from '@/components/morpho/FormatLiquidityCell';
import { usePersistedAllocationFilters } from '@/lib/hooks/usePersistedAllocationFilters';
import { cycleAllocationHeaderSort, type AllocationHeaderSortColumn } from '@/lib/allocation/allocation-filters';
import { clearAllocationFilters } from '@/lib/allocation/allocation-filters-storage';
import type { V2VaultRiskResponse } from '@/app/api/vaults/[id]/risk/route';
import type { VaultV2GovernanceResponse, CapInfo } from '@/app/api/vaults/[id]/governance/route';
import { isAdapterCap, isCollateralCap, isMarketCap } from '@/lib/morpho/cap-utils';
import { collectMorphoBlueMarketEntries } from '@/lib/morpho/v2-allocation-targets';
import { isMidnightAdapter } from '@/lib/morpho/midnight-adapter';
import { MidnightAdapterPanel } from '@/components/morpho/MidnightAdapterPanel';
import { isMorphoVaultV2Adapter } from '@/lib/morpho/vault-v2-adapter';
import {
  EMPTY_ADAPTER_DATA,
  encodeAdapterCapIdData,
  encodeCollateralCapIdData,
  encodeMarketCapIdData,
  encodeMarketParamsData,
  collateralAddressFromMarketData,
} from '@/lib/morpho/v2-id-data';
import {
  AllocationFilters,
  type AllocationFilterState,
} from '@/components/morpho/AllocationFilters';
import {
  applyPlanningDust,
  type DustRecipientChoice,
} from '@/lib/onchain/allocation-dust';
import {
  buildRebalanceMulticallData,
  buildCapIdStateMap,
  INSUFFICIENT_IDLE_FUNDING_ERROR,
  summarizeRebalanceFunding,
  deallocateAmountForRow,
  computeDeployableIdle,
  computeIdleTargetFromStrategyPlan,
  finalizeRebalancePlan,
  maxTargetFromIdleDeploy,
  minTargetFromLiquidity,
  percentInputToRaw,
  rawToPercentInput,
  remainingDeployableIdleAfterMax,
  rebalanceCallsFingerprint,
  simulateVaultRebalance,
  trimPlanToVaultTotal,
  validateRebalanceCapIds,
  type RebalancePlanRow,
} from '@/lib/onchain/v2-rebalance-plan';
import { vaultV2Abi } from '@/lib/onchain/abis';
import { BASE_CHAIN_ID } from '@/lib/constants';
import { useConnection, usePublicClient } from 'wagmi';
import { DustRecipientSelect } from '@/components/morpho/DustRecipientSelect';
import {
  curatorBlueMarketHref,
  curatorVaultHref,
  marketKeyFromGraphQL,
} from '@/lib/morpho/morpho-app-links';
import {
  AllocationPctIndicator,
  AllocationPill,
  AllocationTable,
  CuratorAllocationListHeader,
  CuratorAllocationListRow,
  getCuratorVisibleColumns,
  formatMarketPairLabel,
  formatLltvPill,
} from '@/components/morpho/AllocationListView';
import { VaultV2LiquidityAdapter } from '@/components/morpho/VaultV2LiquidityAdapter';
import {
  CuratorEmptyText,
  CuratorErrorText,
  CuratorPageHeader,
  CuratorPanel,
  CuratorSectionHeader,
  CuratorSegmented,
  CuratorSegmentedButton,
} from '@/components/morpho/CuratorChrome';

interface VaultV2AllocationsProps {
  vaultAddress: string;
  chainId: number;
  /** Preloaded governance (from parent). Contains caps/timelocks/etc. */
  preloadedData?: VaultV2GovernanceResponse | null;
  /** Preloaded risk data (adapters+markets+allocations). Optional. */
  preloadedRisk?: V2VaultRiskResponse | null;
  /** What users can withdraw now / total assets (raw units), for the Midnight low-cash warning. */
  vaultLiquidity?: string | null;
  vaultTotalAssets?: string | null;
}

function MorphoAllocationLink({
  href,
  className,
  children,
}: {
  href: string | null | undefined;
  className?: string;
  children: ReactNode;
}) {
  if (!href) {
    return <span className={className}>{children}</span>;
  }
  const linkClass =
    className ??
    'font-medium text-foreground underline-offset-2 transition-colors hover:text-blue-600 hover:underline dark:hover:text-blue-400';
  if (href.startsWith('/')) {
    return (
      <Link href={href} className={linkClass}>
        {children}
      </Link>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={linkClass}
    >
      {children}
    </a>
  );
}

function compareBigIntDesc(a: bigint, b: bigint): number {
  if (a === b) return 0;
  return a > b ? -1 : 1;
}

function compareBigIntAsc(a: bigint, b: bigint): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function compareNullableNumber(
  a: number | null | undefined,
  b: number | null | undefined,
  desc: boolean
): number {
  const av = a != null && Number.isFinite(a) ? a : desc ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  const bv = b != null && Number.isFinite(b) ? b : desc ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
  if (av === bv) return 0;
  return desc ? bv - av : av - bv;
}

function compareNullableBigInt(a: bigint | null, b: bigint | null, desc: boolean): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return desc ? compareBigIntDesc(a, b) : compareBigIntAsc(a, b);
}

/** Headroom under absolute and relative caps (if known). */
function hasRemainingCapacity(t: AllocTarget, totalRaw: bigint): boolean {
  if (t.isVaultIdle) return false;
  let hasHeadroom = false;
  if (t.absoluteCapRaw != null && t.absoluteCapRaw > t.displayAssets) {
    hasHeadroom = true;
  }
  if (t.relativeCapWad != null && totalRaw > BigInt(0)) {
    const wad = BigInt('1000000000000000000');
    const maxRel = (totalRaw * t.relativeCapWad) / wad;
    if (maxRel > t.displayAssets) hasHeadroom = true;
  }
  return hasHeadroom;
}

function formatEffRelCap(t: AllocTarget, isIdle: boolean): string {
  if (isIdle || t.relativeCapWad == null) return '—';
  return formatCapRelative(t.relativeCapWad.toString());
}

function formatRowAllocationCell(
  r: TargetRow,
  t: AllocTarget,
  filters: AllocationFilterState
): string {
  const raw = r.allocAssets != null ? BigInt(r.allocAssets) : t.displayAssets;
  if (filters.displayMode === 'percent') {
    return `${r.pct.toFixed(2)}%`;
  }
  return formatAllocationAmount(
    filters.amountUnit,
    r.allocated,
    raw,
    r.allocSymbol ?? t.symbol,
    r.allocDecimals
  );
}

function formatRowCapCell(
  t: AllocTarget,
  isIdle: boolean,
  filters: AllocationFilterState
): string {
  if (isIdle) return '—';
  if (filters.displayMode === 'percent' && t.relativeCapWad != null) {
    return formatCapRelative(t.relativeCapWad.toString());
  }
  return formatEffAbsCap(t, isIdle);
}

function formatEffAbsCap(
  t: AllocTarget,
  isIdle: boolean
): string {
  if (isIdle || t.absoluteCapRaw == null) return '—';
  return formatCapDisplayAmount(t.absoluteCapRaw, t.symbol, t.decimals);
}

/**
 * Map a display-space edit amount back to on-chain booked allocation(id).
 * Inputs show the same economic position as the Allocated column (incl. interest);
 * planning deltas still use booked so accrued interest is not treated as deployable cash.
 */
function displayInputToBookedTarget(parsedDisplay: bigint, t: AllocTarget): bigint {
  // Exact display match only — do not treat "same after 3dp USDC trim" as unchanged,
  // or sub-0.001 USDC (and similar) edits become no-ops.
  if (parsedDisplay === t.displayAssets) {
    return t.currentAssets;
  }
  const next = t.currentAssets + (parsedDisplay - t.displayAssets);
  return next < 0n ? 0n : next;
}

/** Inverse: booked planning target → display-space value for the edit input / Allocated column. */
function bookedTargetToDisplayInput(bookedTarget: bigint, t: AllocTarget): bigint {
  if (bookedTarget === t.currentAssets) return t.displayAssets;
  const next = t.displayAssets + (bookedTarget - t.currentAssets);
  return next < 0n ? 0n : next;
}

function resolveTargetAssetsFromInput(
  targetIdx: number,
  rawInput: string,
  inputMode: InputMode,
  targets: AllocTarget[],
  totalRaw: bigint
): { assets: bigint; error: string | null; displayTarget?: bigint } {
  const t = targets[targetIdx];
  const v = rawInput.trim();
  if (!v) {
    return { assets: t.currentAssets, error: null };
  }
  if (inputMode === 'percentage') {
    // Switching to % mode writes each row as a 2-dp percent, rounded down. An
    // untouched row must resolve back to its booked amount, or every row
    // becomes a small phantom deallocation in the multicall.
    if (v === rawToPercentInput(t.currentAssets, totalRaw)) {
      return { assets: t.currentAssets, error: null };
    }
    const parsed = percentInputToRaw(v, totalRaw);
    if (parsed.error) {
      return { assets: t.currentAssets, error: `Invalid percentage for ${t.label}` };
    }
    // % mode is of planningTotalRaw (Σ booked). Treat as absolute booked target.
    return { assets: parsed.assets, error: null };
  }
  try {
    const parsedDisplay = parseHumanTokenInput(v, t.symbol, t.decimals);
    if (parsedDisplay < 0n) {
      return { assets: t.currentAssets, error: `Negative amount for ${t.label}` };
    }
    const assets = displayInputToBookedTarget(parsedDisplay, t);
    // A booked target of 0 cannot say how much of the accrued interest to keep;
    // carry the typed position so the deallocation withdraws down to it.
    if (assets === 0n && !t.isVaultIdle && t.currentAssets > 0n) {
      return { assets, error: null, displayTarget: parsedDisplay };
    }
    return { assets, error: null };
  } catch {
    return { assets: t.currentAssets, error: `Invalid number for ${t.label}` };
  }
}

function formatOrDash(value: number | null | undefined): string {
  return value != null && Number.isFinite(value) ? formatPercentage(value, 2) : '—';
}

function scalePercent(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return value * 100;
}

type AdapterType = 'MorphoMarketV1Adapter' | string;

/** One allocation target that can be individually allocated/deallocated. */
interface AllocTarget {
  label: string;
  adapterAddress: string;
  adapterType: AdapterType;
  /** ABI-encoded data param for allocate/deallocate (encoded market params). */
  data: Hex;
  /** keccak256(data) — the primary cap id used by the vault. */
  capIdHash: Hex;
  /** On-chain booked allocation(id) — write planning baseline. */
  currentAssets: bigint;
  /** Economic position incl. accrued market interest — UI display. */
  displayAssets: bigint;
  /** Adapter position read on-chain; null when display is an indexer fallback. */
  liveAssets: bigint | null;
  currentUsd: number;
  decimals: number;
  symbol: string;
  /** Vault cash not deployed to a strategy adapter — rebalanced via adapter dealloc/alloc. */
  isVaultIdle?: boolean;
  /** MorphoVaultV2Adapter target (deposits into another Vault V2). */
  isUnderlyingVault?: boolean;
  /** Absolute cap in raw token units (null when unknown). */
  absoluteCapRaw: bigint | null;
  /** Relative cap as WAD (1e18 = 100%). Null when unknown. */
  relativeCapWad: bigint | null;
}

function mapResultsToPlanRows(
  results: ReadonlyArray<{
    target: AllocTarget;
    assets: bigint;
    current: bigint;
    displayTarget?: bigint;
  }>
): RebalancePlanRow[] {
  return results.map((r) => ({
    target: {
      label: r.target.label,
      adapterAddress: r.target.adapterAddress,
      data: r.target.data,
      capIdHash: r.target.capIdHash,
      isVaultIdle: r.target.isVaultIdle,
      absoluteCapRaw: r.target.absoluteCapRaw,
      relativeCapWad: r.target.relativeCapWad,
      symbol: r.target.symbol,
      decimals: r.target.decimals,
      displayAssets: r.target.displayAssets,
      liveAssets: r.target.liveAssets,
      collateralAddress: collateralAddressFromMarketData(r.target.data),
    },
    assets: r.assets,
    current: r.current,
    ...(r.displayTarget != null ? { displayTarget: r.displayTarget } : {}),
  }));
}

type InputMode = 'tokens' | 'percentage';

function parseBigIntOrNull(s: string | number | null | undefined): bigint | null {
  if (s == null) return null;
  try {
    return typeof s === 'bigint' ? s : BigInt(typeof s === 'number' ? Math.floor(s).toString() : s.toString());
  } catch {
    return null;
  }
}

/** Idle cash held in the vault contract (not routed through an adapter). */
type TargetRow = {
  kind: 'target';
  targetIdx: number;
  market: string;
  morphoHref: string | null;
  isIdle: boolean;
  isMorphoBlue: boolean;
  supplyApy: number | null;
  borrowApy: number | null;
  utilization: number | null;
  /** Market liquidity in USD (Blue market depth). */
  liquidity: number | null;
  /** Market withdrawable liquidity in raw token units. */
  liquidityAssets: string | null;
  tvlUsd: number | null;
  tvlAssets: string | null;
  allocated: number;
  pct: number;
  allocAssets: string | null;
  allocDecimals: number;
  allocSymbol: string | null;
  /** Morpho Blue LLTV (WAD string from GraphQL). Null for idle row. */
  lltv: string | number | null;
  collateralSymbol: string | null;
  loanSymbol: string | null;
  /** For filtering */
  searchHaystack: string;
};

type RowType = TargetRow;

type AllocationSection = 'idle' | 'vault' | 'blue';

const ALLOCATION_SECTIONS: { key: AllocationSection; title: string }[] = [
  { key: 'idle', title: 'Idle' },
  { key: 'vault', title: 'Morpho Vault V2' },
  { key: 'blue', title: 'Morpho Blue Market' },
];

function rowSection(_r: TargetRow, t: AllocTarget): AllocationSection {
  if (t.isVaultIdle) return 'idle';
  if (t.isUnderlyingVault || isMorphoVaultV2Adapter(t)) return 'vault';
  return 'blue';
}

/** Before amount in display space for the rebalance preview (undefined for idle). */
function displayBefore(r: RebalancePlanRow): bigint | undefined {
  return r.target.isVaultIdle ? undefined : r.target.displayAssets;
}

/** After amount in display space: the display position moved by the booked delta. */
function displayAfter(r: RebalancePlanRow): bigint | undefined {
  if (r.target.isVaultIdle || r.target.displayAssets == null) return undefined;
  const next = r.target.displayAssets + (r.assets - r.current);
  return next > 0n ? next : 0n;
}

export function VaultV2Allocations({
  vaultAddress,
  chainId,
  preloadedData,
  preloadedRisk,
  vaultLiquidity,
  vaultTotalAssets,
}: VaultV2AllocationsProps) {
  const queryClient = useQueryClient();
  const {
    data: fetchedRisk,
    isLoading,
    error,
    refetch: refetchRisk,
  } = useVaultV2Risk(vaultAddress, { initialData: preloadedRisk ?? undefined });
  const {
    data: fetchedGov,
    isLoading: govLoading,
    error: govError,
    refetch: refetchGov,
  } = useVaultV2Governance(vaultAddress, { initialData: preloadedData ?? undefined });
  const risk = fetchedRisk ?? preloadedRisk;
  const governance = fetchedGov ?? preloadedData;
  const capsUnavailable = !governance && govLoading;

  const capByIdHash = useMemo(() => {
    const map = new Map<string, CapInfo>();
    for (const cap of governance?.caps ?? []) {
      // Build idHash for each cap based on its kind.
      if (isAdapterCap(cap) && cap.adapterAddress) {
        const h = keccak256(encodeAdapterCapIdData(cap.adapterAddress));
        map.set(h.toLowerCase(), cap);
      }
      if (isCollateralCap(cap) && cap.collateralAddress) {
        const h = keccak256(encodeCollateralCapIdData(cap.collateralAddress));
        map.set(h.toLowerCase(), cap);
      }
      if (isMarketCap(cap) && cap.adapterAddress && cap.marketParams) {
        const h = keccak256(encodeMarketCapIdData(cap.adapterAddress, cap.marketParams));
        map.set(h.toLowerCase(), cap);
      }
      if (isMarketCap(cap) && cap.marketKey) {
        // MarketV1CapData id = keccak256(MarketParams tuple) — cannot rebuild
        // without full market params. We instead key by marketKey for lookup.
        map.set(cap.marketKey.toLowerCase(), cap);
      }
    }
    return map;
  }, [governance]);

  /** Lookup caps for a target. Prefers exact idHash, then falls back by address/marketKey. */
  const capsForTarget = useCallback(
    (t: AllocTarget, marketKey?: string): CapInfo | null => {
      if (t.isVaultIdle) return null;
      const byHash = capByIdHash.get(t.capIdHash.toLowerCase());
      if (byHash) return byHash;
      if (marketKey) {
        const byMarket = capByIdHash.get(marketKey.toLowerCase());
        if (byMarket) return byMarket;
      }
      return null;
    },
    [capByIdHash]
  );

  const { rows, totalUsd, targets, planningTotalRaw, chainTotalRaw, vaultDecimals, vaultDisplayDecimals, vaultSymbol } =
    useMemo(() => {
    if (!risk) {
      return {
        rows: [] as RowType[],
        totalUsd: 0,
        targets: [] as AllocTarget[],
        planningTotalRaw: BigInt(0),
        chainTotalRaw: BigInt(0),
        vaultDecimals: 18,
        vaultDisplayDecimals: 6,
        vaultSymbol: '',
      };
    }

    const idleUsd = risk.idleAssetsUsd ?? 0;
    let idleRaw = BigInt(0);
    if (risk.idleAssets) {
      try {
        idleRaw = BigInt(risk.idleAssets);
      } catch {
        /* ignore */
      }
    }

    const totalUsd = (risk.totalAdapterAssetsUsd ?? 0) + idleUsd;
    const vaultRefUsd = totalUsd;
    let vaultRefRaw = idleRaw;
    const va = risk.vaultAsset;
    const dec = resolveAssetDecimals(va?.symbol, va?.decimals);
    const displayDec = getTokenDisplayDecimals(va?.symbol, dec);
    const sym = va?.symbol ?? '';
    const adapterList = (risk.adapters ?? []).slice().sort((a, b) => (b.allocationUsd ?? 0) - (a.allocationUsd ?? 0));

    const rows: RowType[] = [];
    const targets: AllocTarget[] = [];
    let totalRaw = BigInt(0);

    for (const adapter of adapterList) {
      // Read-only panel below the list: `allocate` reverts for Midnight, so it is never a target.
      if (isMidnightAdapter(adapter)) continue;
      if (isMorphoVaultV2Adapter(adapter)) {
        const underlying = adapter.underlying;
        const underlyingAddress = underlying?.address ?? null;
        const label =
          adapter.adapterLabel ||
          underlying?.name ||
          underlying?.symbol ||
          'Underlying vault';
        let displayAssets = BigInt(0);
        if (adapter.allocationAssets) {
          try { displayAssets = BigInt(adapter.allocationAssets); } catch { /* */ }
        }
        let bookedAssets = displayAssets;
        if (adapter.bookedAllocationAssets != null) {
          try { bookedAssets = BigInt(adapter.bookedAllocationAssets); } catch { /* keep display */ }
        }
        totalRaw += displayAssets;
        vaultRefRaw += displayAssets;
        const liveAssets = parseBigIntOrNull(adapter.liveAllocationAssets);
        const capIdData = encodeAdapterCapIdData(adapter.adapterAddress);
        const idHash = keccak256(capIdData);
        const underlyingLiq = underlying?.liquidityUsd ?? null;
        const underlyingLiqAssets = underlying?.liquidity ?? null;
        const tIdx = targets.length;
        targets.push({
          label,
          adapterAddress: adapter.adapterAddress,
          adapterType: adapter.adapterType,
          data: EMPTY_ADAPTER_DATA,
          capIdHash: idHash,
          currentAssets: bookedAssets,
          displayAssets,
          liveAssets,
          currentUsd: adapter.allocationUsd,
          decimals: dec,
          symbol: sym,
          isUnderlyingVault: true,
          absoluteCapRaw: null,
          relativeCapWad: null,
        });
        const mktPct = totalUsd > 0 ? (adapter.allocationUsd / totalUsd) * 100 : 0;
        rows.push({
          kind: 'target',
          targetIdx: tIdx,
          market: label,
          morphoHref: curatorVaultHref(underlyingAddress),
          isIdle: false,
          isMorphoBlue: false,
          supplyApy: underlying?.avgNetApy ?? underlying?.netApy ?? null,
          borrowApy: null,
          utilization: null,
          liquidity: underlyingLiq,
          liquidityAssets: underlyingLiqAssets,
          tvlUsd: null,
          tvlAssets: null,
          allocated: adapter.allocationUsd,
          pct: mktPct,
          allocAssets: adapter.allocationAssets,
          allocDecimals: dec,
          allocSymbol: sym,
          lltv: null,
          collateralSymbol: null,
          loanSymbol: null,
          searchHaystack: `${label} underlying vault`.toLowerCase(),
        });
        continue;
      }

      const marketEntries = collectMorphoBlueMarketEntries(adapter, governance);
      for (const entry of marketEntries) {
        const m = entry.market;
        const col = m.collateralAsset?.symbol;
        const loan = m.loanAsset?.symbol;
        const label = formatMarketPairLabel(col, loan);
        const allocAssets = entry.allocationAssets;
        const allocDec = m.loanAsset?.decimals ?? dec;
        const allocSym = m.loanAsset?.symbol ?? sym;
        const mktPct = totalUsd > 0 ? (entry.allocationUsd / totalUsd) * 100 : 0;

        const marketLiquidity = readMarketLiquidity(
          'state' in m ? m.state : undefined,
          vaultRefUsd,
          vaultRefRaw
        );

        let displayAssets = BigInt(0);
        if (allocAssets) { try { displayAssets = BigInt(allocAssets); } catch { /* */ } }
        let bookedAssets = displayAssets;
        if (entry.bookedAllocationAssets != null) {
          try {
            bookedAssets = BigInt(entry.bookedAllocationAssets);
          } catch {
            /* keep display */
          }
        }
        totalRaw += displayAssets;
        vaultRefRaw += displayAssets;

        const liveAssets = parseBigIntOrNull(entry.liveAllocationAssets);
        const data = encodeMarketParamsData(m);
        const capIdData = encodeMarketCapIdData(adapter.adapterAddress, m);
        const idHash = keccak256(capIdData);
        const marketKey = entry.marketKey;

        const tIdx = targets.length;
        targets.push({
          label,
          adapterAddress: adapter.adapterAddress,
          adapterType: adapter.adapterType,
          data,
          capIdHash: idHash,
          currentAssets: bookedAssets,
          displayAssets,
          liveAssets,
          currentUsd: entry.allocationUsd,
          decimals: allocDec,
          symbol: allocSym,
          absoluteCapRaw: null,
          relativeCapWad: null,
        });

        rows.push({
          kind: 'target',
          targetIdx: tIdx,
          market: label,
          morphoHref: curatorBlueMarketHref(
            marketKey,
            chainId,
            `/vault/${vaultAddress}/allocation`
          ),
          isIdle: false,
          isMorphoBlue: true,
          supplyApy: m.state?.supplyApy ?? null,
          borrowApy: m.state?.borrowApy ?? null,
          utilization: m.state?.utilization ?? null,
          liquidity: marketLiquidity.usd,
          liquidityAssets: marketLiquidity.assets,
          tvlUsd: null,
          tvlAssets: null,
          allocated: entry.allocationUsd,
          pct: mktPct,
          allocAssets,
          allocDecimals: allocDec,
          allocSymbol: allocSym,
          lltv: m.lltv ?? null,
          collateralSymbol: col ?? null,
          loanSymbol: loan ?? null,
          searchHaystack: `${label} ${allocSym ?? ''} ${formatLltvPill(m.lltv ?? null) ?? ''} morpho blue`.toLowerCase(),
        });
      }
    }

    const idlePct = totalUsd > 0 ? (idleUsd / totalUsd) * 100 : 0;
    const idleTIdx = targets.length;
    totalRaw += idleRaw;

    targets.push({
      label: 'Idle',
      adapterAddress: '0x0000000000000000000000000000000000000000',
      adapterType: 'Idle',
      data: '0x' as Hex,
      capIdHash: '0x0000000000000000000000000000000000000000000000000000000000000000' as Hex,
      currentAssets: idleRaw,
      displayAssets: idleRaw,
      liveAssets: null,
      currentUsd: idleUsd,
      decimals: dec,
      symbol: sym,
      isVaultIdle: true,
      absoluteCapRaw: null,
      relativeCapWad: null,
    });

    rows.push({
      kind: 'target',
      targetIdx: idleTIdx,
      market: 'Idle',
      morphoHref: null,
      isIdle: true,
      isMorphoBlue: false,
      supplyApy: null,
      borrowApy: null,
      utilization: null,
      liquidity: null,
      liquidityAssets: null,
      tvlUsd: null,
      tvlAssets: null,
      allocated: idleUsd,
      pct: idlePct,
      allocAssets: risk.idleAssets ?? null,
      allocDecimals: dec,
      allocSymbol: sym,
      lltv: null,
      collateralSymbol: sym || null,
      loanSymbol: null,
      searchHaystack: 'idle',
    });

    let chainTotalRaw = totalRaw;
    if (risk.totalAssets) {
      try {
        chainTotalRaw = BigInt(risk.totalAssets);
      } catch {
        /* keep sum of display + idle */
      }
    }
    // Planning / Max / Idle edits use booked strategy rows + GraphQL idle — NOT
    // totalAssets (accrual residual would show as phantom Idle after Max).
    // Relative caps still use chainTotalRaw (= on-chain totalAssets).
    const planningTotalRaw = targets.reduce(
      (sum, t) => sum + t.currentAssets,
      BigInt(0)
    );

    return {
      rows,
      totalUsd,
      targets,
      planningTotalRaw,
      chainTotalRaw,
      vaultDecimals: dec,
      vaultDisplayDecimals: displayDec,
      vaultSymbol: sym,
    };
  }, [risk, governance, chainId, vaultAddress]);

  // Attach caps to each target now that `targets` and `capByIdHash` are known.
  const targetsWithCaps: AllocTarget[] = useMemo(() => {
    return targets.map((t) => {
      if (t.isVaultIdle) {
        return { ...t, absoluteCapRaw: null, relativeCapWad: null };
      }
      const marketKey =
        !t.isVaultIdle
          ? (() => {
              const matched = (risk?.adapters ?? [])
                .flatMap((a) => a.markets ?? [])
                .find((m) => {
                  if (!m.market) return false;
                  const data = encodeMarketParamsData(m.market);
                  return data.toLowerCase() === t.data.toLowerCase();
                });
              if (matched?.market) {
                return marketKeyFromGraphQL(matched.market) ?? undefined;
              }
              const capMatch = (governance?.caps ?? []).find(
                (c) =>
                  isMarketCap(c) &&
                  c.adapterAddress?.toLowerCase() === t.adapterAddress.toLowerCase() &&
                  c.marketParams &&
                  encodeMarketParamsData(c.marketParams).toLowerCase() ===
                    t.data.toLowerCase()
              );
              return capMatch?.marketKey ?? undefined;
            })()
          : undefined;
      const cap = capsForTarget(t, marketKey);
      return {
        ...t,
        absoluteCapRaw: cap ? parseBigIntOrNull(cap.absoluteCap) : null,
        relativeCapWad: cap ? parseBigIntOrNull(cap.relativeCap) : null,
      };
    });
  }, [targets, capsForTarget, risk?.adapters, governance?.caps]);

  const targetsWithCapsRef = useRef(targetsWithCaps);
  targetsWithCapsRef.current = targetsWithCaps;

  const [editing, setEditing] = useState(false);
  const [refreshingForEdit, setRefreshingForEdit] = useState(false);
  const [editGeneration, setEditGeneration] = useState(0);
  const [rebalanceRefreshError, setRebalanceRefreshError] = useState<string | null>(null);
  const [inputMode, setInputMode] = useState<InputMode>('tokens');
  const [inputValues, setInputValues] = useState<string[]>([]);
  const [submitError, setSubmitError] = useState<unknown>(null);
  const [filters, setFilters] = usePersistedAllocationFilters(vaultAddress);
  const onSortColumn = useCallback(
    (column: AllocationHeaderSortColumn) => {
      setFilters((f) => ({
        ...f,
        sort: cycleAllocationHeaderSort(f.sort, column),
      }));
    },
    [setFilters]
  );
  /** Where unallocated remainder goes: 'auto' = implicit Idle, or a target index. */
  const [dustRecipientKey, setDustRecipientKey] = useState<DustRecipientChoice>('auto');
  const [rebalancePreviewOpen, setRebalancePreviewOpen] = useState(false);
  const [preparingPreview, setPreparingPreview] = useState(false);
  const [queueingSafe, setQueueingSafe] = useState(false);
  const [queueSafeError, setQueueSafeError] = useState<string | null>(null);
  const [writeDestination, setWriteDestination] = useState<VaultWriteDestination>(() =>
    defaultAllocationDestination(governance?.allocators, undefined)
  );
  const [preparedSubmit, setPreparedSubmit] = useState<{
    rows: RebalancePlanRow[];
    preview: TxPreview;
  } | null>(null);
  const multicallWrite = useVaultWrite({ chainId: chainId ?? BASE_CHAIN_ID });
  const resetMulticallWrite = multicallWrite.reset;
  const publicClient = usePublicClient({ chainId: chainId ?? BASE_CHAIN_ID });
  const { address: walletAddress, isConnected, connector } = useConnection();
  const router = useRouter();

  const walletCanAllocate = walletCanSignAllocation(walletAddress, governance?.allocators);
  const walletReady = isConnected && walletCanAllocate;
  const allocationWalletHint = !isConnected
    ? 'Connect your wallet in the top bar to sign directly with your EOA.'
    : !walletCanAllocate
      ? 'Connected wallet is not an on-chain allocator for this vault — switch to an allocator EOA or queue to a Safe.'
      : undefined;
  const eligibleAllocatorSafes = useMemo(
    () => eligibleSafeRolesForAddresses(governance?.allocators),
    [governance?.allocators]
  );

  useEffect(() => {
    if (!multicallWrite.isSuccess) return;
    void (async () => {
      await Promise.all([
        queryClient.refetchQueries({ queryKey: ['vault-v2-risk', vaultAddress] }),
        queryClient.refetchQueries({ queryKey: vaultV2GovernanceQueryKey(vaultAddress) }),
        queryClient.refetchQueries({ queryKey: ['vault', vaultAddress] }),
      ]);
      setEditing(false);
      setInputValues([]);
      setSubmitError(null);
      setRebalancePreviewOpen(false);
      setPreparedSubmit(null);
      resetMulticallWrite();
    })();
  }, [multicallWrite.isSuccess, queryClient, vaultAddress, resetMulticallWrite]);

  const beginRebalance = useCallback(async () => {
    setRefreshingForEdit(true);
    setSubmitError(null);
    setRebalanceRefreshError(null);
    try {
      const [riskResult, govResult] = await Promise.all([refetchRisk(), refetchGov()]);
      const formatErr = (error: unknown) =>
        error instanceof Error ? error.message : 'Unknown error';

      if (riskResult.isError && !fetchedRisk && !preloadedRisk) {
        setRebalanceRefreshError(`Could not load allocations: ${formatErr(riskResult.error)}`);
        return;
      }

      const warnings: string[] = [];
      if (riskResult.isError) {
        warnings.push(`allocations (${formatErr(riskResult.error)})`);
      }
      if (govResult.isError) {
        warnings.push(`governance caps (${formatErr(govResult.error)})`);
      }
      if (warnings.length > 0) {
        setSubmitError(`Could not refresh ${warnings.join(' and ')}. Edit mode uses last loaded data.`);
      }

      setEditGeneration((g) => g + 1);
    } finally {
      setRefreshingForEdit(false);
    }
  }, [refetchRisk, refetchGov, fetchedRisk, preloadedRisk]);

  useEffect(() => {
    if (editGeneration === 0) return;

    const caps = targetsWithCapsRef.current;
    setInputMode('tokens');
    // Prefill with full-precision display amounts (same economic position as Allocated).
    // resolveTargetAssetsFromInput maps display → booked so unchanged rows are no-ops.
    setInputValues(
      caps.map((t) =>
        formatAllocationEditInputExact(t.displayAssets, t.symbol, t.decimals, false)
      )
    );
    setDustRecipientKey('auto');
    setPreparedSubmit(null);
    setEditing(true);
  }, [editGeneration]);

  const cancelEditing = useCallback(() => {
    setEditing(false);
    setInputValues([]);
    setSubmitError(null);
    setRebalanceRefreshError(null);
    setPreparedSubmit(null);
    multicallWrite.reset();
  }, [multicallWrite]);

  const updateInput = useCallback((idx: number, val: string) => {
    setSubmitError(null);
    setInputValues((prev) => prev.map((v, i) => (i === idx ? val : v)));
  }, []);

  const parseInputToRaw = useCallback(
    (idx: number, val: string): bigint => {
      return resolveTargetAssetsFromInput(
        idx,
        val,
        inputMode,
        targetsWithCaps,
        planningTotalRaw
      ).assets;
    },
    [inputMode, targetsWithCaps, planningTotalRaw]
  );

  const formatRawAsInput = useCallback(
    (raw: bigint, t: AllocTarget): string => {
      if (inputMode === 'percentage') {
        return rawToPercentInput(raw, planningTotalRaw);
      }
      return formatAllocationEditInput(raw, t.symbol, t.decimals);
    },
    [inputMode, planningTotalRaw]
  );

  const switchInputMode = useCallback(
    (mode: InputMode) => {
      setInputValues((prev) => {
        const values =
          prev.length === targetsWithCaps.length ? prev : targetsWithCaps.map(() => '');
        const resolvedAssets = targetsWithCaps.map((t, i) =>
          resolveTargetAssetsFromInput(
            i,
            values[i] ?? '',
            inputMode,
            targetsWithCaps,
            planningTotalRaw
          ).assets
        );
        if (mode === 'percentage') {
          return resolvedAssets.map((raw) => rawToPercentInput(raw, planningTotalRaw));
        }
        return resolvedAssets.map((raw, i) => {
          const t = targetsWithCaps[i]!;
          // Keep showing display-space amounts (unchanged booked → display).
          const displaySpace = bookedTargetToDisplayInput(raw, t);
          return formatAllocationEditInputExact(displaySpace, t.symbol, t.decimals, false);
        });
      });
      setInputMode(mode);
      setSubmitError(null);
    },
    [inputMode, targetsWithCaps, planningTotalRaw]
  );

  const setRowMin = useCallback(
    (targetIdx: number, liquidityAssetsRaw: string | null) => {
      setSubmitError(null);
      setInputValues((prev) => {
        const values = prev.length === targetsWithCaps.length ? [...prev] : targetsWithCaps.map(() => '');
        const t = targetsWithCaps[targetIdx];
        if (!t) return values;

        const resolveRowAssets = (idx: number, vals: string[]): bigint =>
          resolveTargetAssetsFromInput(
            idx,
            vals[idx] ?? '',
            inputMode,
            targetsWithCaps,
            planningTotalRaw
          ).assets;

        let liquidity: bigint | null = null;
        if (liquidityAssetsRaw != null && liquidityAssetsRaw !== '') {
          try {
            liquidity = BigInt(liquidityAssetsRaw);
          } catch {
            liquidity = null;
          }
        }

        const minBooked = t.isVaultIdle
          ? BigInt(0)
          : minTargetFromLiquidity(t.currentAssets, liquidity);
        // With a live position read, Min works in live space so it can withdraw
        // accrued interest too (fully liquid → 0). Booked space would always
        // leave that interest behind.
        const minDisplay =
          !t.isVaultIdle && t.liveAssets != null && liquidity != null
            ? minTargetFromLiquidity(t.liveAssets, liquidity)
            : bookedTargetToDisplayInput(minBooked, t);

        if (inputMode === 'percentage') {
          values[targetIdx] = rawToPercentInput(minBooked, planningTotalRaw);
        } else {
          values[targetIdx] = formatAllocationEditInputExact(
            minDisplay,
            t.symbol,
            t.decimals,
            false
          );
        }

        const idleIdx = targetsWithCaps.findIndex((row) => row.isVaultIdle);
        if (idleIdx >= 0 && targetIdx !== idleIdx) {
          // Freed booked amount returns to Idle (deployable basis).
          const freed =
            t.currentAssets > minBooked ? t.currentAssets - minBooked : BigInt(0);
          const deployableWithoutThis = computeDeployableIdle(
            targetsWithCaps.map((row) => ({
              isVaultIdle: row.isVaultIdle,
              currentAssets: row.currentAssets,
            })),
            (idx) => resolveRowAssets(idx, values),
            targetIdx
          );
          // deployableWithoutThis = idle + frees on other rows (this row excluded).
          const idleFinalBooked = deployableWithoutThis + freed;
          const idleRow = targetsWithCaps[idleIdx]!;
          const idleFinalDisplay = bookedTargetToDisplayInput(idleFinalBooked, idleRow);

          if (inputMode === 'percentage') {
            values[idleIdx] = rawToPercentInput(idleFinalBooked, planningTotalRaw);
          } else {
            values[idleIdx] = formatAllocationEditInputExact(
              idleFinalDisplay,
              idleRow.symbol,
              idleRow.decimals,
              false
            );
          }
        }

        return values;
      });
    },
    [inputMode, targetsWithCaps, planningTotalRaw]
  );

  const setRowMax = useCallback(
    (targetIdx: number) => {
      const t = targetsWithCaps[targetIdx];
      if (!t) return;

      const resolveRowAssets = (idx: number, values: string[]): bigint =>
        resolveTargetAssetsFromInput(
          idx,
          values[idx] ?? '',
          inputMode,
          targetsWithCaps,
          planningTotalRaw
        ).assets;

      const idleIdx = targetsWithCaps.findIndex((row) => row.isVaultIdle);

      setInputValues((prev) => {
        const values = prev.length === targetsWithCaps.length ? [...prev] : targetsWithCaps.map(() => '');

        const deployableIdle = computeDeployableIdle(
          targetsWithCaps.map((row) => ({
            isVaultIdle: row.isVaultIdle,
            currentAssets: row.currentAssets,
          })),
          (idx) => resolveRowAssets(idx, values),
          targetIdx
        );

        if (t.isVaultIdle) {
          // Max Idle = all remaining after strategy booked plans (planning basis).
          const idleTarget = computeIdleTargetFromStrategyPlan(
            planningTotalRaw,
            targetsWithCaps.map((row) => ({ isVaultIdle: row.isVaultIdle })),
            (idx) => resolveRowAssets(idx, values)
          );
          if (inputMode === 'percentage') {
            values[targetIdx] = rawToPercentInput(idleTarget, planningTotalRaw);
          } else {
            values[targetIdx] = formatAllocationEditInputExact(
              bookedTargetToDisplayInput(idleTarget, t),
              t.symbol,
              t.decimals,
              false
            );
          }
          return values;
        }

        // Cap math uses on-chain totalAssets; funding uses deployable idle.
        const maxTarget = maxTargetFromIdleDeploy(
          t.currentAssets,
          t,
          chainTotalRaw,
          deployableIdle,
          t.displayAssets
        );

        if (inputMode === 'percentage') {
          values[targetIdx] = rawToPercentInput(maxTarget, planningTotalRaw);
        } else {
          values[targetIdx] = formatAllocationEditInputExact(
            bookedTargetToDisplayInput(maxTarget, t),
            t.symbol,
            t.decimals,
            false
          );
        }

        if (idleIdx >= 0) {
          const nextValues = [...values];
          const idleTarget = remainingDeployableIdleAfterMax(
            t.currentAssets,
            maxTarget,
            deployableIdle
          );
          if (inputMode === 'percentage') {
            nextValues[idleIdx] = rawToPercentInput(idleTarget, planningTotalRaw);
          } else {
            const idleRow = targetsWithCaps[idleIdx]!;
            nextValues[idleIdx] = formatAllocationEditInputExact(
              bookedTargetToDisplayInput(idleTarget, idleRow),
              idleRow.symbol,
              idleRow.decimals,
              false
            );
          }
          return nextValues;
        }

        return values;
      });
    },
    [inputMode, targetsWithCaps, planningTotalRaw, chainTotalRaw]
  );

  const resolvedAllocations = useMemo(() => {
    if (!editing || inputValues.length === 0 || inputValues.length !== targetsWithCaps.length) return null;

    const modified = inputValues.filter((v) => v.trim() !== '');
    if (modified.length === 0) return null;

    type Result = {
      target: AllocTarget;
      assets: bigint;
      current: bigint;
      displayTarget?: bigint;
    };
    const results: Result[] = [];
    let errorMsg: string | null = null;

    for (let i = 0; i < targetsWithCaps.length; i++) {
      const t = targetsWithCaps[i];
      const v = inputValues[i];
      const resolved = resolveTargetAssetsFromInput(
        i,
        v,
        inputMode,
        targetsWithCaps,
        planningTotalRaw
      );
      if (resolved.error) {
        errorMsg = resolved.error;
        break;
      }
      results.push({
        target: t,
        assets: resolved.assets,
        current: t.currentAssets,
        ...(resolved.displayTarget != null ? { displayTarget: resolved.displayTarget } : {}),
      });
    }

    const partialInputSum = results.reduce((s, r) => s + r.assets, BigInt(0));

    if (errorMsg) {
      return {
        valid: false as const,
        error: errorMsg,
        results: [] as Result[],
        inputSum: partialInputSum,
        sumAssets: partialInputSum,
        dustDiff: BigInt(0),
        dustRecipientIdx: null as number | null,
      };
    }
    if (results.length !== targetsWithCaps.length) {
      return {
        valid: false as const,
        error: 'Missing entries',
        results: [] as Result[],
        inputSum: BigInt(0),
        sumAssets: BigInt(0),
        dustDiff: BigInt(0),
        dustRecipientIdx: null as number | null,
      };
    }

    const inputSum = results.reduce((s, r) => s + r.assets, BigInt(0));
    const diff = planningTotalRaw - inputSum;
    const overshoot = diff < BigInt(0);
    if (overshoot) {
      return {
        valid: false as const,
        error: 'Over-allocated. Reduce a target.',
        results,
        inputSum,
        sumAssets: inputSum,
        dustDiff: BigInt(0),
        dustRecipientIdx: null as number | null,
      };
    }
    const idleIdx = results.findIndex((r) => r.target.isVaultIdle);

    let adjustedResults = results;
    let dustDiff = BigInt(0);
    let dustRecipientIdx: number | null = null;

    // Explicit dust recipient: curator picked a strategy target to absorb the
    // unallocated remainder. Cap validation below still applies to the
    // inflated target. With 'auto' the remainder stays implicit Idle —
    // never auto-pushed onto a strategy target.
    const explicitRecipientIdx =
      dustRecipientKey !== 'auto' ? Number.parseInt(dustRecipientKey, 10) : NaN;
    if (
      !overshoot &&
      diff !== BigInt(0) &&
      Number.isInteger(explicitRecipientIdx) &&
      explicitRecipientIdx >= 0 &&
      explicitRecipientIdx < results.length &&
      !results[explicitRecipientIdx].target.isVaultIdle
    ) {
      const dustResult = applyPlanningDust(
        results,
        planningTotalRaw,
        explicitRecipientIdx,
        (r) => r.assets,
        (r, assets) => ({ ...r, assets })
      );
      if (!dustResult.error) {
        adjustedResults = dustResult.items;
        dustDiff = dustResult.diff;
        dustRecipientIdx = explicitRecipientIdx;
      } else {
        return {
          valid: false as const,
          error: dustResult.error,
          results: adjustedResults,
          inputSum,
          sumAssets: inputSum,
          dustDiff: BigInt(0),
          dustRecipientIdx: null as number | null,
        };
      }
    } else if (
      // Auto (Idle): absorb under-allocation remainder into idle planning row.
      !overshoot &&
      diff !== BigInt(0) &&
      dustRecipientKey === 'auto' &&
      idleIdx >= 0
    ) {
      const dustResult = applyPlanningDust(
        results,
        planningTotalRaw,
        idleIdx,
        (r) => r.assets,
        (r, assets) => ({ ...r, assets })
      );
      if (!dustResult.error) {
        adjustedResults = dustResult.items;
        dustDiff = dustResult.diff;
        dustRecipientIdx = idleIdx;
      } else {
        return {
          valid: false as const,
          error: dustResult.error,
          results: adjustedResults,
          inputSum,
          sumAssets: inputSum,
          dustDiff: BigInt(0),
          dustRecipientIdx: null as number | null,
        };
      }
    }

    let sumAssets = adjustedResults.reduce((s, r) => s + r.assets, BigInt(0));

    if (sumAssets > planningTotalRaw) {
      const trimmed = trimPlanToVaultTotal(
        adjustedResults.map((r) => ({
          target: {
            label: r.target.label,
            adapterAddress: r.target.adapterAddress,
            data: r.target.data,
            capIdHash: r.target.capIdHash,
            isVaultIdle: r.target.isVaultIdle,
            absoluteCapRaw: r.target.absoluteCapRaw,
            relativeCapWad: r.target.relativeCapWad,
          },
          assets: r.assets,
          current: r.current,
        })),
        planningTotalRaw
      );
      adjustedResults = trimmed.map((row, i) => ({
        target: adjustedResults[i]!.target,
        assets: row.assets,
        current: row.current,
        displayTarget: adjustedResults[i]!.displayTarget,
      }));
    }

    const fundingResult = summarizeRebalanceFunding(mapResultsToPlanRows(adjustedResults));
    if (fundingResult.shortfall > BigInt(0)) {
      return {
        valid: false as const,
        error: INSUFFICIENT_IDLE_FUNDING_ERROR,
        results: adjustedResults,
        inputSum,
        sumAssets,
        dustDiff,
        dustRecipientIdx,
        fundingShortfall: fundingResult.shortfall,
      };
    }
    sumAssets = adjustedResults.reduce((s, r) => s + r.assets, BigInt(0));

    if (adjustedResults.some((r) => r.assets < BigInt(0))) {
      return {
        valid: false as const,
        error: 'Allocation would go negative',
        results: [] as Result[],
        inputSum,
        sumAssets,
        dustDiff: BigInt(0),
        dustRecipientIdx: null as number | null,
      };
    }

    if (!governance?.caps?.length && govError) {
      return {
        valid: false as const,
        error: 'Governance data failed to load — cap validation unavailable.',
        results: adjustedResults,
        inputSum,
        sumAssets,
        dustDiff,
        dustRecipientIdx,
      };
    }

    // Cap validation (strategy adapters only — idle has no on-chain cap)
    for (const r of adjustedResults) {
      if (r.target.isVaultIdle) continue;
      if (r.assets <= r.current) continue;
      const t = r.target;
      if (t.absoluteCapRaw == null) {
        return {
          valid: false as const,
          error: `${t.label}: absolute cap unknown — cannot verify allocate (would revert on-chain).`,
          results: [] as Result[],
          inputSum,
          sumAssets,
          dustDiff,
          dustRecipientIdx,
        };
      }
      if (t.absoluteCapRaw === BigInt(0)) {
        return {
          valid: false as const,
          error: `${t.label}: zero absolute cap — allocation disabled on-chain.`,
          results: [] as Result[],
          inputSum,
          sumAssets,
          dustDiff,
          dustRecipientIdx,
        };
      }
      if (r.assets > r.current) {
        const displayAfter = t.displayAssets + (r.assets - r.current);
        if (displayAfter > t.absoluteCapRaw) {
          return {
            valid: false as const,
            error: `${t.label}: allocation exceeds absolute cap (${formatRawTokenAmount(t.absoluteCapRaw, resolveAssetDecimals(t.symbol, t.decimals), getTokenDisplayDecimals(t.symbol, t.decimals))} ${t.symbol}). Accrued interest counts toward the cap.`,
            results: [] as Result[],
            inputSum,
            sumAssets,
            dustDiff,
            dustRecipientIdx,
          };
        }
      }
      if (t.relativeCapWad != null && chainTotalRaw > BigInt(0)) {
        // allocation <= firstTotalAssets * relativeCap / 1e18 — chain total at tx start.
        const wad = BigInt('1000000000000000000');
        const maxAllowed = (chainTotalRaw * t.relativeCapWad) / wad;
        const displayAfter = t.displayAssets + (r.assets - r.current);
        if (t.relativeCapWad < wad && displayAfter > maxAllowed) {
          return {
            valid: false as const,
            error: `${t.label}: allocation exceeds relative cap (${(Number(t.relativeCapWad) / 1e16).toFixed(2)}% of vault).`,
            results: [] as Result[],
            inputSum,
            sumAssets,
            dustDiff,
            dustRecipientIdx,
          };
        }
      }
    }

    const capIdError = validateRebalanceCapIds(
      mapResultsToPlanRows(adjustedResults),
      buildCapIdStateMap(governance?.caps ?? []),
      chainTotalRaw
    );
    if (capIdError) {
      return {
        valid: false as const,
        error: capIdError,
        results: [] as Result[],
        inputSum,
        sumAssets,
        dustDiff,
        dustRecipientIdx,
      };
    }

    // Only strategy-adapter deltas produce on-chain calls; an idle-only edit
    // has nothing to submit (idle never appears in allocate/deallocate calldata).
    const anyChanged = adjustedResults.some(
      (r) => !r.target.isVaultIdle && r.assets !== r.current
    );
    if (!anyChanged) {
      return {
        valid: false as const,
        error:
          'No adapter allocation changes — adjust strategy targets (Min / Max) or deploy idle via Max on a capped row.',
        results: adjustedResults,
        inputSum,
        sumAssets,
        dustDiff,
        dustRecipientIdx,
      };
    }

    return {
      valid: true as const,
      error: null,
      results: adjustedResults,
      inputSum,
      sumAssets,
      dustDiff,
      dustRecipientIdx,
    };
  }, [editing, inputValues, targetsWithCaps, inputMode, planningTotalRaw, chainTotalRaw, dustRecipientKey, governance, govError]);

  useEffect(() => {
    setPreparedSubmit(null);
  }, [resolvedAllocations]);

  const finalizePlanRows = useCallback(
    async (rows: RebalancePlanRow[]) => {
      if (!publicClient) {
        return { rows, error: 'Wallet RPC client is not ready.', clampWarning: null };
      }
      const vault = getAddress(vaultAddress);
      const chainTotal = (await publicClient.readContract({
        address: vault,
        abi: vaultV2Abi,
        functionName: 'totalAssets',
      })) as bigint;
      return finalizeRebalancePlan(
        publicClient,
        vaultAddress,
        rows,
        chainTotal,
        buildCapIdStateMap(governance?.caps ?? [])
      );
    },
    [publicClient, vaultAddress, governance?.caps]
  );

  const PLAN_MOVED_ERROR =
    'On-chain allocations moved since preview — review the updated changes and confirm again.';

  const previewFromRows = useCallback(
    (rows: RebalancePlanRow[]) =>
      buildAllocationRebalancePreview(
        rows.map((r) => {
          const deallocate = deallocateAmountForRow(r);
          const bookedDelta = r.current > r.assets ? r.current - r.assets : 0n;
          // Exiting through accrued interest: show the live position before/after,
          // since the booked amounts would not add up to what is withdrawn.
          const throughInterest =
            deallocate > bookedDelta && r.target.liveAssets != null && r.displayTarget != null;
          return {
            label: r.target.label,
            symbol: r.target.symbol ?? vaultSymbol,
            decimals: r.target.decimals ?? vaultDecimals,
            isVaultIdle: r.target.isVaultIdle,
            currentAssets: r.current,
            assets: r.assets,
            deallocateAssets: deallocate > 0n ? deallocate : undefined,
            // Show before/after in the same space the curator typed in (the Allocated
            // column), not booked allocation(id): booked 100 / display 105 typed to 150
            // must read 105 → 150, not 100 → 145.
            beforeAssets: throughInterest ? r.target.liveAssets! : displayBefore(r),
            afterAssets: throughInterest ? r.displayTarget : displayAfter(r),
          };
        }),
        vaultSymbol
      ),
    [vaultSymbol, vaultDecimals]
  );

  const openRebalancePreview = useCallback(async () => {
    if (!resolvedAllocations?.valid) return;
    if (!publicClient) {
      setSubmitError('Connect a wallet so the app can simulate the rebalance on-chain.');
      return;
    }

    setPreparingPreview(true);
    setSubmitError(null);

    try {
      const planRows = mapResultsToPlanRows(resolvedAllocations.results);
      const finalized = await finalizePlanRows(planRows);

      if (finalized.error) {
        setSubmitError(finalized.error);
        return;
      }

      const basePreview = previewFromRows(finalized.rows);

      if (!basePreview) {
        setSubmitError('No on-chain allocation changes to submit.');
        return;
      }

      setPreparedSubmit({
        rows: finalized.rows,
        preview: basePreview,
      });
      setWriteDestination(
        coerceVaultWriteDestination(
          defaultAllocationDestination(governance?.allocators, walletAddress),
          {
            eligibleSafeRoles: eligibleSafeRolesForAddresses(governance?.allocators),
            preferredSafeRole: ALLOCATION_SAFE_ROLE,
          }
        )
      );
      setRebalancePreviewOpen(true);
    } catch {
      setSubmitError('Could not prepare rebalance preview — try again.');
    } finally {
      setPreparingPreview(false);
    }
  }, [
    resolvedAllocations,
    publicClient,
    finalizePlanRows,
    previewFromRows,
    governance?.allocators,
    walletAddress,
  ]);

  const handleRebalance = useCallback(async () => {
    if (!preparedSubmit || !publicClient) return;

    multicallWrite.reset();
    setSubmitError(null);

    const vault = getAddress(vaultAddress);
    const finalized = await finalizePlanRows(preparedSubmit.rows);
    if (finalized.error) {
      setSubmitError(finalized.error);
      return;
    }
    const submitRows = finalized.rows;

    if (rebalanceCallsFingerprint(preparedSubmit.rows) !== rebalanceCallsFingerprint(submitRows)) {
      const nextPreview = previewFromRows(submitRows);
      setPreparedSubmit({
        rows: submitRows,
        preview: nextPreview ?? preparedSubmit.preview,
      });
      setSubmitError(PLAN_MOVED_ERROR);
      return;
    }

    const { deallocCalls, allocCalls } = buildRebalanceMulticallData(submitRows);
    const allCalls = [...deallocCalls, ...allocCalls];
    if (allCalls.length === 0) {
      setSubmitError('No on-chain allocation changes to submit.');
      return;
    }

    if (!walletAddress) {
      setSubmitError('Connect your wallet using the button in the top bar.');
      return;
    }

    try {
      await simulateVaultRebalance({
        client: publicClient,
        vault,
        account: walletAddress,
        rows: submitRows,
      });
      if (allCalls.length === 1) {
        const changed = submitRows.find(
          (r) => !r.target.isVaultIdle && r.assets !== r.current
        );
        if (!changed) return;

        if (changed.assets > changed.current) {
          const delta = changed.assets - changed.current;
          const adapter = changed.target.adapterAddress as Address;
          const data = changed.target.data;
          await multicallWrite.write(
            v2WriteConfigs.allocate(vault, adapter, data, delta)
          );
        } else {
          const safeDelta = deallocateAmountForRow(changed);
          if (safeDelta <= 0n) return;
          const adapter = changed.target.adapterAddress as Address;
          const data = changed.target.data;
          await multicallWrite.write(
            v2WriteConfigs.deallocate(vault, adapter, data, safeDelta)
          );
        }
      } else {
        await multicallWrite.write(v2WriteConfigs.multicall(vault, allCalls));
      }
    } catch (error) {
      if (isWalletRejection(error)) {
        multicallWrite.reset();
        return;
      }
      setSubmitError(error);
    }
  }, [
    preparedSubmit,
    vaultAddress,
    multicallWrite,
    publicClient,
    walletAddress,
    finalizePlanRows,
    previewFromRows,
  ]);

  const handleQueueInSafe = useCallback(
    async (safeRole: SafeRole) => {
      if (!preparedSubmit) return;

      setQueueingSafe(true);
      setQueueSafeError(null);

      try {
        if (!publicClient) {
          setQueueSafeError('Connect a wallet so the app can simulate the rebalance on-chain.');
          return;
        }
        const finalized = await finalizePlanRows(preparedSubmit.rows);
        if (finalized.error) {
          setQueueSafeError(finalized.error);
          return;
        }
        if (
          rebalanceCallsFingerprint(preparedSubmit.rows) !==
          rebalanceCallsFingerprint(finalized.rows)
        ) {
          const nextPreview = previewFromRows(finalized.rows);
          setPreparedSubmit({
            rows: finalized.rows,
            preview: nextPreview ?? preparedSubmit.preview,
          });
          setQueueSafeError(PLAN_MOVED_ERROR);
          return;
        }
        await simulateVaultRebalance({
          client: publicClient,
          vault: getAddress(vaultAddress),
          account: getSafeByRole(safeRole).address,
          rows: finalized.rows,
        });
        await queueVaultRebalanceInSafe({
          vaultAddress: getAddress(vaultAddress),
          submitRows: finalized.rows,
          preview: preparedSubmit.preview,
          vaultSymbol,
          safeRole,
          proposer: walletAddress ? getAddress(walletAddress) : undefined,
          provider: await getConnectorProvider(connector),
        });
        setRebalancePreviewOpen(false);
        setPreparedSubmit(null);
        setEditing(false);
        setInputValues([]);
        router.push(`/safe/${safeRole}/transactions`);
      } catch (error) {
        setQueueSafeError(
          error instanceof Error ? error.message : 'Failed to queue Safe transaction.'
        );
      } finally {
        setQueueingSafe(false);
      }
    },
    [
      connector,
      finalizePlanRows,
      preparedSubmit,
      previewFromRows,
      publicClient,
      vaultAddress,
      vaultSymbol,
      walletAddress,
      router,
    ]
  );

  const handlePreviewConfirm = useCallback(async () => {
    if (
      !canConfirmVaultWriteDestination(writeDestination, {
        walletReady,
        eligibleSafeRoles: eligibleAllocatorSafes,
      })
    ) {
      if (writeDestination.kind === 'wallet') {
        setSubmitError(
          allocationWalletHint ??
            'Connect an allocator wallet in the top bar, or queue to a role multisig.'
        );
      } else {
        setQueueSafeError('Selected Safe is not an on-chain allocator for this vault.');
      }
      return;
    }

    if (writeDestination.kind === 'safe') {
      await handleQueueInSafe(writeDestination.role);
      return;
    }
    await handleRebalance();
  }, [
    writeDestination,
    walletReady,
    allocationWalletHint,
    eligibleAllocatorSafes,
    handleQueueInSafe,
    handleRebalance,
  ]);

  const getEditedAllocationDisplay = useCallback(
    (targetIdx: number): { raw: bigint; pct: number; usd: number } => {
      const t = targetsWithCaps[targetIdx];
      if (!t) return { raw: BigInt(0), pct: 0, usd: 0 };
      // parseInputToRaw returns booked targets; Allocated column stays in display-space
      // (same economic units as view mode / the edit input).
      const booked = parseInputToRaw(targetIdx, inputValues[targetIdx] ?? '');
      const raw = bookedTargetToDisplayInput(booked, t);
      const pct =
        planningTotalRaw > BigInt(0)
          ? Number((raw * BigInt(10000)) / planningTotalRaw) / 100
          : 0;
      const usd =
        t.displayAssets > BigInt(0)
          ? (t.currentUsd * Number(raw)) / Number(t.displayAssets)
          : 0;
      return { raw, pct, usd };
    },
    [inputValues, parseInputToRaw, targetsWithCaps, planningTotalRaw]
  );

  const midnightAdapters = (risk?.adapters ?? []).filter((a) => isMidnightAdapter(a));
  const midnightRaw = midnightAdapters.reduce(
    (s, a) => s + (parseBigIntOrNull(a.allocationAssets) ?? BigInt(0)),
    BigInt(0)
  );
  const displayTotalRaw = targetsWithCaps.reduce((s, t) => s + t.displayAssets, midnightRaw);

  const getRowPercent = useCallback(
    (targetIdx: number): number => {
      const t = targetsWithCaps[targetIdx];
      if (!t) return 0;
      const denom = editing ? planningTotalRaw : displayTotalRaw;
      if (!editing) {
        return denom > BigInt(0)
          ? Number((t.displayAssets * BigInt(10000)) / denom) / 100
          : 0;
      }
      const v = inputValues[targetIdx]?.trim() ?? '';
      if (!v) {
        return planningTotalRaw > BigInt(0)
          ? Number((t.displayAssets * BigInt(10000)) / planningTotalRaw) / 100
          : 0;
      }
      if (inputMode === 'percentage') {
        const pct = parseFloat(v);
        return Number.isFinite(pct) ? pct : 0;
      }
      const booked = parseInputToRaw(targetIdx, v);
      const raw = bookedTargetToDisplayInput(booked, t);
      return planningTotalRaw > BigInt(0)
        ? Number((raw * BigInt(10000)) / planningTotalRaw) / 100
        : 0;
    },
    [editing, inputMode, inputValues, parseInputToRaw, targetsWithCaps, planningTotalRaw, displayTotalRaw]
  );

  if (!risk && isLoading) {
    return (
      <div className="space-y-6">
        <CuratorPageHeader title="Allocation" />
        <CuratorPanel>
          <div className="space-y-3 p-4">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        </CuratorPanel>
      </div>
    );
  }

  if (error || !risk) {
    return (
      <div className="space-y-6">
        <CuratorPageHeader title="Allocation" />
        <CuratorErrorText>
          Failed to load allocations: {error instanceof Error ? error.message : 'Unknown error'}
        </CuratorErrorText>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="space-y-6">
        <CuratorPageHeader title="Allocation" />
        <CuratorEmptyText>No allocations yet.</CuratorEmptyText>
      </div>
    );
  }

  // --- Filtering & sorting -------------------------------------------------
  const search = filters.search.trim().toLowerCase();

  // A target is "delisted" when it holds nothing and has no active cap
  // (absolute and relative both absent/zero) — the vault can no longer
  // allocate to it, so it should not appear as a rebalance target.
  // Zero-allocation markets that still have a live cap remain visible.
  const govLoaded = (governance?.caps?.length ?? 0) > 0;
  const isDelistedTarget = (t: AllocTarget): boolean =>
    govLoaded &&
    !t.isVaultIdle &&
    t.displayAssets === BigInt(0) &&
    t.absoluteCapRaw === BigInt(0) &&
    (t.relativeCapWad == null || t.relativeCapWad === BigInt(0));

  // Map target index -> whether it should be shown
  const showTarget = new Map<number, boolean>();
  for (const r of rows) {
    const t = targetsWithCaps[r.targetIdx];
    if (!t) { showTarget.set(r.targetIdx, false); continue; }
    if (isDelistedTarget(t)) { showTarget.set(r.targetIdx, false); continue; }

    const entryVal = editing ? inputValues[r.targetIdx] ?? '' : '';
    const isEdited =
      editing &&
      entryVal.trim() !== '' &&
      resolveTargetAssetsFromInput(
        r.targetIdx,
        entryVal,
        inputMode,
        targetsWithCaps,
        planningTotalRaw
      ).assets !== t.currentAssets;
    const isIdleRow = Boolean(t.isVaultIdle);

    let show = true;
    if (filters.onlyIdle && !isIdleRow) show = false;
    if (search && !r.searchHaystack.includes(search)) show = false;
    if (filters.hideZero && t.displayAssets === BigInt(0)) show = false;
    if (filters.hideIdle && isIdleRow) show = false;
    if (filters.onlyWithCapacity) {
      if (t.isVaultIdle || !hasRemainingCapacity(t, chainTotalRaw)) show = false;
    }
    if (editing && filters.onlyEdited && !isEdited) show = false;
    showTarget.set(r.targetIdx, show);
  }

  const targetIndices = rows
    .filter((r) => showTarget.get(r.targetIdx))
    .map((r) => r.targetIdx);

  const rowByIdx = new Map(rows.map((r) => [r.targetIdx, r]));
  const sortedTargetIndices = [...targetIndices].sort((a, b) => {
    const ta = targetsWithCaps[a];
    const tb = targetsWithCaps[b];
    const ra = rowByIdx.get(a);
    const rb = rowByIdx.get(b);
    if (!ta || !tb || !ra || !rb) return 0;

    switch (filters.sort) {
      case 'allocated-asc':
      case 'percentAlloc-asc':
        return compareBigIntAsc(ta.displayAssets, tb.displayAssets);
      case 'percentAlloc-desc':
        return compareBigIntDesc(ta.displayAssets, tb.displayAssets);
      case 'supplyApy-desc':
        return compareNullableNumber(ra.supplyApy, rb.supplyApy, true);
      case 'supplyApy-asc':
        return compareNullableNumber(ra.supplyApy, rb.supplyApy, false);
      case 'utilization-desc':
        return compareNullableNumber(ra.utilization, rb.utilization, true);
      case 'utilization-asc':
        return compareNullableNumber(ra.utilization, rb.utilization, false);
      case 'borrowApy-desc':
        return compareNullableNumber(ra.borrowApy, rb.borrowApy, true);
      case 'borrowApy-asc':
        return compareNullableNumber(ra.borrowApy, rb.borrowApy, false);
      case 'liquidity-desc':
        return compareNullableNumber(ra.liquidity, rb.liquidity, true);
      case 'liquidity-asc':
        return compareNullableNumber(ra.liquidity, rb.liquidity, false);
      case 'effectiveCap-desc':
        return compareNullableBigInt(ta.absoluteCapRaw, tb.absoluteCapRaw, true);
      case 'effectiveCap-asc':
        return compareNullableBigInt(ta.absoluteCapRaw, tb.absoluteCapRaw, false);
      case 'percentCap-desc':
        return compareNullableBigInt(ta.relativeCapWad, tb.relativeCapWad, true);
      case 'percentCap-asc':
        return compareNullableBigInt(ta.relativeCapWad, tb.relativeCapWad, false);
      case 'capacity-desc':
      case 'capacity-asc': {
        const headroom = (t: AllocTarget): bigint | null => {
          if (t.absoluteCapRaw == null) return null;
          const h = t.absoluteCapRaw - t.displayAssets;
          return h > 0n ? h : 0n;
        };
        return compareNullableBigInt(
          headroom(ta),
          headroom(tb),
          filters.sort === 'capacity-desc'
        );
      }
      case 'name-asc':
        return ra.market.localeCompare(rb.market);
      case 'name-desc':
        return rb.market.localeCompare(ra.market);
      case 'allocated-desc':
      case 'default':
      default:
        return compareBigIntDesc(ta.displayAssets, tb.displayAssets);
    }
  });

  const rowsToRender: RowType[] = [];
  for (const idx of sortedTargetIndices) {
    const tr = rowByIdx.get(idx);
    if (tr) rowsToRender.push(tr);
  }

  const plannedSum = resolvedAllocations?.inputSum ?? BigInt(0);
  const remainingRaw = editing ? planningTotalRaw - plannedSum : BigInt(0);
  const hasEditingInputs = editing && inputValues.some((v) => v.trim() !== '');

  // Strategy targets the curator can route unallocated remainder to ('auto' = Idle).
  const dustOptions = targetsWithCaps
    .map((t, idx) => ({ id: String(idx), label: t.label, isVaultIdle: t.isVaultIdle }))
    .filter((o) => !o.isVaultIdle && !isDelistedTarget(targetsWithCaps[Number(o.id)]))
    .map(({ id, label }) => ({ id, label }));

  const dustRecipientLabel =
    dustRecipientKey !== 'auto'
      ? targetsWithCaps[Number.parseInt(dustRecipientKey, 10)]?.label ?? null
      : null;

  const sectionedRows = ALLOCATION_SECTIONS.map((section) => ({
    ...section,
    rows: rowsToRender.filter((r) => {
      const t = targetsWithCaps[r.targetIdx];
      return t && rowSection(r, t) === section.key;
    }),
  })).filter((section) => section.rows.length > 0);

  const buildOptionalCells = (r: TargetRow, t: AllocTarget, isIdle: boolean): ReactNode[] => {
    const visible = getCuratorVisibleColumns(filters.columns);
    return visible.map((col) => {
      switch (col.filterKey) {
        case 'effectiveCap':
          return formatRowCapCell(t, isIdle, filters);
        case 'supplyApy': {
          if (isIdle) return '—';
          const label = formatOrDash(scalePercent(r.supplyApy));
          if (!r.isMorphoBlue && label !== '—') {
            return <span title="Underlying vault net APY">{label}</span>;
          }
          return label;
        }
        case 'borrowApy':
          return isIdle ? '—' : formatOrDash(scalePercent(r.borrowApy));
        case 'liquidity':
          return isIdle
            ? '—'
            : formatLiquidityCell(
                r,
                r.allocSymbol ?? t.symbol,
                r.allocDecimals ?? t.decimals,
                totalUsd,
                planningTotalRaw,
                filters.liquidityUnit
              );
        case 'utilization':
          return isIdle ? '—' : formatOrDash(scalePercent(r.utilization));
        case 'allocated':
          return isIdle ? '—' : formatFullUSD(r.allocated, 2);
        case 'percentCap':
          return formatEffRelCap(t, isIdle);
        default:
          return '—';
      }
    });
  };

  const renderAllocationRow = (r: TargetRow) => {
    const t = targetsWithCaps[r.targetIdx];
    const lltvPill = formatLltvPill(r.lltv);
    const isIdle = Boolean(t.isVaultIdle);

    const editedDisplay = editing ? getEditedAllocationDisplay(r.targetIdx) : null;
    const allocationAmount =
      editedDisplay != null
        ? filters.displayMode === 'percent'
          ? `${editedDisplay.pct.toFixed(2)}%`
          : formatAllocationAmount(
              filters.amountUnit,
              editedDisplay.usd,
              editedDisplay.raw,
              r.allocSymbol ?? t.symbol,
              r.allocDecimals ?? t.decimals
            )
        : formatRowAllocationCell(r, t, filters);

    const inputWidthCh = allocationInputWidthCh(t.symbol, t.decimals);

    const percentAllocated = (
      <AllocationPctIndicator pct={getRowPercent(r.targetIdx)} />
    );

    const tags = lltvPill ? <AllocationPill>{lltvPill}</AllocationPill> : null;

    return (
      <CuratorAllocationListRow
        key={`target-${r.targetIdx}`}
        editing={editing}
        columns={filters.columns}
        className={isIdle ? 'bg-muted/30' : undefined}
        name={
          isIdle ? (
            r.market
          ) : (
            <MorphoAllocationLink href={r.morphoHref}>{r.market}</MorphoAllocationLink>
          )
        }
        tags={lltvPill ? tags : undefined}
        allocationAmount={allocationAmount}
        optionalCells={buildOptionalCells(r, t, isIdle)}
        percentAllocated={percentAllocated}
        targetCell={
          editing ? (
            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => setRowMin(r.targetIdx, r.liquidityAssets)}
                title={
                  isIdle
                    ? 'Set idle to 0 (deploy cash to markets via Max)'
                    : 'Min = allocation minus withdrawable market liquidity (0 when fully liquid)'
                }
              >
                Min
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => setRowMax(r.targetIdx)}
                title={
                  isIdle
                    ? 'Set idle to vault remainder after other row targets'
                    : 'Add idle + tokens freed by Min on other rows (caps apply)'
                }
              >
                Max
              </Button>
              <Input
                type="text"
                inputMode="decimal"
                placeholder={formatRawAsInput(t.displayAssets, t)}
                title={
                  t.displayAssets !== t.currentAssets
                    ? `Showing position incl. interest. On-chain booked: ${formatAllocationEditInput(t.currentAssets, t.symbol, t.decimals)} ${t.symbol}. Edits adjust the booked amount by the same delta (interest is not deployable until rebalanced).`
                    : undefined
                }
                value={inputValues[r.targetIdx] ?? ''}
                onChange={(e) => updateInput(r.targetIdx, e.target.value)}
                className="h-9 text-right font-mono text-sm tabular-nums"
                style={{ width: `${inputWidthCh}ch` }}
              />
              <span className="w-10 shrink-0 text-left text-xs text-muted-foreground">
                {inputMode === 'percentage' ? '%' : t.symbol}
              </span>
            </div>
          ) : undefined
        }
      />
    );
  };

  return (
    <div className="space-y-6">
      <VaultV2LiquidityAdapter
        vaultAddress={vaultAddress}
        chainId={chainId}
        governance={governance}
        risk={risk}
        assetSymbol={vaultSymbol}
        assetDecimals={vaultDecimals}
      />
      <div className="space-y-4">
        <CuratorPageHeader
          title="Allocation"
          description={
            <>
              Total:{' '}
              {filters.amountUnit === 'usd'
                ? formatFullUSD(totalUsd, 2)
                : `${formatRawTokenAmount(planningTotalRaw + (editing ? BigInt(0) : midnightRaw), vaultDecimals, vaultDisplayDecimals)} ${vaultSymbol}`}
              {editing ? (
                <span className="mt-1 block text-xs text-muted-foreground">
                  Edit amounts match the Allocated column. Unchanged rows keep on-chain booked
                  allocation; accrued interest is not treated as deployable cash.
                  {midnightRaw > BigInt(0) ? ' Fixed-rate loans are not included and do not move.' : ''}
                </span>
              ) : null}
            </>
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <AllocationFilters
                value={filters}
                onChange={setFilters}
                onReset={() => clearAllocationFilters(vaultAddress)}
                editing={editing}
              />
              {!editing ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={beginRebalance}
                  disabled={refreshingForEdit}
                  className="flex items-center gap-1.5"
                >
                  {refreshingForEdit ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Pencil className="h-3.5 w-3.5" />
                  )}
                  {refreshingForEdit ? 'Refreshing…' : 'Rebalance'}
                </Button>
              ) : (
                <div className="flex items-center gap-2">
                  <CuratorSegmented>
                    <CuratorSegmentedButton
                      active={inputMode === 'percentage'}
                      onClick={() => switchInputMode('percentage')}
                    >
                      %
                    </CuratorSegmentedButton>
                    <CuratorSegmentedButton
                      active={inputMode === 'tokens'}
                      onClick={() => switchInputMode('tokens')}
                    >
                      {vaultSymbol || 'Tokens'}
                    </CuratorSegmentedButton>
                  </CuratorSegmented>
                  <Button variant="ghost" size="sm" onClick={cancelEditing}>
                    Cancel
                  </Button>
                </div>
              )}
            </div>
          }
        />
        {govError && !governance?.caps?.length && (
          <div className="mb-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <p className="text-xs text-amber-800 dark:text-amber-200">
              Governance data failed to load: {govError instanceof Error ? govError.message : 'Unknown error'}.
              Caps and some markets may be missing — rebalancing is disabled until this resolves.
            </p>
          </div>
        )}
        {govError && (governance?.caps?.length ?? 0) > 0 && (
          <div className="mb-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <p className="text-xs text-amber-800 dark:text-amber-200">
              Live governance refresh failed — showing cached caps. Rebalance still uses on-chain overlay when the risk/governance APIs succeed.
            </p>
          </div>
        )}
        {capsUnavailable && !govError && (
          <div className="mb-3 text-xs text-muted-foreground">Loading governance caps…</div>
        )}
        {rebalanceRefreshError && !editing && (
          <div className="mb-3 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-950/30">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
            <p className="text-xs text-red-700 dark:text-red-300">{rebalanceRefreshError}</p>
          </div>
        )}
        {editing && hasEditingInputs && (
          <div className="mb-3 space-y-2">
            <RemainingBanner
              totalRaw={planningTotalRaw}
              plannedRaw={plannedSum}
              remainingRaw={remainingRaw}
              decimals={vaultDecimals}
              symbol={vaultSymbol}
              dustDiff={resolvedAllocations?.dustDiff ?? BigInt(0)}
              implicitIdle
              dustRecipientLabel={dustRecipientLabel}
              parseError={resolvedAllocations?.error ?? null}
            />
            <DustRecipientSelect
              value={dustRecipientKey}
              onChange={setDustRecipientKey}
              options={dustOptions}
              autoLabel="Idle (default)"
            />
          </div>
        )}

        {rowsToRender.length === 0 ? (
          <CuratorEmptyText>No targets match your filters.</CuratorEmptyText>
        ) : (
          <div className="space-y-8">
            {sectionedRows.map((section) => (
              <div key={section.key} className="space-y-3">
                <CuratorSectionHeader title={section.title} count={section.rows.length} />
                <AllocationTable
                  header={
                    <CuratorAllocationListHeader
                      editing={editing}
                      columns={filters.columns}
                      sort={filters.sort}
                      onSortColumn={onSortColumn}
                    />
                  }
                >
                  {section.rows.map((r) => renderAllocationRow(r))}
                </AllocationTable>
              </div>
            ))}
          </div>
        )}

        {midnightAdapters.map((adapter) => (
          <div key={adapter.adapterAddress} className="mt-8">
            <MidnightAdapterPanel
              adapter={adapter}
              vaultAddress={vaultAddress}
              chainId={chainId}
              allocators={governance?.allocators}
              assetSymbol={vaultSymbol}
              assetDecimals={vaultDecimals}
              vaultLiquidity={vaultLiquidity}
              vaultTotalAssets={vaultTotalAssets}
            />
          </div>
        ))}

        {editing && (
          <div className="mt-4 space-y-3">
            {resolvedAllocations?.error && (
              <div className="flex items-start gap-2 rounded-md bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 p-3">
                <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400 mt-0.5 flex-shrink-0" />
                <p className="text-xs text-red-700 dark:text-red-300">{resolvedAllocations.error}</p>
              </div>
            )}

            {resolvedAllocations?.valid && remainingRaw === BigInt(0) && (
              <div className="flex items-start gap-2 rounded-md bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800 p-3">
                <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400 mt-0.5 flex-shrink-0" />
                <p className="text-xs text-green-700 dark:text-green-300">
                  Balanced and within caps. Deallocations run before allocations via multicall.
                </p>
              </div>
            )}

            {multicallWrite.isSuccess && (
              <div className="flex items-start gap-2 rounded-md bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-800 p-3">
                <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400 mt-0.5 flex-shrink-0" />
                <p className="text-xs text-green-700 dark:text-green-300">
                  Transaction confirmed! Allocations will refresh shortly.
                </p>
              </div>
            )}

            {submitError != null && (
              <TxErrorBanner
                error={submitError}
                onDismiss={() => setSubmitError(null)}
              />
            )}

            {multicallWrite.error != null && (
              <TxErrorBanner
                error={multicallWrite.error}
                onDismiss={() => multicallWrite.reset()}
              />
            )}

            <TransactionButton
              label="Rebalance"
              loadingLabel={preparingPreview ? 'Preparing…' : undefined}
              onClick={() => void openRebalancePreview()}
              disabled={!resolvedAllocations?.valid || preparingPreview}
              isLoading={multicallWrite.isLoading || preparingPreview}
              isSuccess={multicallWrite.isSuccess}
              error={multicallWrite.error}
              txHash={multicallWrite.txHash}
            />

            <TxPreviewDialog
              open={rebalancePreviewOpen}
              preview={preparedSubmit?.preview ?? null}
              onOpenChange={(open) => {
                if (!open && queueingSafe) return;
                if (!open && isBroadcastTxHash(multicallWrite.txHash) && multicallWrite.isLoading) {
                  return;
                }
                setRebalancePreviewOpen(open);
                if (!open) {
                  setPreparedSubmit(null);
                  setQueueSafeError(null);
                  if (!isBroadcastTxHash(multicallWrite.txHash)) {
                    multicallWrite.reset();
                  }
                }
              }}
              destinationOptions={{
                destination: writeDestination,
                onDestinationChange: setWriteDestination,
                walletReady,
                walletHint: allocationWalletHint,
                safeRoles: eligibleAllocatorSafes,
                confirmEnabled: canConfirmVaultWriteDestination(writeDestination, {
                  walletReady,
                  eligibleSafeRoles: eligibleAllocatorSafes,
                }),
              }}
              onConfirm={() => handlePreviewConfirm()}
              isLoading={
                writeDestination.kind === 'safe' ? queueingSafe : multicallWrite.isLoading
              }
              error={
                writeDestination.kind === 'safe'
                  ? queueSafeError
                    ? new Error(queueSafeError)
                    : null
                  : submitError ?? multicallWrite.error
              }
            />

            {multicallWrite.txHash && (
              <p className="text-xs text-muted-foreground break-all">Tx: {multicallWrite.txHash}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function RemainingBanner({
  totalRaw,
  plannedRaw,
  remainingRaw,
  decimals,
  symbol,
  dustDiff = BigInt(0),
  implicitIdle = false,
  dustRecipientLabel = null,
  parseError = null,
}: {
  totalRaw: bigint;
  plannedRaw: bigint;
  remainingRaw: bigint;
  decimals: number;
  symbol: string;
  dustDiff?: bigint;
  implicitIdle?: boolean;
  dustRecipientLabel?: string | null;
  parseError?: string | null;
}) {
  const isBalanced = remainingRaw === BigInt(0) && !parseError;
  const overshoot = remainingRaw < BigInt(0);
  const absRemaining = overshoot ? -remainingRaw : remainingRaw;
  const tinyDust =
    dustDiff !== BigInt(0) &&
    (dustDiff < BigInt(0) ? -dustDiff : dustDiff) <= parseUnits('0.01', decimals);

  const tone = parseError
    ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
    : isBalanced
    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
    : overshoot
    ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
    : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200';

  const label = parseError
    ? parseError
    : isBalanced
    ? tinyDust
      ? `Balanced — ${formatAllocationTableAmount(dustDiff, symbol, decimals)} rounding applied to ${dustRecipientLabel ?? 'Idle'}.`
      : 'Balanced — every asset is accounted for.'
    : overshoot
    ? `Over-allocated by ${formatAllocationTableAmount(absRemaining, symbol, decimals)}. Reduce a target.`
    : dustRecipientLabel
    ? `${formatAllocationTableAmount(absRemaining, symbol, decimals)} will go to ${dustRecipientLabel} after rebalance.`
    : implicitIdle
    ? `${formatAllocationTableAmount(absRemaining, symbol, decimals)} will move to Idle after rebalance.`
    : `Unallocated: ${formatAllocationTableAmount(absRemaining, symbol, decimals)}.`;

  const fmt = (v: bigint) => formatAllocationTableAmount(v, symbol, decimals);

  return (
    <div className={`mb-3 rounded-md border p-3 text-xs ${tone}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>{label}</span>
        <span className="font-mono text-sm tabular-nums">
          planned {fmt(plannedRaw)} / {fmt(totalRaw)}
        </span>
      </div>
    </div>
  );
}
