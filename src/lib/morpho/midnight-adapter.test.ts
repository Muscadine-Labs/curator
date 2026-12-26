import { isListedCap } from './rest-vault.server';
import { describe, expect, it } from 'vitest';
import type { CapInfo } from '@/app/api/vaults/[id]/governance/route';
import fixtures from './fixtures-midnight.json';
import { isAdapterCap, isCollateralCap, isMarketCap } from './cap-utils';
import {
  capIdDataMatches,
  decodeMidnightCapIdData,
  decodeMidnightMarketData,
  MIDNIGHT_MARKET_ABI,
  LOW_CASH_FRACTION,
  midnightAdapterApy,
  midnightCapLabel,
  midnightPositionValue,
  midnightRepayment,
  summarizeMidnightPositions,
  withdrawableFraction,
  withMidnightDurationExposure,
  type MidnightAdapterPosition,
} from './midnight-adapter';
import { withRepaidAssets } from './midnight-adapter.server';
import { adapterTypeName } from './rest-data';
import { capDisplayLabel, groupCaps } from './v2-cap-format';
import { encodeAdapterCapIdData, encodeCollateralCapIdData, encodeMarketCapIdData, resolveCapIdData } from './v2-id-data';
import { capTypeFromIdData } from './vault-v2-pending-decode';
import { mapCap } from './vault-v2-governance-map';
import { encodeAbiParameters, encodeFunctionData, type Hex } from 'viem';
import { vaultV2Abi } from '@/lib/onchain/abis';
import { buildVaultCalldataPreview } from '@/lib/safe/decode-vault-calldata-preview';

const ADDR = '0x1111111111111111111111111111111111111111';
const raw = (cap: { cap_id: string; cap_data: string; absolute_cap: string; relative_cap_wad: string; allocated_assets: string }): CapInfo =>
  mapCap({
    type: 'unknown',
    absoluteCap: cap.absolute_cap,
    relativeCap: cap.relative_cap_wad,
    allocation: cap.allocated_assets,
    data: { __typename: 'RawCapData', capId: cap.cap_id, idData: cap.cap_data },
  })!;

describe('Midnight cap idData (real caps)', () => {
  it('decodes every duration cap and matches its id', () => {
    const days = fixtures.durationCaps.map((cap) => {
      expect(capIdDataMatches(cap.cap_data, cap.cap_id)).toBe(true);
      const target = decodeMidnightCapIdData(cap.cap_data);
      return target?.kind === 'duration' ? target.durationSeconds / 86_400 : null;
    });
    expect([...days].sort((a, b) => a! - b!)).toEqual([3, 7, 14, 30, 60, 90]);
  });

  it('decodes family caps with their collateral terms', () => {
    expect(fixtures.familyCaps.length).toBeGreaterThan(0);
    for (const cap of fixtures.familyCaps) {
      const target = decodeMidnightCapIdData(cap.cap_data);
      if (target?.kind !== 'family') throw new Error('not a family cap');
      expect(target.collaterals).toHaveLength(2);
      expect(capIdDataMatches(cap.cap_data, cap.cap_id)).toBe(true);
    }
  });

  it('decodes the caps pending on mpUSDC', () => {
    const labels = fixtures.pendingDurationCaps.map((p) => {
      expect(capTypeFromIdData(p.idData as Hex)).toBe('MidnightDuration');
      return midnightCapLabel(decodeMidnightCapIdData(p.idData)!);
    });
    expect(labels).toHaveLength(8);
    expect(labels).toContain('Loans due in 365 days or more');
  });

  it('leaves Blue, adapter and collateral caps and junk alone', () => {
    for (const data of [encodeAdapterCapIdData(ADDR), encodeCollateralCapIdData(ADDR), encodeMarketCapIdData(ADDR, {}), '0x', '0x1234']) {
      expect(decodeMidnightCapIdData(data)).toBeNull();
    }
    // Trailing bytes change the hash, so the cap is a different one.
    expect(decodeMidnightCapIdData(`${fixtures.durationCaps[0]!.cap_data}00`)).toBeNull();
  });
});

