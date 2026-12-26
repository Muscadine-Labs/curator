import { decodeFunctionData, toFunctionSelector, type Hex } from 'viem';
import type { VaultV2PendingItem } from '@/app/api/vaults/[id]/pending/route';
import { formatPercentage, formatRawTokenAmount } from '@/lib/format/number';
import { formatDurationDays, midnightRatePerYear } from '@/lib/morpho/midnight-adapter';
import type { TxPreview } from '@/lib/morpho/tx-preview';
import { formatTimelockDuration } from '@/lib/morpho/vault-v2-timelocks';
import { midnightAdapterAbi } from '@/lib/onchain/midnight-adapter-abi';
import { decodeMultiSend, isKnownMultiSend } from '@/lib/safe/multisend';

/** What each timelocked adapter function does, in the order the Timelocks tab lists them. */
export const MIDNIGHT_TIMELOCKED_FUNCTIONS = {
  increaseMaxTtm: { title: 'Allow longer loans', description: 'Raise the longest loan the adapter may buy' },
  increaseMaxMarkets: { title: 'Allow more markets', description: 'Raise how many markets the adapter may lend in at once' },
  decreaseMinNetBuyRate: { title: 'Allow lower rates', description: 'Lower the lowest yearly rate the adapter may lend at' },
  increaseMaxNetSellRate: { title: 'Allow cheaper sales', description: 'Raise the highest rate a loan may be sold at (a higher rate is a lower price)' },
  increaseShortfallAllowance: { title: 'Allow losses on sales', description: 'Raise how much loan sales may lose against value today' },
  setForceSellable: { title: 'Allow a forced sale', description: 'Let one loan be sold at a loss, past the normal rate and loss limits' },
  forceRemove: { title: 'Write off a loan', description: 'Permanently drop one loan from the vault without recovering its money' },
  setSkimRecipient: { title: 'Set skim recipient', description: 'Choose who can collect tokens left in the adapter' },
  increaseTimelock: { title: 'Lengthen a delay', description: 'Raise the waiting period of an adapter function' },
  decreaseTimelock: { title: 'Shorten a delay', description: 'Lower the waiting period of an adapter function. It waits out the delay being shortened' },
  abdicate: { title: 'Disable a function', description: 'Permanently disable an adapter function' },
} as const;

export type MidnightTimelockedFunction = keyof typeof MIDNIGHT_TIMELOCKED_FUNCTIONS;

export const MIDNIGHT_TIMELOCKED_NAMES = Object.keys(MIDNIGHT_TIMELOCKED_FUNCTIONS) as MidnightTimelockedFunction[];

const isTimelocked = (name: string): name is MidnightTimelockedFunction => name in MIDNIGHT_TIMELOCKED_FUNCTIONS;

/** Selector of a timelocked adapter function. */
export function midnightSelector(name: MidnightTimelockedFunction): Hex {
  const item = midnightAdapterAbi.find((entry) => entry.name === name);
  if (!item) throw new Error(`Unknown Midnight adapter function ${name}`);
  return toFunctionSelector(item);
}

function titleForSelector(selector: Hex): string {
  const name = MIDNIGHT_TIMELOCKED_NAMES.find((n) => midnightSelector(n) === selector.toLowerCase());
  return name ? `“${MIDNIGHT_TIMELOCKED_FUNCTIONS[name].title}”` : `function ${selector}`;
}

export type MidnightTimelocksResponse = {
  vaultAddress: string;
  adapters: Array<{
    address: string;
    /** False while the vault's own `addAdapter` is still pending. */
    added: boolean;
    timelocks: Array<{ functionName: MidnightTimelockedFunction; durationSeconds: number; abdicated: boolean }>;
    pending: VaultV2PendingItem[];
  }>;
  /** Why the pending list could not be read; null when it was. Never treat a failed read as "none". */
  pendingError: string | null;
  /** Unix seconds: changes submitted before this may be missing. Null when the history was read whole. */
  pendingSince: number | null;
};

type AdapterCall = { functionName: string; args: readonly unknown[] };

function decodeAdapterCall(data: Hex): AdapterCall | null {
  try {
    const { functionName, args } = decodeFunctionData({ abi: midnightAdapterAbi, data });
    return { functionName, args: (args ?? []) as readonly unknown[] };
  } catch {
    return null;
  }
}

