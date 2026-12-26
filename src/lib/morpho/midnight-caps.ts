import { encodeAbiParameters, keccak256, type Address, type Hex } from 'viem';
import type { VaultV2PendingItem } from '@/app/api/vaults/[id]/pending/route';
import { parseHumanTokenInput } from '@/lib/format/allocation-display';
import {
  capIdDataMatches,
  decodeMidnightCapIdData,
  decodeMidnightMarketData,
  encodeMidnightFamilyCapIdData,
  isMidnightAdapter,
  MIDNIGHT_MARKET_ABI,
  type MidnightFamilyCollateral,
} from '@/lib/morpho/midnight-adapter';
import type { MidnightMarketRow } from '@/lib/morpho/midnight-markets';
import type { TxPreviewChange } from '@/lib/morpho/tx-preview';
import { formatCapRelative, formatCapTokenAmount } from '@/lib/morpho/v2-cap-format';
import { encodeCollateralCapIdData } from '@/lib/morpho/v2-id-data';
import { v2WriteConfigs } from '@/lib/onchain/vault-writes';

/**
 * Submitting fixed-rate (Midnight) market caps. Pure and safe to import from client components.
 * A loan needs a cap on its terms (the family) and on every token it accepts as collateral, next
 * to the adapter and maturity caps: `docs/midnight-adapter.md`.
 */

const MAX_UINT128 = 2n ** 128n - 1n;
const WAD = 10n ** 18n;

/** One set of loan terms, with the markets (maturities) still open for it. */
export type MidnightLoanTerms = {
  /** Family cap id: `keccak256(idData)`. */
  capId: Hex;
  idData: Hex;
  collaterals: MidnightFamilyCollateral[];
  gated: boolean;
  /** Any open maturity is on Morpho's list. */
  listed: boolean;
  /** Unix seconds, soonest first. */
  maturities: number[];
  /** Filled size of the open maturities, raw loan-token units. */
  sizeAssets: string;
};

const ZERO = '0x0000000000000000000000000000000000000000';

/**
 * Open markets of one loan token, grouped by loan terms. A row is used only when its terms hash
 * to its own market id: a cap built from wrong terms would be accepted and never match a loan.
 */
export function groupMidnightLoanTerms(
  rows: readonly MidnightMarketRow[],
  options: { chainId: number; midnight: Address; loanToken: string; nowSeconds: number }
): { terms: MidnightLoanTerms[]; skipped: number } {
  const byId = new Map<Hex, MidnightLoanTerms>();
  let skipped = 0;
  for (const row of rows) {
    const maturity = Number(row.maturity);
    if (row.loan_token?.toLowerCase() !== options.loanToken.toLowerCase()) continue;
    if (Number.isFinite(maturity) && maturity <= options.nowSeconds) continue;
    try {
      // Midnight stores collaterals by token address; REST returns some markets in another order.
      const collaterals = (row.collaterals ?? [])
        .map((c) => ({
          token: c.token!,
          lltv: c.lltv!,
          liquidationCursor: c.liquidation_cursor!,
          oracle: c.oracle!,
        }))
        .sort((a, b) => (BigInt(a.token) < BigInt(b.token) ? -1 : 1));
      const enterGate = row.enter_gate!;
      const liquidatorGate = row.liquidator_gate!;
      const data = encodeAbiParameters(MIDNIGHT_MARKET_ABI, [
        {
          chainId: BigInt(options.chainId),
          midnight: options.midnight,
          loanToken: row.loan_token as Address,
          collateralParams: collaterals.map((c) => ({
            token: c.token as Address,
            lltv: BigInt(c.lltv),
            liquidationCursor: BigInt(c.liquidationCursor),
            oracle: c.oracle as Address,
          })),
          maturity: BigInt(maturity),
          rcfThreshold: BigInt(row.rcf_threshold!),
          enterGate: enterGate as Address,
          liquidatorGate: liquidatorGate as Address,
        },
      ]);
      if (decodeMidnightMarketData(data)?.marketId !== row.market_id?.toLowerCase()) {
        skipped += 1;
        continue;
      }
      const idData = encodeMidnightFamilyCapIdData({
        collaterals,
        rcfThreshold: row.rcf_threshold!,
        liquidatorGate,
        enterGate,
      });
      const capId = keccak256(idData);
      const known = byId.get(capId);
      const size = BigInt(row.total_units ?? '0');
      if (known) {
        known.maturities.push(maturity);
        known.listed ||= row.listed === true;
        known.sizeAssets = (BigInt(known.sizeAssets) + size).toString();
      } else {
        byId.set(capId, {
          capId,
          idData,
          collaterals,
          gated: [enterGate, liquidatorGate].some((gate) => gate.toLowerCase() !== ZERO),
          listed: row.listed === true,
          maturities: [maturity],
          sizeAssets: size.toString(),
        });
      }
    } catch {
      skipped += 1;
    }
  }
  const terms = [...byId.values()];
  for (const t of terms) t.maturities.sort((a, b) => a - b);
  return { terms: terms.sort((a, b) => (BigInt(b.sizeAssets) > BigInt(a.sizeAssets) ? 1 : -1)), skipped };
}

