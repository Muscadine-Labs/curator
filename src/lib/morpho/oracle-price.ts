import { Address, Abi, parseAbi, zeroAddress } from 'viem';
import { publicClient, safeContractRead } from '@/lib/onchain/client';
import type { OracleFeedHints } from '@/lib/morpho/oracle-utils';
import { tryGetRestOraclePrice } from '@/lib/morpho/rest-data';
import {
  activeChainlinkSource,
  decodeMorphoOracle,
  isMetaOnBackup,
  type DecodedChainlinkSource,
  type MetaOracleState,
  type OracleVaultRef,
} from '@/lib/morpho/oracle-decode.server';
import {
  getChainlinkFeedRegistry,
  type ChainlinkFeedRegistryEntry,
} from '@/lib/morpho/chainlink-feed-registry.server';

const MORPHO_ORACLE_ABI = parseAbi(['function price() view returns (uint256)']);

const CHAINLINK_AGGREGATOR_ABI = parseAbi([
  'function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)',
  'function decimals() view returns (uint8)',
  'function description() view returns (string)',
  'function minAnswer() view returns (int192)',
  'function maxAnswer() view returns (int192)',
  'function aggregator() view returns (address)',
]);

const ZERO = zeroAddress.toLowerCase();

export type ChainlinkFeedRole = 'baseFeedOne' | 'baseFeedTwo' | 'quoteFeedOne' | 'quoteFeedTwo';

export type ChainlinkFeedSnapshot = {
  address: string;
  role: ChainlinkFeedRole;
  /** Chainlink aggregator description, e.g. "ETH / USD". */
  description: string | null;
  answer: string | null;
  minAnswer: string | null;
  maxAnswer: string | null;
  decimals: number | null;
  updatedAt: number | null;
  answerHuman: number | null;
  minAnswerHuman: number | null;
  maxAnswerHuman: number | null;
  atMinBound: boolean;
  atMaxBound: boolean;
  /** Chainlink directory match (heartbeat, deviation). Null = not a known Chainlink proxy. */
  registry: ChainlinkFeedRegistryEntry | null;
};

export type OracleSourceRole = 'single' | 'primary' | 'backup';

/** One MorphoChainlinkOracle(V2)-shaped source with its feeds read on-chain. */
export type OracleSourceSnapshot = {
  address: string;
  role: OracleSourceRole;
  /** This source currently prices the market. */
  active: boolean;
  priceRaw: string | null;
  loanPerCollateral: number | null;
  feeds: ChainlinkFeedSnapshot[];
  baseVault: OracleVaultRef | null;
  quoteVault: OracleVaultRef | null;
};

export type OracleKind = 'chainlinkV2' | 'metaOracle' | 'unknown' | 'error';

export type OraclePriceSnapshot = {
  oracleAddress: string;
  priceRaw: string;
  /** Loan tokens per 1 collateral token (human units). */
  loanPerCollateral: number | null;
  /** Collateral USD implied by the Morpho oracle price and loan spot. */
  oracleCollateralUsd: number | null;
  /** Morpho-indexed collateral USD spot. */
  spotCollateralUsd: number | null;
  spotLoanUsd: number | null;
  /** Oracle implied / spot — >1 means oracle overstates collateral. */
  mismatchRatio: number | null;
  /** Material divergence or a feed pinned to min/max. */
  priceWarning: boolean;
  /** Oracle vs spot gap beyond `mismatchThreshold` (default 5%). */
  materialMismatch: boolean;
  /** Meta oracle is pricing from its backup source. */
  onBackup: boolean;
  /**
   * The Chainlink feed directory loaded. When false, a feed with no `registry`
   * entry is unknown, not Unverified — don't flag every feed during an outage.
   */
  registryAvailable: boolean;
  /** Feeds of the active source. */
  feeds: ChainlinkFeedSnapshot[];
  kind: OracleKind;
  /**
   * Where `priceRaw` came from: the oracle's own `price()` on chain, or Morpho's indexed
   * oracle state when that read failed (`priceUpdatedAt` = when Morpho last saw it change).
   */
  priceSource: 'chain' | 'morpho';
  priceUpdatedAt: number | null;
  /** Price sources: one for V2, primary + backup for a meta oracle. */
  sources: OracleSourceSnapshot[];
  meta: MetaOracleState | null;
};

function isValidFeedAddress(address: string | null | undefined): address is Address {
  return Boolean(address && address.toLowerCase() !== ZERO);
}

function toHumanPrice(raw: bigint | null, decimals: number | null): number | null {
  if (raw == null || decimals == null) return null;
  if (raw < 0n) return null;
  return Number(raw) / 10 ** decimals;
}

/** Morpho Blue oracle price → human loan tokens per 1 collateral token. */
export function loanPerCollateralFromOraclePrice(
  priceRaw: bigint,
  loanDecimals: number,
  collateralDecimals: number
): number {
  const exponent = 36 + loanDecimals - collateralDecimals;
  return Number(priceRaw) / 10 ** exponent;
}

