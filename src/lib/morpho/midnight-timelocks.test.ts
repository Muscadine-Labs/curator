import { describe, expect, it } from 'vitest';
import { concatHex, encodeAbiParameters, encodeFunctionData, encodePacked, parseAbiParameters, size, type Hex } from 'viem';
import realTxs from '@/lib/morpho/fixtures-midnight-submits.json';
import {
  buildMidnightAdapterPreview,
  describeMidnightAdapterCall,
  MIDNIGHT_TIMELOCKED_NAMES,
  midnightSelector,
  midnightSubmitsFromSafeTx,
} from '@/lib/morpho/midnight-timelocks';
import { buildPendingAcceptCalldata, buildPendingRevokeCalldata, pendingItemTitle } from '@/lib/morpho/pending-accept';
import { midnightAdapterAbi } from '@/lib/onchain/midnight-adapter-abi';

const ADAPTER = '0xFAEE7630168d6812B223276EDeAb641eaC887179';
const OTHER = '0xa93a142eb80CFaF1C35319e34CB12Ed8803ef7D6';
/** Canonical MultiSendCallOnly 1.4.1. */
const MULTI_SEND = '0x9641d764fc13c8B624c04430C7356C1C7C8102e2';
const LOAN = `0x${'ab'.repeat(32)}` as Hex;

const longer = encodeFunctionData({ abi: midnightAdapterAbi, functionName: 'increaseMaxTtm', args: [25_920_000n] });
const writeOff = encodeFunctionData({ abi: midnightAdapterAbi, functionName: 'forceRemove', args: [LOAN] });
const submit = (data: Hex) => encodeFunctionData({ abi: midnightAdapterAbi, functionName: 'submit', args: [data] });
const revoke = (data: Hex) => encodeFunctionData({ abi: midnightAdapterAbi, functionName: 'revoke', args: [data] });
const multicall = (data: Hex[]) => encodeFunctionData({ abi: midnightAdapterAbi, functionName: 'multicall', args: [data] });
const multiSend = (calls: Array<{ to: Hex; data: Hex }>) =>
  concatHex([
    '0x8d80ff0a',
    encodeAbiParameters(parseAbiParameters('bytes'), [
      concatHex(
        calls.map((c) =>
          encodePacked(['uint8', 'address', 'uint256', 'uint256', 'bytes'], [0, c.to, 0n, BigInt(size(c.data)), c.data])
        )
      ),
    ]),
  ]);

describe('midnightSubmitsFromSafeTx', () => {
  it('finds what the Curator Safe really submitted, matching the adapters’ Submit events', () => {
    expect(realTxs.length).toBeGreaterThan(0);
    for (const tx of realTxs) {
      expect(midnightSubmitsFromSafeTx(tx, tx.to)).toEqual(tx.submits);
      expect(midnightSubmitsFromSafeTx(tx, '0x0000000000000000000000000000000000000001')).toEqual([]);
    }
  });

  it('reads a MultiSend batch, for the asked adapter only', () => {
    const to = MULTI_SEND;
    const data = multiSend([
      { to: ADAPTER, data: multicall([submit(longer), longer, submit(writeOff)]) },
      { to: OTHER, data: submit(longer) },
    ]);
    expect(midnightSubmitsFromSafeTx({ to, data }, ADAPTER)).toEqual([longer, writeOff]);
    expect(midnightSubmitsFromSafeTx({ to, data }, OTHER)).toEqual([longer]);
  });

  it('keeps the submissions next to a call it does not know', () => {
    expect(midnightSubmitsFromSafeTx({ to: ADAPTER, data: multicall(['0xdeadbeef', submit(longer)]) }, ADAPTER)).toEqual([longer]);
    expect(midnightSubmitsFromSafeTx({ to: ADAPTER, data: null }, ADAPTER)).toEqual([]);
  });
});

describe('describeMidnightAdapterCall', () => {
  const describeCall = (functionName: string, args: readonly unknown[], asset?: { symbol: string; decimals: number }) =>
    describeMidnightAdapterCall(encodeFunctionData({ abi: midnightAdapterAbi, functionName, args } as never), asset)?.summary;

  it('says what each change does', () => {
    expect(describeCall('increaseMaxTtm', [25_920_000n])).toBe('Longest loan → 300 days');
    expect(describeCall('decreaseMinNetBuyRate', [951_293_759n])).toBe('Lowest lending rate → 3.00% a year');
    expect(describeCall('increaseShortfallAllowance', [1_500_000n], { symbol: 'USDC', decimals: 6 })).toBe(
      'Allowed loss on sales +1.50 USDC'
    );
    expect(describeCall('increaseShortfallAllowance', [1_500_000n])).toContain('raw units');
    expect(describeCall('decreaseTimelock', [midnightSelector('forceRemove'), 0n])).toBe('Delay for “Write off a loan” → Instant');
    expect(describeCall('abdicate', ['0xdeadbeef'])).toBe('function 0xdeadbeef can never be used again');
    expect(describeCall('forceRemove', [LOAN])).toContain(LOAN);
  });

  it('is null for anything that is not a timelocked change', () => {
    expect(describeMidnightAdapterCall(submit(longer))).toBeNull();
    expect(describeMidnightAdapterCall('0xdeadbeef')).toBeNull();
  });

  it('knows the selectors of the deployed adapters', () => {
    expect(midnightSelector('increaseMaxTtm')).toBe('0x868b871e');
    expect(midnightSelector('increaseMaxMarkets')).toBe('0xc723e5f9');
    expect(new Set(MIDNIGHT_TIMELOCKED_NAMES.map(midnightSelector)).size).toBe(11);
  });
});

describe('accept and revoke', () => {
  const item = {
    rowId: 0,
    data: longer,
    functionName: 'increaseMaxTtm',
    title: 'Allow longer loans',
    txHash: '0x',
    validAt: 1,
    status: 'ready' as const,
    summary: '',
    decoded: { type: 'Unknown' as const },
  };

  it('sends the submitted bytes to the adapter', () => {
    expect(buildPendingAcceptCalldata(ADAPTER, item)).toEqual({ to: ADAPTER, data: longer });
    expect(buildPendingRevokeCalldata(ADAPTER, item)).toEqual({ to: ADAPTER, data: revoke(longer) });
    expect(pendingItemTitle(item)).toBe('Allow longer loans');
    expect(pendingItemTitle({ functionName: 'abdicate' })).toBe('Abdicate');
  });
});

describe('buildMidnightAdapterPreview', () => {
  it('names a revoke and a submit', () => {
    expect(buildMidnightAdapterPreview(ADAPTER, revoke(longer))?.changes).toEqual([
      expect.objectContaining({ action: 'revoke', label: 'Allow longer loans', before: 'Longest loan → 300 days' }),
    ]);
    const batch = buildMidnightAdapterPreview(ADAPTER, multicall([submit(longer), submit(writeOff)]));
    expect(batch?.changes).toHaveLength(2);
    expect(batch?.footnote).toContain('waiting period');
  });

  it('is null when any call is not known', () => {
    expect(buildMidnightAdapterPreview(ADAPTER, multicall([submit(longer), '0xdeadbeef']))).toBeNull();
    expect(buildMidnightAdapterPreview(ADAPTER, revoke('0xdeadbeef'))).toBeNull();
    expect(buildMidnightAdapterPreview(ADAPTER, longer)).toBeNull();
  });
});
