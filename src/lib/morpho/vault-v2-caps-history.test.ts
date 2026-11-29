import { describe, expect, it } from 'vitest';
import {
  buildAllocationHistory,
  isAllocationHistoryLookback,
  type RestCapHistoryRow,
} from './vault-v2-caps-history';

const MARKET_A = '0x' + 'a'.repeat(64);
const MARKET_B = '0x' + 'b'.repeat(64);

describe('buildAllocationHistory', () => {
  it('keeps funded market caps only and merges points by timestamp', () => {
    const rows: RestCapHistoryRow[] = [
      {
        cap_id: '0x1',
        cap_type: 'collateral',
        collateral_address: '0xc',
        history: [{ timestamp: 1, allocation: '999' }],
      },
      {
        cap_id: '0x2',
        cap_type: 'adapter',
        adapter_address: '0xad',
        history: [{ timestamp: 1, allocation: '999' }],
      },
      {
        cap_id: '0x3',
        cap_type: 'marketV1',
        market_id: MARKET_A.toUpperCase().replace('0X', '0x'),
        adapter_address: '0xad',
        history: [
          { timestamp: 2, allocation: '20' },
          { timestamp: 1, allocation: '10' },
        ],
      },
      {
        cap_id: '0x4',
        cap_type: 'marketV1',
        market_id: MARKET_B,
        history: [
          { timestamp: 1, allocation: '0' },
          { timestamp: 2, allocation: '0' },
        ],
      },
    ];
    const out = buildAllocationHistory(rows);
    expect(out.markets.map((m) => m.marketId)).toEqual([MARKET_A]);
    expect(out.points).toEqual([
      { timestamp: 1, allocations: { [MARKET_A]: '10' } },
      { timestamp: 2, allocations: { [MARKET_A]: '20' } },
    ]);
  });

  it('sums one market reached through two adapters and skips bad points', () => {
    const out = buildAllocationHistory([
      { cap_id: '0x1', cap_type: 'marketV1', market_id: MARKET_A, history: [{ timestamp: 5, allocation: '3' }] },
      {
        cap_id: '0x2',
        cap_type: 'marketV1',
        market_id: MARKET_A,
        history: [
          { timestamp: 5, allocation: '4' },
          { timestamp: null, allocation: '100' },
          { timestamp: 6, allocation: 'nope' },
        ],
      },
    ]);
    expect(out.markets).toHaveLength(1);
    expect(out.points).toEqual([{ timestamp: 5, allocations: { [MARKET_A]: '7' } }]);
  });
});

describe('buildAllocationHistory gaps', () => {
  it('carries a market forward over a timestamp only other markets have', () => {
    const out = buildAllocationHistory([
      {
        cap_id: '0x1',
        cap_type: 'marketV1',
        market_id: MARKET_A,
        history: [
          { timestamp: 1, allocation: '5' },
          { timestamp: 2, allocation: '6' },
        ],
      },
      {
        cap_id: '0x2',
        cap_type: 'marketV1',
        market_id: MARKET_B,
        history: [
          { timestamp: 2, allocation: '1' },
          { timestamp: 3, allocation: '2' },
        ],
      },
    ]);
    expect(out.points).toEqual([
      { timestamp: 1, allocations: { [MARKET_A]: '5' } },
      { timestamp: 2, allocations: { [MARKET_A]: '6', [MARKET_B]: '1' } },
      { timestamp: 3, allocations: { [MARKET_A]: '6', [MARKET_B]: '2' } },
    ]);
  });
});

describe('buildAllocationHistory staggered adapters', () => {
  it('carries each adapter forward before summing a market', () => {
    const out = buildAllocationHistory([
      { cap_id: '0xa', cap_type: 'marketV1', market_id: MARKET_A, history: [{ timestamp: 1, allocation: '100' }, { timestamp: 2, allocation: '110' }] },
      { cap_id: '0xb', cap_type: 'marketV1', market_id: MARKET_A, history: [{ timestamp: 1, allocation: '200' }, { timestamp: 3, allocation: '210' }] },
    ]);
    expect(out.points.map((p) => p.allocations[MARKET_A])).toEqual(['300', '310', '320']);
  });
});

describe('isAllocationHistoryLookback', () => {
  it('accepts only the supported lookbacks', () => {
    expect(isAllocationHistoryLookback('seven_days')).toBe(true);
    expect(isAllocationHistoryLookback('inception')).toBe(true);
    expect(isAllocationHistoryLookback('one_day')).toBe(false);
    expect(isAllocationHistoryLookback(undefined)).toBe(false);
  });
});