export function collateralUsdFromOracleLoanPrice(
  loanPerCollateral: number | null,
  loanUsd: number | null
): number | null {
  if (loanPerCollateral == null || loanUsd == null || !Number.isFinite(loanUsd)) {
    return null;
  }
  return loanPerCollateral * loanUsd;
}

const FEED_ROLES: ChainlinkFeedRole[] = [
  'baseFeedOne',
  'baseFeedTwo',
  'quoteFeedOne',
  'quoteFeedTwo',
];

async function readFeedBound(
  feedAddress: Address,
  fn: 'minAnswer' | 'maxAnswer'
): Promise<bigint | null> {
  const probe = { probe: true } as const;
  const direct = await safeContractRead<bigint>(
    feedAddress,
    CHAINLINK_AGGREGATOR_ABI as Abi,
    fn,
    [],
    probe
  );
  if (direct != null) return direct;

  const aggregator = await safeContractRead<Address>(
    feedAddress,
    CHAINLINK_AGGREGATOR_ABI as Abi,
    'aggregator',
    [],
    probe
  );
  if (!aggregator || aggregator.toLowerCase() === ZERO) return null;

  return safeContractRead<bigint>(aggregator, CHAINLINK_AGGREGATOR_ABI as Abi, fn, [], probe);
}

async function readChainlinkFeedSnapshot(
  address: Address,
  role: ChainlinkFeedRole,
  registry: Map<string, ChainlinkFeedRegistryEntry>
): Promise<ChainlinkFeedSnapshot> {
  const base: ChainlinkFeedSnapshot = {
    address,
    role,
    description: null,
    answer: null,
    minAnswer: null,
    maxAnswer: null,
    decimals: null,
    updatedAt: null,
    answerHuman: null,
    minAnswerHuman: null,
    maxAnswerHuman: null,
    atMinBound: false,
    atMaxBound: false,
    registry: registry.get(address.toLowerCase()) ?? null,
  };

  const probe = { probe: true } as const;
  const decimals = await safeContractRead<number>(
    address,
    CHAINLINK_AGGREGATOR_ABI as Abi,
    'decimals',
    [],
    probe
  );
  base.decimals = decimals ?? null;

  const description = await safeContractRead<string>(
    address,
    CHAINLINK_AGGREGATOR_ABI as Abi,
    'description',
    [],
    probe
  );
  base.description = description?.trim() ? description.trim() : null;

  try {
    const result = await publicClient.readContract({
      address,
      abi: CHAINLINK_AGGREGATOR_ABI,
      functionName: 'latestRoundData',
    });
    const answer = result[1];
    const updatedAt = Number(result[3]);
    base.answer = answer.toString();
    base.updatedAt = updatedAt > 0 ? updatedAt : null;
    base.answerHuman = toHumanPrice(answer, base.decimals);

    const [minAnswer, maxAnswer] = await Promise.all([
      readFeedBound(address, 'minAnswer'),
      readFeedBound(address, 'maxAnswer'),
    ]);

    if (minAnswer != null) {
      base.minAnswer = minAnswer.toString();
      base.minAnswerHuman = toHumanPrice(minAnswer, base.decimals);
      if (answer === minAnswer) base.atMinBound = true;
    }
    if (maxAnswer != null) {
      base.maxAnswer = maxAnswer.toString();
      base.maxAnswerHuman = toHumanPrice(maxAnswer, base.decimals);
      if (answer === maxAnswer) base.atMaxBound = true;
    }
  } catch {
    // Feed may not expose min/max or latestRoundData
  }

  return base;
}

async function collectFeedSnapshots(
  hints: OracleFeedHints | undefined,
  registry: Map<string, ChainlinkFeedRegistryEntry>
): Promise<ChainlinkFeedSnapshot[]> {
  if (!hints) return [];

  const snapshots = await Promise.all(
    FEED_ROLES.map(async (role) => {
      const addr = hints[role];
      if (!isValidFeedAddress(addr)) return null;
      return readChainlinkFeedSnapshot(addr, role, registry);
    })
  );

  return snapshots.filter((s): s is ChainlinkFeedSnapshot => s != null);
}

export async function getMorphoOraclePriceRaw(
  oracleAddress: Address | null
): Promise<bigint | null> {
  if (!oracleAddress || oracleAddress.toLowerCase() === ZERO) return null;
  return safeContractRead<bigint>(
    oracleAddress,
    MORPHO_ORACLE_ABI as Abi,
    'price',
    []
  );
}