describe('Midnight caps in the cap lists', () => {
  const caps = [...fixtures.durationCaps, ...fixtures.familyCaps].map(raw);

  it('never read as adapter, collateral or Blue market caps', () => {
    for (const cap of caps) expect([isAdapterCap(cap), isCollateralCap(cap), isMarketCap(cap)]).toEqual([false, false, false]);
    const groups = groupCaps(caps);
    expect(groups.midnightDuration.map((c) => capDisplayLabel(c, null, new Map()))[0]).toBe('Loans due in 3 days or more');
    expect(groups.midnightFamily).toHaveLength(fixtures.familyCaps.length);
    expect([groups.adapter, groups.collateral, groups.market, groups.unrecognized]).toEqual([[], [], [], []]);
  });

  it('gives Sentinel the exact idData, and nothing when it does not hash to the cap id', () => {
    const cap = caps[0]!;
    expect(resolveCapIdData(cap, null)).toBe(fixtures.durationCaps[0]!.cap_data);
    expect(resolveCapIdData({ ...cap, capId: caps[1]!.capId }, null)).toBeNull();
    expect(resolveCapIdData({ ...cap, capId: null }, null)).toBeNull();
  });

  it('keeps a cap nobody can decode as unrecognized', () => {
    const cap = raw({ ...fixtures.durationCaps[0]!, cap_data: '0x1234' });
    expect(groupCaps([cap]).unrecognized).toEqual([cap]);
    expect(capDisplayLabel(cap, null, new Map())).toMatch(/^Unrecognized cap 0x/);
  });
});

describe('Midnight loan value', () => {
  it("matches the live adapter's real assets", () => {
    const real = BigInt(fixtures.adapter.caps[0]!.real_assets);
    const total = (now: number) =>
      fixtures.positions.reduce((sum, p) => sum + (midnightPositionValue(BigInt(p.credit), p.effective_apr, p.maturity, now) ?? 0n), 0n);
    // The indexed figure is from a block near the capture: find the time it was right, then check
    // that time is minutes from the capture. Face value would be 19,380 USDC too high.
    const captured = 1_798_133_480;
    expect(Number(total(captured) - real) / 1e6).toBeLessThan(5);
    expect(Number(real - total(captured)) / 1e6).toBeLessThan(5);
  });

  it('is worth its full credit from maturity on; unknown without a rate', () => {
    expect(midnightPositionValue(1_000n, 0.05, 100, 100)).toBe(1_000n);
    expect(midnightPositionValue(1_000n, 0, 1_000, 100)).toBe(1_000n);
    // No rate: unknown before maturity, full credit after it.
    expect(midnightPositionValue(1_000n, null, 1_000, 100)).toBeNull();
    expect(midnightPositionValue(1_000n, null, 100, 100)).toBe(1_000n);
    expect(midnightPositionValue(1_050_000_000n, 0.05, 31_536_000, 0)).toBe(1_000_000_000n);
  });

  it('summarizes loans: value-weighted rate, next maturity, matured count', () => {
    const loan = (value: string, apr: number | null, maturity: number): MidnightAdapterPosition => ({
      marketId: '0x1', maturity, creditAssets: value, valueAssets: value, valueUsd: null, apr, collaterals: [], repaidAssets: null, marketData: null,
    });
    const s = summarizeMidnightPositions([loan('300', 0.04, 500), loan('100', 0.08, 300), loan('100', 0.05, 50)], 100);
    expect(s).toMatchObject({ loans: 3, nextMaturity: 300, matured: 1 });
    expect(s.apr).toBeCloseTo((300 * 0.04 + 100 * 0.08) / 500);
    expect(summarizeMidnightPositions([loan('1', null, 500), loan('1', 0.1, 500)], 0).apr).toBeNull();
    expect(summarizeMidnightPositions([], 0)).toEqual({ loans: 0, apr: null, nextMaturity: null, matured: 0, dueSoonAssets: 0n });
  });

  it('adds up what is due within 30 days, matured loans left out', () => {
    const day = 86_400;
    const loan = (creditAssets: string, maturity: number) => ({ creditAssets, valueAssets: '1', apr: 0.05, maturity }) as MidnightAdapterPosition;
    expect(summarizeMidnightPositions([loan('1', 0), loan('10', 30 * day), loan('100', 31 * day)], 0).dueSoonAssets).toBe(10n);
  });

  it('works out the withdrawable share, unknown when a figure is missing', () => {
    expect(withdrawableFraction('5', '100')).toBeLessThan(LOW_CASH_FRACTION);
    expect(withdrawableFraction('0', '100')).toBe(0);
    expect([withdrawableFraction(null, '100'), withdrawableFraction('5', '0'), withdrawableFraction('x', '1')]).toEqual([null, null, null]);
  });
});