/** Live cap on chain, raw strings. */
export type LiveCap = { absoluteCap: string; relativeCap: string; allocation: string };

export type MidnightCapOption = MidnightLoanTerms & {
  /** Null when the read failed: unknown, never "no cap". */
  cap: LiveCap | null;
};

export type MidnightCapOptionsResponse = {
  vaultAddress: string;
  options: MidnightCapOption[];
  /** Collateral-token caps, by lowercase token. Shared with the variable-rate markets. */
  collateralCaps: Record<string, LiveCap | null>;
  warning: string | null;
};

/** The vault lends on Midnight, or is about to: its adapter, a cap or a pending cap says so. */
export function vaultUsesMidnight(
  governance: {
    adapters: ReadonlyArray<{ __typename?: string | null; type?: string | null }>;
    caps: ReadonlyArray<{ midnight?: unknown }>;
  },
  pending: ReadonlyArray<Pick<VaultV2PendingItem, 'decoded'>> | undefined
): boolean {
  return (
    governance.adapters.some((a) => isMidnightAdapter(a)) ||
    governance.caps.some((c) => c.midnight != null) ||
    (pending ?? []).some(
      ({ decoded }) =>
        decoded.type === 'IncreaseCap' && decoded.idData != null && decodeMidnightCapIdData(decoded.idData) !== null
    )
  );
}

/** One editable cap in the form. */
export type MidnightCapRow = {
  capId: Hex;
  idData: Hex;
  kind: 'family' | 'collateral';
  label: string;
  live: LiveCap | null;
  /** Increases already waiting in the timelock. */
  pending: Array<{ kind: 'absolute' | 'relative'; value: bigint; data: string }>;
};

export function midnightCapRows(
  option: MidnightCapOption,
  collateralCaps: MidnightCapOptionsResponse['collateralCaps'],
  pending: ReadonlyArray<Pick<VaultV2PendingItem, 'data' | 'functionName' | 'decoded'>>,
  label: string
): MidnightCapRow[] {
  const pendingFor = (capId: Hex): MidnightCapRow['pending'] =>
    pending.flatMap(({ data, functionName, decoded }) =>
      decoded.type === 'IncreaseCap' && decoded.idData && capIdDataMatches(decoded.idData, capId)
        ? [
            {
              kind: functionName === 'increaseRelativeCap' ? ('relative' as const) : ('absolute' as const),
              value: BigInt(decoded.cap),
              data: data.toLowerCase(),
            },
          ]
        : []
    );
  return [
    {
      capId: option.capId,
      idData: option.idData,
      kind: 'family',
      label,
      live: option.cap,
      pending: pendingFor(option.capId),
    },
    ...option.collaterals.map((c): MidnightCapRow => {
      const idData = encodeCollateralCapIdData(c.token);
      const capId = keccak256(idData);
      return {
        capId,
        idData,
        kind: 'collateral',
        label: `Collateral ${c.symbol ?? `${c.token.slice(0, 6)}…${c.token.slice(-4)}`}`,
        live: collateralCaps[c.token.toLowerCase()] ?? null,
        pending: pendingFor(capId),
      };
    }),
  ];
}

