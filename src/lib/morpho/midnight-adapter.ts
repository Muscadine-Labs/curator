import {
  concat,
  decodeAbiParameters,
  encodeAbiParameters,
  isAddressEqual,
  keccak256,
  pad,
  parseAbiParameters,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';

/**
 * Midnight adapter (fixed-rate, fixed-maturity lending) helpers. Pure and safe to import from
 * client components. Facts, sources and what is still missing: `docs/midnight-adapter.md`.
 */

/** Our name for REST `adapter_kind: "midnight"`. */
export const MIDNIGHT_ADAPTER_TYPENAME = 'MidnightAdapter';
export const MIDNIGHT_ADAPTER_LABEL = 'Midnight Fixed Rate Adapter';

export function isMidnightAdapter(adapter: {
  __typename?: string | null;
  type?: string | null;
  adapterType?: string | null;
}): boolean {
  return (adapter.__typename ?? adapter.adapterType ?? adapter.type) === MIDNIGHT_ADAPTER_TYPENAME;
}

const FAMILY_TAG = 'collateralParams/rcfThreshold/liquidatorGate/enterGate';
const DURATION_TAG = 'this/duration';

const FAMILY_ABI = parseAbiParameters([
  'string tag, CollateralParams[] collaterals, uint256 rcfThreshold, address liquidatorGate, address enterGate',
  'struct CollateralParams { address token; uint256 lltv; uint256 liquidationCursor; address oracle; }',
]);
const DURATION_ABI = parseAbiParameters('string tag, address adapter, uint256 duration');

export type MidnightFamilyCollateral = {
  token: string;
  symbol?: string | null;
  /** WAD. */
  lltv: string;
  liquidationCursor: string;
  oracle: string;
};

/** What a Vault V2 cap that only a Midnight adapter uses limits. */
export type MidnightCapTarget =
  | {
      /** Every maturity of one set of loan terms, on every Midnight adapter of the vault. */
      kind: 'family';
      collaterals: MidnightFamilyCollateral[];
      rcfThreshold: string;
      liquidatorGate: string;
      enterGate: string;
    }
  | {
      /** Loans of one adapter with at least this much time left. */
      kind: 'duration';
      adapterAddress: string;
      durationSeconds: number;
    };

/**
 * Midnight cap idData → what it limits; null for any other idData. The decoded value must
 * encode back to the same bytes, because the cap id is the hash of those bytes.
 */
export function decodeMidnightCapIdData(idData: string): MidnightCapTarget | null {
  const data = idData as Hex;
  let tag: string;
  try {
    [tag] = decodeAbiParameters([{ type: 'string' }], data);
  } catch {
    return null;
  }
  try {
    if (tag === DURATION_TAG) {
      const args = decodeAbiParameters(DURATION_ABI, data);
      if (encodeAbiParameters(DURATION_ABI, args).toLowerCase() !== data.toLowerCase()) return null;
      const durationSeconds = Number(args[2]);
      return Number.isSafeInteger(durationSeconds)
        ? { kind: 'duration', adapterAddress: args[1], durationSeconds }
        : null;
    }
    if (tag === FAMILY_TAG) {
      const args = decodeAbiParameters(FAMILY_ABI, data);
      if (encodeAbiParameters(FAMILY_ABI, args).toLowerCase() !== data.toLowerCase()) return null;
      return {
        kind: 'family',
        collaterals: args[1].map((c) => ({
          token: c.token,
          lltv: c.lltv.toString(),
          liquidationCursor: c.liquidationCursor.toString(),
          oracle: c.oracle,
        })),
        rcfThreshold: args[2].toString(),
        liquidatorGate: args[3],
        enterGate: args[4],
      };
    }
  } catch {
    /* tag matched but the rest does not decode */
  }
  return null;
}

/** Family cap idData for one set of loan terms. The collateral order is the market's own. */
export function encodeMidnightFamilyCapIdData(terms: {
  collaterals: ReadonlyArray<Pick<MidnightFamilyCollateral, 'token' | 'lltv' | 'liquidationCursor' | 'oracle'>>;
  rcfThreshold: string;
  liquidatorGate: string;
  enterGate: string;
}): Hex {
  return encodeAbiParameters(FAMILY_ABI, [
    FAMILY_TAG,
    terms.collaterals.map((c) => ({
      token: c.token as Address,
      lltv: BigInt(c.lltv),
      liquidationCursor: BigInt(c.liquidationCursor),
      oracle: c.oracle as Address,
    })),
    BigInt(terms.rcfThreshold),
    terms.liquidatorGate as Address,
    terms.enterGate as Address,
  ]);
}

/** True when `idData` hashes to `capId`: only then may it be sent to the vault. */
export function capIdDataMatches(idData: string, capId: string): boolean {
  try {
    return keccak256(idData as Hex).toLowerCase() === capId.toLowerCase();
  } catch {
    return false;
  }
}

const DAY = 86_400;

export function formatDurationDays(seconds: number): string {
  const days = seconds / DAY;
  const text = Number.isInteger(days) ? String(days) : days.toFixed(1);
  return `${text} day${days === 1 ? '' : 's'}`;
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function lltvPercent(wad: string): string {
  return `${Number((Number(wad) / 1e16).toFixed(1))}%`;
}

/** `Loans due in 30 days or more` / `cbBTC 86% + WETH 86%`. */
export function midnightCapLabel(target: MidnightCapTarget): string {
  if (target.kind === 'duration') {
    return `Loans due in ${formatDurationDays(target.durationSeconds)} or more`;
  }
  const collaterals = target.collaterals
    .map((c) => `${c.symbol ?? shortAddress(c.token)} ${lltvPercent(c.lltv)}`)
    .join(' + ');
  const gated = [target.liquidatorGate, target.enterGate].some(
    (gate) => !isAddressEqual(gate as Address, zeroAddress)
  );
  return `${collaterals || 'No collateral'}${gated ? ' (gated)' : ''}`;
}

/** One fixed-rate loan position the adapter holds. */
export type MidnightAdapterPosition = {
  marketId: string;
  /** Unix seconds. */
  maturity: number;
  /** What borrowers owe the vault at maturity, raw loan-token units (after pending fees). */
  creditAssets: string;
  /**
   * Value now, the way the adapter reports `realAssets()`: credit discounted to today. Null when
   * the rate is unknown: never assumed to be the full credit.
   */
  valueAssets: string | null;
  valueUsd: number | null;
  /** Simple yearly rate (fraction) locked in at purchase; null when Morpho has none. */
  apr: number | null;
  collaterals: Array<{ token: string; symbol: string | null; lltv: string }>;
  /**
   * What borrowers have already repaid and the vault can pull back now, before or after maturity
   * (raw units, read on chain). Null when it could not be read: unknown, never "nothing repaid".
   */
  repaidAssets: string | null;
  /** `deallocate` data for this loan's market; null with `repaidAssets`. */
  marketData: Hex | null;
};

/** Adapter settings read on chain; null fields could not be read. */
export type MidnightAdapterLimits = {
  /** Longest time to maturity it may buy, seconds. */
  maxTtmSeconds: number | null;
  maxMarkets: number | null;
  /** Lowest yearly rate (fraction) it may lend at. */
  minBuyRate: number | null;
  /** Highest yearly rate (fraction) it may sell a loan at (a higher rate is a lower price). */
  maxSellRate: number | null;
};

export type MidnightAdapterState = {
  /** Null when the Morpho read failed: unknown, never "no loans". */
  positions: MidnightAdapterPosition[] | null;
  limits: MidnightAdapterLimits | null;
};

const SECONDS_PER_YEAR = 31_536_000;
const RATE_SCALE = 1_000_000_000_000n;

/**
 * Value of a loan before maturity: `credit / (1 + rate × time left)`, simple interest, as in the
 * adapter's `realAssets()`. Checked against a live adapter (`midnight-adapter.test.ts`). From
 * maturity on it is worth its full credit. Null when the rate is
 * unknown before maturity: the discount cannot be worked out.
 */
export function midnightPositionValue(
  credit: bigint,
  apr: number | null,
  maturity: number,
  nowSeconds: number
): bigint | null {
  const left = maturity - nowSeconds;
  if (credit <= 0n) return 0n;
  if (left <= 0 || apr === 0) return credit;
  if (apr === null || !Number.isFinite(apr) || apr < 0) return null;
  const growth = BigInt(Math.round(((apr * left) / SECONDS_PER_YEAR) * Number(RATE_SCALE)));
  return (credit * RATE_SCALE) / (RATE_SCALE + growth);
}

/**
 * What a loan earns now, as a yearly compounded rate like the variable markets' APY. Its value is
 * `credit / (1 + rate × time left)`, so it grows at `rate / (1 + rate × time left)`. 0 once matured;
 * null when the rate is unknown.
 */
export function midnightLoanApy(apr: number | null, maturity: number, nowSeconds: number): number | null {
  const left = maturity - nowSeconds;
  if (left <= 0) return 0;
  if (apr === null || !Number.isFinite(apr) || apr < 0) return null;
  return Math.expm1(apr / (1 + (apr * left) / SECONDS_PER_YEAR));
}

/** Value-weighted APY of an adapter's loans; null when it has none or one is unknown. */
export function midnightAdapterApy(
  loans: ReadonlyArray<{ valueAssets: string | null; apr: number | null; maturity: number }>,
  nowSeconds: number
): number | null {
  let weighted = 0;
  let total = 0;
  for (const loan of loans) {
    const apy = midnightLoanApy(loan.apr, loan.maturity, nowSeconds);
    if (apy === null || loan.valueAssets === null) return null;
    weighted += Number(loan.valueAssets) * apy;
    total += Number(loan.valueAssets);
  }
  return total > 0 ? weighted / total : null;
}

export type MidnightAdapterSummary = {
  loans: number;
  /** Value-weighted fixed rate (fraction); null when nothing is lent or a rate is unknown. */
  apr: number | null;
  /** Earliest maturity still ahead, unix seconds. */
  nextMaturity: number | null;
  /** Loans past maturity: repaid (or overdue) money waiting to be pulled back to the vault. */
  matured: number;
  /** Owed on loans maturing within `MIDNIGHT_DUE_SOON_DAYS`, matured ones left out. */
  dueSoonAssets: bigint;
};

export const MIDNIGHT_DUE_SOON_DAYS = 30;

/** Below this share of the vault, the cash users can withdraw is called low. */
export const LOW_CASH_FRACTION = 0.1;

/** Withdrawable cash as a share of the vault (0–1); null when either is unknown or the vault is empty. */
export function withdrawableFraction(
  liquidity: string | null | undefined,
  totalAssets: string | null | undefined
): number | null {
  if (!liquidity || !totalAssets) return null;
  try {
    const total = BigInt(totalAssets);
    return total > 0n ? Number(BigInt(liquidity)) / Number(total) : null;
  } catch {
    return null;
  }
}

export function summarizeMidnightPositions(
  positions: readonly MidnightAdapterPosition[],
  nowSeconds: number
): MidnightAdapterSummary {
  let weighted = 0;
  let weight = 0;
  let rateUnknown = false;
  let nextMaturity: number | null = null;
  let matured = 0;
  let dueSoonAssets = 0n;
  for (const p of positions) {
    if (p.maturity <= nowSeconds) matured += 1;
    else {
      nextMaturity = nextMaturity === null ? p.maturity : Math.min(nextMaturity, p.maturity);
      if (p.maturity - nowSeconds <= MIDNIGHT_DUE_SOON_DAYS * 86_400) dueSoonAssets += BigInt(p.creditAssets);
    }
    // A matured loan no longer earns.
    const apr = p.maturity > nowSeconds ? p.apr : 0;
    if (apr === null || p.valueAssets === null) rateUnknown = true;
    else {
      weighted += apr * Number(p.valueAssets);
      weight += Number(p.valueAssets);
    }
  }
  return {
    loans: positions.length,
    apr: weight > 0 && !rateUnknown ? weighted / weight : null,
    nextMaturity,
    matured,
    dueSoonAssets,
  };
}

export const MIDNIGHT_MARKET_ABI = parseAbiParameters([
  'Market market',
  'struct Market { uint256 chainId; address midnight; address loanToken; CollateralParams[] collateralParams; uint256 maturity; uint256 rcfThreshold; address enterGate; address liquidatorGate; }',
  'struct CollateralParams { address token; uint256 lltv; uint256 liquidationCursor; address oracle; }',
]);

/** Midnight stores each market as contract code at a CREATE2 address (salt 0); this is its prefix. */
const MARKET_CODE_PREFIX = '0x600b380380600b5f395ff3';

/** Market id of `deallocate` data (`IdLib.toId`), with what the loan is; null for other data. */
export function decodeMidnightMarketData(
  data: string
): { marketId: Hex; maturity: number; collaterals: Array<{ token: string; lltv: string }> } | null {
  try {
    const [market] = decodeAbiParameters(MIDNIGHT_MARKET_ABI, data as Hex);
    if (encodeAbiParameters(MIDNIGHT_MARKET_ABI, [market]).toLowerCase() !== data.toLowerCase()) return null;
    const maturity = Number(market.maturity);
    if (!Number.isSafeInteger(maturity)) return null;
    return {
      marketId: keccak256(
        concat(['0xff', market.midnight, pad('0x00', { size: 32 }), keccak256(concat([MARKET_CODE_PREFIX, data as Hex]))])
      ),
      maturity,
      collaterals: market.collateralParams.map((c) => ({ token: c.token, lltv: c.lltv.toString() })),
    };
  } catch {
    return null;
  }
}

/**
 * The `deallocate` arguments that pull a loan's repaid money back to the vault. Null when nothing
 * is repaid, the amount is unknown, or the data is not this loan's market.
 */
export function midnightRepayment(
  position: Pick<MidnightAdapterPosition, 'marketId' | 'repaidAssets' | 'marketData'>
): { data: Hex; assets: bigint } | null {
  if (!position.repaidAssets || !position.marketData) return null;
  const assets = BigInt(position.repaidAssets);
  if (assets <= 0n) return null;
  const market = decodeMidnightMarketData(position.marketData);
  return market?.marketId === position.marketId.toLowerCase() ? { data: position.marketData, assets } : null;
}

/** Per-second WAD rate → yearly fraction. */
export function midnightRatePerYear(perSecondWad: bigint): number {
  return (Number(perSecondWad) / 1e18) * SECONDS_PER_YEAR;
}

/**
 * What the adapter holds against one duration cap: face value of the loans with at least that
 * much time left. The adapter checks these caps itself and the vault never books them, so the
 * vault's `allocation(id)` (and Morpho REST) always say 0.
 */
export function midnightDurationExposure(
  loans: ReadonlyArray<{ creditAssets: string; maturity: number }>,
  durationSeconds: number,
  nowSeconds: number
): bigint {
  return loans.reduce(
    (sum, loan) => (loan.maturity - nowSeconds >= durationSeconds ? sum + BigInt(loan.creditAssets) : sum),
    0n
  );
}

/**
 * Fills in what duration caps hold, and drops the removed ones (cap and use both 0). An empty
 * allocation (shown as a dash) means unknown.
 */
export function withMidnightDurationExposure<T extends { allocation: string; absoluteCap: string; midnight?: MidnightCapTarget | null }>(
  caps: readonly T[],
  adapters: ReadonlyArray<{ adapterAddress: string; midnight?: MidnightAdapterState | null }> | null | undefined,
  nowSeconds: number
): T[] {
  return caps.flatMap((cap) => {
    if (cap.midnight?.kind !== 'duration') return [cap];
    const { adapterAddress, durationSeconds } = cap.midnight;
    const adapter = adapters?.find((a) => a.adapterAddress.toLowerCase() === adapterAddress.toLowerCase());
    // A cap for an adapter the vault does not have holds nothing.
    const loans = adapters && !adapter ? [] : adapter?.midnight?.positions;
    const allocation = loans ? midnightDurationExposure(loans, durationSeconds, nowSeconds).toString() : '';
    return allocation === '0' && cap.absoluteCap === '0' ? [] : [{ ...cap, allocation }];
  });
}