async function buildSourceSnapshot(
  source: DecodedChainlinkSource,
  role: OracleSourceRole,
  active: boolean,
  registry: Map<string, ChainlinkFeedRegistryEntry>,
  loanDecimals: number,
  collateralDecimals: number
): Promise<OracleSourceSnapshot> {
  const feeds = await collectFeedSnapshots(source.feeds, registry);
  const priceRaw = source.priceRaw != null ? BigInt(source.priceRaw) : null;
  return {
    address: source.address,
    role,
    active,
    priceRaw: source.priceRaw,
    loanPerCollateral:
      priceRaw != null
        ? loanPerCollateralFromOraclePrice(priceRaw, loanDecimals, collateralDecimals)
        : null,
    feeds,
    baseVault: source.baseVault,
    quoteVault: source.quoteVault,
  };
}

export async function getOraclePriceSnapshot(input: {
  oracleAddress: string | null;
  feedHints?: OracleFeedHints;
  loanDecimals: number;
  collateralDecimals: number;
  spotCollateralUsd?: number | null;
  spotLoanUsd?: number | null;
  /** Relative spot/oracle gap that triggers priceWarning (default 5%). */
  mismatchThreshold?: number;
  chainId?: number;
}): Promise<OraclePriceSnapshot | null> {
  const oracleAddr = input.oracleAddress as Address | null;
  const [chainPriceRaw, decoded, registry] = await Promise.all([
    getMorphoOraclePriceRaw(oracleAddr),
    decodeMorphoOracle(input.oracleAddress, input.feedHints),
    getChainlinkFeedRegistry(input.chainId ?? 8453),
  ]);
  if (!oracleAddr || oracleAddr.toLowerCase() === ZERO) return null;
  // On-chain price() failed (RPC error): fall back to Morpho's indexed oracle price.
  const restPrice =
    chainPriceRaw == null ? await tryGetRestOraclePrice(input.chainId ?? 8453, oracleAddr) : null;
  const priceRaw = chainPriceRaw ?? restPrice?.priceRaw ?? null;
  if (priceRaw == null) return null;

  const loanPerCollateral = loanPerCollateralFromOraclePrice(
    priceRaw,
    input.loanDecimals,
    input.collateralDecimals
  );
  const oracleCollateralUsd = collateralUsdFromOracleLoanPrice(
    loanPerCollateral,
    input.spotLoanUsd ?? null
  );
  const spotCollateralUsd = input.spotCollateralUsd ?? null;

  let mismatchRatio: number | null = null;
  if (
    oracleCollateralUsd != null &&
    spotCollateralUsd != null &&
    spotCollateralUsd > 0 &&
    Number.isFinite(oracleCollateralUsd)
  ) {
    mismatchRatio = oracleCollateralUsd / spotCollateralUsd;
  }

  const active = activeChainlinkSource(decoded);
  const decodedSources: Array<{ source: DecodedChainlinkSource; role: OracleSourceRole }> =
    decoded.kind === 'chainlinkV2'
      ? [{ source: decoded.source, role: 'single' }]
      : decoded.kind === 'metaOracle'
        ? [
            ...(decoded.primary ? [{ source: decoded.primary, role: 'primary' as const }] : []),
            ...(decoded.backup ? [{ source: decoded.backup, role: 'backup' as const }] : []),
          ]
        : [];

  const sources = await Promise.all(
    decodedSources.map(({ source, role }) =>
      buildSourceSnapshot(
        source,
        role,
        source === active,
        registry,
        input.loanDecimals,
        input.collateralDecimals
      )
    )
  );
  // A V2 source decoded from GraphQL hints has no price(); the oracle's own price is it.
  for (const s of sources) {
    if (s.role === 'single' && s.loanPerCollateral == null) {
      s.priceRaw = priceRaw.toString();
      s.loanPerCollateral = loanPerCollateral;
    }
  }

  const feeds = sources.find((s) => s.active)?.feeds ?? [];
  const hasBoundCappedFeed = feeds.some((f) => f.atMinBound || f.atMaxBound);
  const threshold = input.mismatchThreshold ?? 0.05;
  const materialMismatch =
    mismatchRatio != null &&
    (mismatchRatio > 1 + threshold || mismatchRatio < 1 - threshold);

  return {
    oracleAddress: oracleAddr,
    priceRaw: priceRaw.toString(),
    loanPerCollateral,
    oracleCollateralUsd,
    spotCollateralUsd,
    spotLoanUsd: input.spotLoanUsd ?? null,
    mismatchRatio,
    priceWarning: hasBoundCappedFeed || materialMismatch,
    materialMismatch,
    onBackup: decoded.kind === 'metaOracle' && isMetaOnBackup(decoded.meta),
    registryAvailable: registry.size > 0,
    feeds,
    kind: decoded.kind,
    priceSource: chainPriceRaw != null ? 'chain' : 'morpho',
    priceUpdatedAt: chainPriceRaw != null ? null : (restPrice?.lastUpdatedAt ?? null),
    sources,
    meta: decoded.kind === 'metaOracle' ? decoded.meta : null,
  };
}
