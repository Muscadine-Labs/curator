import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pages = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>>, feed: [] as unknown[] }));

vi.mock('@/lib/morpho/rest-client', () => ({
  morphoSelector: (c: number, a: string) => `${c}:${a}`,
  // Newest first; `cursor` is the index of the next row.
  morphoRestPage: vi.fn(async (_path: string, params: { limit: number; cursor?: string }) => {
    pages.calls.push(params);
    const start = params.cursor ? Number(params.cursor) : 0;
    const data = pages.feed.slice(start, start + params.limit);
    const next = start + params.limit;
    return { data, cursor: next < pages.feed.length ? String(next) : null };
  }),
}));
vi.mock('@/lib/morpho/rest-data', async (orig) => ({
  ...(await orig<typeof import('@/lib/morpho/rest-data')>()),
  tryGetRestTokenPriceUsd: vi.fn(async () => 1),
}));

import {
  clearRealizedBadDebtCache,
  liquidationKey,
  loadRealizedBadDebt,
  loadRealizedBadDebtAmount,
  sumNewBadDebt,
  type RestLiquidationEvent,
} from './market-liquidations.server';

function liq(i: number, badDebt = '0'): RestLiquidationEvent {
  return {
    tx_hash: `0x${i.toString(16).padStart(64, '0')}`,
    created_at: 1_000_000 + i,
    event_type: 'liquidate',
    data: { position_owner_address: `0xowner${i}`, repaid_shares: String(i), seized_assets: '1', bad_debt_assets: badDebt, bad_debt_shares: '0' },
  };
}

const MARKET = '0x' + 'a'.repeat(64);

beforeEach(() => {
  clearRealizedBadDebtCache();
  pages.calls = [];
  pages.feed = [];
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => vi.useRealTimers());

describe('sumNewBadDebt', () => {
  it('sums until the first known event', () => {
    const events = [liq(3, '5'), liq(2, '7'), liq(1, '100')];
    expect(sumNewBadDebt(events, new Set([liquidationKey(events[2]!)]))).toEqual({ total: BigInt(12), count: 2, stop: true });
    expect(sumNewBadDebt(events, null)).toEqual({ total: BigInt(112), count: 3, stop: false });
  });
  it('tells apart two liquidations in the same tx', () => {
    const a = liq(1);
    const b = { ...liq(1), data: { ...liq(1).data, position_owner_address: '0xother' } };
    expect(liquidationKey(a)).not.toBe(liquidationKey(b));
  });
});

describe('loadRealizedBadDebt', () => {
  it('scans the whole feed once, then pages only newer events', async () => {
    // 2,500 old events (3 full-scan pages of 1,000), one with bad debt.
    pages.feed = Array.from({ length: 2500 }, (_, i) => liq(2500 - i, i === 1700 ? '42' : '0'));
    expect(await loadRealizedBadDebt(8453, MARKET)).toBe(BigInt(42));
    expect(pages.calls).toHaveLength(3);

    // Within 30s: cached, no read.
    expect(await loadRealizedBadDebt(8453, MARKET)).toBe(BigInt(42));
    expect(pages.calls).toHaveLength(3);

    // Two new liquidations land; the refresh reads one small page and stops at the old head.
    pages.feed = [liq(2502, '8'), liq(2501), ...pages.feed];
    vi.setSystemTime(Date.now() + 31_000);
    expect(await loadRealizedBadDebt(8453, MARKET)).toBe(BigInt(50));
    expect(pages.calls).toHaveLength(4);
    expect(pages.calls[3]).toMatchObject({ limit: 100 });
  });

  it('returns null past the scan cap, never a partial sum', async () => {
    pages.feed = Array.from({ length: 61_000 }, (_, i) => liq(61_000 - i, '1'));
    expect(await loadRealizedBadDebt(8453, MARKET)).toBeNull();
  });

  it('holds a capped feed for hours instead of rescanning it every few seconds', async () => {
    pages.feed = Array.from({ length: 61_000 }, (_, i) => liq(61_000 - i, '1'));
    expect(await loadRealizedBadDebt(8453, MARKET)).toBeNull();
    expect(pages.calls).toHaveLength(60);
    vi.setSystemTime(Date.now() + 60_000);
    expect(await loadRealizedBadDebt(8453, MARKET)).toBeNull();
    expect(pages.calls).toHaveLength(60);
    vi.setSystemTime(Date.now() + 6 * 60 * 60 * 1000);
    await loadRealizedBadDebt(8453, MARKET);
    expect(pages.calls).toHaveLength(120);
  });
  it('values zero bad debt at $0 and the rest at the loan price', async () => {
    pages.feed = [liq(1)];
    expect(await loadRealizedBadDebtAmount(8453, { marketId: MARKET, loanAsset: { address: '0x1', decimals: 6 } }, 1000)).toEqual({
      underlying: '0',
      usd: 0,
    });
    clearRealizedBadDebtCache();
    pages.feed = [liq(1, '2500000')];
    expect(await loadRealizedBadDebtAmount(8453, { marketId: MARKET, loanAsset: { address: '0x1', decimals: 6 } }, 1000)).toEqual({
      underlying: '2500000',
      usd: 2.5,
    });
  });
});