describe('duration cap use', () => {
  // The vault books these caps at 0 even for a funded adapter (checked on chain 2026-12-24).
  const caps = fixtures.durationCaps.map(raw);
  const adapterAddress = fixtures.adapter.adapter_address;
  const positions = fixtures.positions.map((p) => ({ creditAssets: p.credit, maturity: p.maturity }) as MidnightAdapterPosition);
  const use = (adapters: Parameters<typeof withMidnightDurationExposure>[1]) =>
    Object.fromEntries(
      withMidnightDurationExposure(caps, adapters, 1_798_133_480).map((c) => [
        c.midnight?.kind === 'duration' ? c.midnight.durationSeconds / 86_400 : '',
        c.allocation,
      ])
    );

  it('counts loans toward every length they still reach', () => {
    const all = fixtures.positions.reduce((s, p) => s + BigInt(p.credit), 0n).toString();
    expect(use([{ adapterAddress, midnight: { positions, limits: null } }])).toEqual({
      3: all, 7: all, 14: all, 30: all, 60: '0', 90: '0',
    });
  });

  it('keeps a cap lowered to 0 while loans still count toward it, and drops it once empty', () => {
    const removed = { ...fixtures.durationCaps[0]!, absolute_cap: '0' };
    expect(isListedCap(removed)).toBe(true);
    expect(isListedCap({ ...removed, cap_data: null })).toBe(false);
    const left = (loans: MidnightAdapterPosition[] | null) =>
      withMidnightDurationExposure([raw(removed)], [{ adapterAddress, midnight: { positions: loans, limits: null } }], 1_798_133_480).length;
    expect([left(positions), left(null), left([])]).toEqual([1, 1, 0]);
  });

  it('is unknown, not 0, when the loans could not be read', () => {
    expect(use([{ adapterAddress, midnight: { positions: null, limits: null } }])[3]).toBe('');
    expect(use(null)[3]).toBe('');
    expect(use([])[3]).toBe('0');
  });
});

