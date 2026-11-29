import { describe, expect, it } from 'vitest';
import { ADAPTIVE_CURVE_IRM, SECONDS_PER_YEAR, marketRates } from './rest-data';

const market = { irm_address: ADAPTIVE_CURVE_IRM };
// 4% a year at target, per second, as a WAD string.
const rateAtTarget = 0.04 / SECONDS_PER_YEAR;
const wad = (x: number) => BigInt(Math.round(x * 1e18)).toString();

describe('marketRates', () => {
  it('keeps a positive borrow rate when nothing is borrowed', () => {
    const r = marketRates(market, {
      total_supply_assets: '1000000',
      total_borrow_assets: '0',
      rate_at_target_per_second_wad: wad(rateAtTarget),
      fee_wad: '0',
    } as never);
    expect(r?.utilization).toBe(0);
    expect(r?.supplyApy).toBe(0);
    // Curve at 0% utilization is a quarter of the rate at target.
    expect(r?.borrowApy).toBeCloseTo(Math.expm1(0.01), 6);
  });

  it('supply APY compounds borrow rate × utilization × (1 − fee), as Morpho blue-sdk does', () => {
    const r = marketRates(market, {
      total_supply_assets: '1000',
      total_borrow_assets: '900',
      rate_at_target_per_second_wad: wad(rateAtTarget),
      fee_wad: wad(0.1),
    } as never);
    expect(r?.utilization).toBeCloseTo(0.9, 9);
    expect(r?.borrowApy).toBeCloseTo(Math.expm1(0.04), 6);
    expect(r?.supplyApy).toBeCloseTo(Math.expm1(0.04 * 0.9 * 0.9), 9);
  });
});