/** Name and plain-words effect of one timelocked adapter call; null when it is not one. */
export function describeMidnightAdapterCall(
  data: Hex,
  asset?: { symbol?: string | null; decimals?: number | null }
): { functionName: MidnightTimelockedFunction; title: string; summary: string } | null {
  const call = decodeAdapterCall(data);
  if (!call || !isTimelocked(call.functionName)) return null;
  const [first, second] = call.args;
  const summary = ((): string => {
    switch (call.functionName) {
      case 'increaseMaxTtm':
        return `Longest loan → ${formatDurationDays(Number(first as bigint))}`;
      case 'increaseMaxMarkets':
        return `Markets at once → ${String(first)}`;
      case 'decreaseMinNetBuyRate':
        return `Lowest lending rate → ${formatPercentage(midnightRatePerYear(first as bigint) * 100, 2)} a year`;
      case 'increaseMaxNetSellRate':
        return `Highest sale rate → ${formatPercentage(midnightRatePerYear(first as bigint) * 100, 2)} a year`;
      case 'increaseShortfallAllowance':
        return asset?.decimals != null
          ? `Allowed loss on sales +${formatRawTokenAmount(first as bigint, asset.decimals)} ${asset.symbol ?? ''}`.trim()
          : `Allowed loss on sales +${String(first)} raw units`;
      case 'setForceSellable':
        return `Loan ${String(first)} can be sold at a loss`;
      case 'forceRemove':
        return `Loan ${String(first)} is dropped from the vault. This cannot be undone`;
      case 'setSkimRecipient':
        return `Recipient → ${String(first)}`;
      case 'increaseTimelock':
      case 'decreaseTimelock':
        return `Delay for ${titleForSelector(first as Hex)} → ${formatTimelockDuration(Number(second as bigint))}`;
      default:
        return `${titleForSelector(first as Hex)} can never be used again`;
    }
  })();
  return { functionName: call.functionName, title: MIDNIGHT_TIMELOCKED_FUNCTIONS[call.functionName].title, summary };
}

/** Calls to an adapter with its `multicall` unwrapped; null when any part does not decode. */
function flattenAdapterCalls(data: Hex): AdapterCall[] | null {
  const call = decodeAdapterCall(data);
  if (!call) return null;
  if (call.functionName !== 'multicall') return [call];
  const out: AdapterCall[] = [];
  for (const inner of call.args[0] as readonly Hex[]) {
    const calls = flattenAdapterCalls(inner);
    if (!calls) return null;
    out.push(...calls);
  }
  return out;
}

/**
 * Calldata one executed Safe transaction submitted to `adapter`: a direct call, the adapter's own
 * `multicall`, or calls inside a MultiSend batch. An inner call that does not decode is skipped (it
 * is some other adapter function), never the rest of the batch.
 */
export function midnightSubmitsFromSafeTx(tx: { to: string; data: string | null }, adapter: string): Hex[] {
  if (!tx.data) return [];
  const target = adapter.toLowerCase();
  const direct = tx.to.toLowerCase() === target ? [tx.data as Hex] : [];
  const batched = isKnownMultiSend(tx.to)
    ? (decodeMultiSend(tx.data as Hex) ?? []).filter((c) => c.to.toLowerCase() === target).map((c) => c.data)
    : [];
  const submits = (data: Hex): Hex[] => {
    const call = decodeAdapterCall(data);
    if (call?.functionName === 'multicall') return (call.args[0] as readonly Hex[]).flatMap(submits);
    return call?.functionName === 'submit' ? [(call.args[0] as Hex).toLowerCase() as Hex] : [];
  };
  return [...direct, ...batched].flatMap(submits);
}

/**
 * Preview of a Safe transaction that submits or revokes adapter changes. Null unless every call in it
 * is a known one. The title does not say Midnight: other Morpho adapters share some of these functions.
 */
export function buildMidnightAdapterPreview(to: string, data: Hex): TxPreview | null {
  const calls = flattenAdapterCalls(data);
  if (!calls?.length) return null;
  const changes: TxPreview['changes'] = [];
  for (const call of calls) {
    if (call.functionName !== 'submit' && call.functionName !== 'revoke') return null;
    const inner = describeMidnightAdapterCall(call.args[0] as Hex);
    if (!inner) return null;
    changes.push(
      call.functionName === 'revoke'
        ? { action: 'revoke', label: inner.title, subtitle: inner.summary, before: inner.summary, after: 'Cancelled' }
        : { action: 'call', label: `Submit: ${inner.title}`, subtitle: inner.summary }
    );
  }
  return {
    title: 'Adapter change',
    description: `Decoded from calldata. Sent to ${to}.`,
    changes,
    footnote: calls.some((c) => c.functionName === 'submit')
      ? 'Submitting only starts the adapter’s waiting period. Someone must accept the change afterwards.'
      : null,
  };
}