describe('repaid money', () => {
  // The market of a live loan, as Midnight's `toMarket(id)` returned it (2026-12-25).
  const m = fixtures.market;
  const market = {
    chainId: BigInt(m.chainId),
    midnight: m.midnight as Hex,
    loanToken: m.loanToken as Hex,
    collateralParams: m.collateralParams.map((c) => ({
      token: c.token as Hex, lltv: BigInt(c.lltv), liquidationCursor: BigInt(c.liquidationCursor), oracle: c.oracle as Hex,
    })),
    maturity: BigInt(m.maturity),
    rcfThreshold: BigInt(m.rcfThreshold),
    enterGate: m.enterGate as Hex,
    liquidatorGate: m.liquidatorGate as Hex,
  };
  const data = encodeAbiParameters(MIDNIGHT_MARKET_ABI, [market]);
  const loan = { marketId: m.id, creditAssets: '1000', repaidAssets: null, marketData: null } as MidnightAdapterPosition;

  it("hashes deallocate data to the live market's id", () => {
    expect(decodeMidnightMarketData(data)).toMatchObject({ marketId: m.id, maturity: 1_801_234_800 });
    const blue = encodeMarketCapIdData(ADDR, {});
    for (const other of ['0x', '0x1234', `${data}00`, blue]) expect(decodeMidnightMarketData(other)).toBeNull();
  });

  it('offers a withdrawal only for a repaid amount on the right market', () => {
    const at = (over: Partial<MidnightAdapterPosition>) => midnightRepayment({ ...loan, repaidAssets: '5', marketData: data, ...over });
    expect(at({})).toEqual({ data, assets: 5n });
    expect(at({ repaidAssets: '0' })).toBeNull();
    expect(at({ repaidAssets: null })).toBeNull();
    expect(at({ marketData: null })).toBeNull();
    expect(at({ marketId: `0x${'1'.repeat(64)}` })).toBeNull();
  });

  const read = async (over: Record<string, unknown>) => {
    const values: Record<string, unknown> = { toMarket: market, withdrawable: 700n, updatePositionView: [1000n, 0n, 0n], ...over };
    const client = {
      readContract: async () => m.midnight,
      multicall: async ({ contracts }: { contracts: Array<{ functionName: string }> }) =>
        contracts.map(({ functionName }) =>
          values[functionName] === null ? { status: 'failure' } : { status: 'success', result: values[functionName] }
        ),
    } as unknown as Parameters<typeof withRepaidAssets>[2];
    return (await withRepaidAssets(ADDR, [loan], client))[0]!;
  };

  it("is the market's repaid cash, up to the adapter's own credit", async () => {
    expect(await read({})).toMatchObject({ repaidAssets: '700', marketData: data });
    expect(await read({ withdrawable: 5_000n })).toMatchObject({ repaidAssets: '1000' });
    expect(await read({ withdrawable: 0n })).toMatchObject({ repaidAssets: '0' });
  });

  it('is unknown, not 0, when a read fails or the market is another one', async () => {
    for (const over of [
      { toMarket: null }, { withdrawable: null }, { updatePositionView: null }, { toMarket: { ...market, maturity: 1n } },
    ]) {
      expect(await read(over)).toMatchObject({ repaidAssets: null, marketData: null });
    }
  });

  it('names the loan in a Safe preview', () => {
    const call = encodeFunctionData({ abi: vaultV2Abi, functionName: 'deallocate', args: [ADDR, data, 1n] });
    expect(buildVaultCalldataPreview({ vaultAddress: ADDR, data: call }).changes[0]).toMatchObject({
      action: 'deallocate',
      label: 'Repaid fixed-rate loan, due Jan 29, 2027',
    });
  });
});

it('names the REST adapter kinds', () => {
  expect(adapterTypeName('midnight')).toBe('MidnightAdapter');
  expect(adapterTypeName('midnight_adapter')).toBe('MidnightAdapter');
  expect(adapterTypeName('morpho_market_v1_v2')).toBe('MorphoMarketV1Adapter');
});

describe('midnightAdapterApy', () => {
  const YEAR = 31_536_000;
  const loan = (value: string | null, apr: number | null, maturity: number) => ({ valueAssets: value, apr, maturity });

  it('is how fast the value grows now, weighted by value', () => {
    // Two values of one loan a day apart give the same yearly rate.
    const credit = BigInt(10) ** BigInt(18);
    const [a, b] = [0, 86_400].map((t) => Number(midnightPositionValue(credit, 0.05, YEAR / 2, t)));
    const measured = Math.expm1((Math.log(b! / a!) * YEAR) / 86_400);
    expect(midnightAdapterApy([loan('1', 0.05, YEAR / 2)], 43_200)).toBeCloseTo(measured, 6);
    // A matured loan earns nothing but still weighs in.
    expect(midnightAdapterApy([loan('1', 0.05, YEAR), loan('3', 0.05, 0)], 10)).toBeCloseTo(Math.expm1(0.05 / 1.05) / 4, 5);
  });

  it('is unknown, never 0, without loans or with an unknown rate', () => {
    expect(midnightAdapterApy([], 0)).toBeNull();
    expect(midnightAdapterApy([loan('1', null, YEAR)], 0)).toBeNull();
    expect(midnightAdapterApy([loan(null, 0.05, YEAR)], 0)).toBeNull();
  });
});