export type MidnightCapInputs = Record<string, { absolute: string; relative: string } | undefined>;

export type MidnightCapPlan = {
  /** `submit` calls for one vault `multicall`. Empty while there is an error. */
  calls: Hex[];
  changes: TxPreviewChange[];
  /** By cap id. */
  errors: Record<string, string>;
  /** Caps that would still be 0 once everything pending and submitted is accepted. */
  stillBlocking: string[];
};

function parseAbsolute(text: string, symbol: string | null | undefined, decimals: number): bigint | string {
  let value: bigint;
  try {
    value = parseHumanTokenInput(text, symbol, decimals);
  } catch {
    return 'Invalid token amount.';
  }
  if (value <= 0n) return 'Enter an amount above 0.';
  return value > MAX_UINT128 ? 'That amount is too large for a cap.' : value;
}

/** Percent → WAD, exact. Plain decimals only: `Number()` would also take `1e1`. */
function parseRelative(text: string): bigint | string {
  const match = /^(\d+)?(?:\.(\d{0,16}))?$/.exec(text);
  if (!match || !(match[1] || match[2])) return 'Relative cap must be a percentage up to 100.';
  const value = BigInt(`${match[1] ?? '0'}${(match[2] ?? '').padEnd(16, '0')}`);
  if (value <= 0n || value > WAD) return 'Relative cap must be above 0% and at most 100%.';
  return value;
}

/** Turns the form into `submit` calls. A blank field leaves that cap as it is. */
export function planMidnightCaps(
  rows: readonly MidnightCapRow[],
  inputs: MidnightCapInputs,
  asset: { symbol: string | null | undefined; decimals: number }
): MidnightCapPlan {
  const calls: Hex[] = [];
  const changes: TxPreviewChange[] = [];
  const errors: Record<string, string> = {};
  const stillBlocking: string[] = [];

  for (const row of rows) {
    const input = inputs[row.capId];
    let blocked = false;
    for (const kind of ['absolute', 'relative'] as const) {
      const text = (input?.[kind] ?? '').trim();
      const waiting = row.pending.filter((p) => p.kind === kind);
      const current = row.live ? BigInt(kind === 'absolute' ? row.live.absoluteCap : row.live.relativeCap) : null;
      if (!text) {
        blocked ||= current === 0n && waiting.length === 0;
        continue;
      }
      if (current === null) {
        errors[row.capId] ??= 'The current cap could not be read. Reload before changing it.';
        continue;
      }
      const value = kind === 'absolute' ? parseAbsolute(text, asset.symbol, asset.decimals) : parseRelative(text);
      if (typeof value === 'string') {
        errors[row.capId] ??= value;
        continue;
      }
      if (value <= current) {
        errors[row.capId] ??= `The new ${kind} cap must be above the current one. Lower caps on the Sentinel tab.`;
        continue;
      }
      // One waiting increase per cap: with two, accepting the higher first makes the other revert.
      if (waiting.length > 0) {
        errors[row.capId] ??= `An increase of this ${kind} cap is already waiting. Accept or revoke it first.`;
        continue;
      }
      calls.push(v2WriteConfigs.encodeSubmitCapIncrease(kind, row.idData, value));
      const show = (raw: bigint) =>
        kind === 'absolute'
          ? formatCapTokenAmount(raw.toString(), asset.symbol, asset.decimals)
          : formatCapRelative(raw.toString());
      changes.push({
        action: kind === 'absolute' ? 'increase_absolute_cap' : 'increase_relative_cap',
        label: row.label,
        subtitle: row.kind === 'family' ? 'Fixed-rate loan terms, every maturity' : 'Shared with variable-rate markets',
        before: show(current),
        after: show(value),
      });
    }
    if (blocked) stillBlocking.push(row.label);
  }
  const failed = Object.keys(errors).length > 0;
  return { calls: failed ? [] : calls, changes: failed ? [] : changes, errors, stillBlocking };
}
