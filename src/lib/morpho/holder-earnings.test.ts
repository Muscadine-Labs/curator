import { describe, expect, it } from 'vitest';
import { earningsBetween, holderEarningsStartDate, isHolderEarningsPeriod } from './holder-earnings';

describe('holderEarningsStartDate', () => {
  const at = (iso: string) => Date.parse(iso) / 1000;
  it('picks the UTC midnight nearest to one period ago; all time has none', () => {
    expect(holderEarningsStartDate('week', at('2026-12-24T06:00:00Z'))).toBe('2026-12-17');
    expect(holderEarningsStartDate('week', at('2026-12-24T18:00:00Z'))).toBe('2026-12-18');
    expect(holderEarningsStartDate('month', at('2026-12-24T06:00:00Z'))).toBe('2026-11-24');
    expect(holderEarningsStartDate('year', at('2026-12-24T06:00:00Z'))).toBe('2025-12-24');
    expect(holderEarningsStartDate('all', at('2026-12-24T06:00:00Z'))).toBeNull();
  });
});

describe('earningsBetween', () => {
  it('subtracts the starting figure and keeps a loss negative', () => {
    expect(earningsBetween('130084583', '77529920')).toBe('52554663');
    expect(earningsBetween('10', '15')).toBe('-5');
  });
  it('is unknown, not 0, when either figure is missing', () => {
    expect(earningsBetween(null, '0')).toBeNull();
    expect(earningsBetween('10', null)).toBeNull();
  });
});

describe('isHolderEarningsPeriod', () => {
  it('accepts only known periods', () => {
    expect(isHolderEarningsPeriod('year')).toBe(true);
    expect(isHolderEarningsPeriod('decade')).toBe(false);
    expect(isHolderEarningsPeriod(null)).toBe(false);
  });
});
